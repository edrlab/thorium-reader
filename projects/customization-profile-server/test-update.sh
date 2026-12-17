#!/usr/bin/env bash
set -euo pipefail
fail() { echo "FAIL: $*" >&2; exit 1; }

usage() {
    cat <<'HELP'
Usage: bash test-update.sh [--check] --customer ID --profile NAME
       bash test-update.sh (--local|--publish) --customer ID --profile NAME --input DIR --env dev|prod

--check    Read the live ETags without publishing (default).
--local    Test with a local Worker on port 8787, creating the profile if missing.
--publish  Update an existing live profile using Wrangler.
--env      Select signing keys. The profile name is used exactly as supplied.
HELP
}

mode='' customer='' profile='' source_dir='' env_name=''
while (( $# )); do
    case "$1" in
        -h|--help) usage; exit 0 ;;
        --check|--publish|--local)
            [[ -z $mode ]] || fail "choose only one mode"
            mode=$1 ;;
        --customer|--profile|--input|--env)
            [[ -n ${2:-} && $2 != --* ]] || fail "missing value for $1"
            case "$1" in
                --customer) customer=$2 ;;
                --profile) profile=$2 ;;
                --input) source_dir=$2 ;;
                --env) env_name=$2 ;;
            esac
            shift ;;
        *) usage >&2; fail "unknown option $1" ;;
    esac
    shift
done
mode=${mode:---check}
for name in "$customer" "$profile"; do
    [[ ${#name} -le 63 && $name =~ ^[a-z0-9]+([._-][a-z0-9]+)*$ ]] ||
        fail "supply valid --customer and --profile names (see --help)"
done
if [[ $mode == --check ]]; then
    [[ -z $source_dir && -z $env_name ]] || fail "use --local or --publish with --input and --env"
else
    [[ $env_name == dev || $env_name == prod ]] || fail "specify --env dev or --env prod"
    [[ -n $source_dir && -f $source_dir/manifest.json && ! -L $source_dir/manifest.json ]] ||
        fail "--input must contain a regular manifest.json"
    source_dir=$(cd -- "$source_dir" && pwd -P)
fi
cd "$(dirname "$0")/../.."
base=https://profile.thoriumreader.com
keys=resources/customization-profile-keys/$env_name
target=--remote
if [[ $mode == --local ]]; then
    base=http://127.0.0.1:8787
    target=--local
fi
url="$base/customer/$customer/profile/$profile/download"
scratch=projects/customization-profile-server/.wrangler
mkdir -p "$scratch"
work=$(mktemp -d "$scratch/update.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT

publish() {
    npm run deploy:customization-profile -- "$target" --customer "$customer" --profile "$profile" \
        --base-url "$base" --input "$1" --private-key "$keys/private.pem" --public-key "$keys/public.pem"
}

request() {
    local version=$1 expected=$2 validator=${3:-} status
    local args=()
    if [[ -n $validator ]]; then args+=(-H "If-None-Match: $validator"); fi
    status=$(curl -sS --max-time 60 -A "EDRLab.ThoriumReader/$version" "${args[@]}" \
        -D "$work/headers" -o "$work/body" -w '%{http_code}' "$url")
    etag=$(awk 'tolower($1)=="etag:" {sub(/\r$/, "", $2); print $2}' "$work/headers")
    printf 'Thorium %s  If-None-Match: %-24s HTTP %s  ETag: %s\n' "$version" "${validator:--}" "$status" "$etag"
    [[ $status == "$expected" ]] || fail "expected HTTP $expected"
    if [[ $expected == 304 ]]; then
        [[ $etag == "$validator" ]] || fail "304 returned a different ETag"
    else
        [[ -s $work/body ]] || fail "empty archive"
    fi
}

check_pair() {
    local previous=${1:-} legacy=''
    if [[ -n $previous ]]; then legacy="\"${previous}-legacy\""; fi
    request 3.6.0 200 "${previous:+\"$previous\"}"
    [[ $etag =~ ^\"([1-9][0-9]*)\"$ ]] || fail "invalid current ETag"
    timestamp=${BASH_REMATCH[1]}
    request 3.6.0 304 "$etag"
    request 3.5.1 200 "$legacy"
    [[ $etag == "\"${timestamp}-legacy\"" ]] || fail "legacy timestamp mismatch"
    request 3.5.1 304 "$etag"
}

echo "Before: $url"
if [[ $mode != --check ]]; then
    # Keep paths with spaces out of nested npm commands on Windows.
    cp -R "$source_dir" "$work/profile"
fi
if [[ $mode == --local ]]; then
    status=$(curl -sSI --max-time 10 -o /dev/null -w '%{http_code}' "$url")
    if [[ $status == 404 ]]; then publish "$work/profile"; fi
fi
check_pair
before=$timestamp
if [[ $mode == --check ]]; then
    echo "PASS: read-only checks."
    exit 0
fi

next=$(node - "$work/profile/manifest.json" "$before" <<'NODE'
const fs = require("node:fs");
const [, , file, previous] = process.argv;
const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
const now = Math.floor(Date.now() / 1000);
if (now <= Number(previous)) throw new Error("UTC clock must be later than the published release");
manifest.modified = new Date(now * 1000).toISOString().replace(".000Z", "Z");
fs.writeFileSync(file, JSON.stringify(manifest, null, 4));
console.log(now);
NODE
)
echo "Publishing modified timestamp $next"
publish "$work/profile"
echo "After: $url"
check_pair "$before"
[[ $timestamp == "$next" ]] || fail "expected published timestamp $next"
echo "PASS: both ETags advanced from $before to $timestamp"
