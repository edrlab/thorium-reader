#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."

mode=${1:---check}
base=https://profile.thoriumreader.com
profile=thorium-university-prod
keys=resources/customization-profile-keys/prod
target=--remote
case "$mode" in
    --check|--publish-prod) ;;
    --local)
        base=http://127.0.0.1:8787
        profile="thorium-university-test-$$-$RANDOM"
        keys=resources/customization-profile-keys/dev
        target=--local ;;
    *) echo "Usage: bash $0 [--check|--local|--publish-prod]" >&2; exit 2 ;;
esac
url="$base/customer/edrlab/profile/$profile/download"
source_dir=test/customization/profile/thorium_university_press
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT

fail() { echo "FAIL: $*" >&2; exit 1; }

publish() {
    npm run deploy:customization-profile -- "$target" --customer edrlab --profile "$profile" \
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
if [[ $mode == --local ]]; then publish "$source_dir"; fi
check_pair
before=$timestamp
if [[ $mode == --check ]]; then
    echo "PASS: read-only checks. Use --publish-prod to publish a real update."
    exit 0
fi

cp -R "$source_dir" "$work/profile"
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
