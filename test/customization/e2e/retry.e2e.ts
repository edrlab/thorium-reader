import { expect } from "@playwright/test";
import { test, versionQuery } from "./fixtures";

test("Automatic retry", { tag: "@slow" }, async ({ profile }) => {
    // Exercise the real Electron main-process timer without shortening production deadlines.
    const interval = 10 * 60_000;
    test.setTimeout(interval + 90_000);
    const installed = profile.pack(1);
    const updated = profile.pack(2);
    const times: number[] = [];
    profile.respond = (_request, response) => {
        times.push(performance.now());
        if (times.length === 1) response.writeHead(503).end();
        else response.end(updated);
    };
    await profile.start(installed);
    await profile.activate();
    await profile.dismissWelcome();
    await expect(profile.status).toContainText("Thorium will try again on");
    await profile.assertInstalled(installed);
    await expect(profile.status).toContainText("Profile updated", { timeout: interval + 45_000 });
    await expect(profile.status).not.toContainText("try again on");
    expect(profile.requests.map((req) => `${req.method} ${req.url}`)).toEqual(["GET /profile" + versionQuery, "GET /profile" + versionQuery]);
    expect(times[1] - times[0]).toBeGreaterThanOrEqual(interval - 100);
    await expect(profile.radio).toBeChecked();
    await profile.assertInstalled(updated);
});
