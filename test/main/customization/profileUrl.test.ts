import { expect, it } from "@jest/globals";
import { parseProfileAssetUrl, profileAssetUrl, profileBaseUrl } from "readium-desktop/common/readium/customization/profileUrl";

it("keeps UTF-8 archive paths separate from query and fragment without accepting ambiguous URL forms", () => {
    const revision = "ab".repeat(32);
    const id = "https://example.org/profile?lang=fr";
    const entry = "images/école 📚/image #1?.png";
    const base = profileBaseUrl(id, revision);
    const url = profileAssetUrl(base, entry);
    expect(new URL(url).pathname).toMatch(/^\/custom-profile-zip\/v2\/[\w-]+\/[a-f0-9]{64}\/[\w-]+$/);
    expect(parseProfileAssetUrl(url + "?icon=1#title")).toEqual({ id, revision, entry });
    for (const invalid of [
        base, url + "=", url + "/extra", base + "_w", base + "ZB", base + "%2F",
        url.replace(revision, "invalid"), url.replace("/v2/", "//v2/"), url.replace("/v2/", "/a/../v2/"),
        url.replace("0.0.0.0", "other.invalid"), url.replace("thoriumhttps:", "https:"),
    ]) {
        expect(parseProfileAssetUrl(invalid)).toBeUndefined();
    }
});
