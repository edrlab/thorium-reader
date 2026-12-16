import { expect } from "@playwright/test";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "./fixtures";

function badge(width: number, height: number, label: string) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
        <rect width="100%" height="100%" rx="${height / 6}" fill="#174A5B"/>
        <text x="50%" y="50%" text-anchor="middle" dominant-baseline="central"
            font-family="sans-serif" font-weight="bold" font-size="${height / 2}" fill="white">${label}</text>
    </svg>`;
}

test("Profile logos adapt to the sidebar, display density and live updates", async ({ profile }) => {
    const square = { rel: "logo", href: "square.svg", type: "image/svg+xml" };
    const variants = [
        { rel: "logo", href: "150x150.png", type: "image/png", width: 150, height: 150 },
        { rel: "logo", href: "71x71.png", type: "image/png", width: 71, height: 71 },
        { rel: "logo", href: "wide.svg", type: "image/svg+xml", width: 512, height: 128 },
    ];
    const icons = path.resolve(__dirname, "../../../resources/ms-store");
    const files = {
        "150x150.png": fs.readFileSync(path.join(icons, "150x150.png")),
        "71x71.png": fs.readFileSync(path.join(icons, "71x71.png")),
        "square.svg": badge(32, 32, "1:1"),
        "wide.svg": badge(512, 128, "Wide 4:1"),
    };
    const second = profile.pack(2, { images: [...variants, { ...square, width: 32, height: 32 }], files });
    const download = profile.holdDownload();
    await profile.start(profile.pack(1, { images: [square, ...variants], files }));
    const session = await profile.page.context().newCDPSession(profile.page);
    const viewport = (width: number, deviceScaleFactor: number) => session.send("Emulation.setDeviceMetricsOverride", {
        width, height: 720, deviceScaleFactor, mobile: false,
    });
    await viewport(1100, 1);
    const settings = profile.page.getByRole("radiogroup").locator('label img[alt=""]');
    await expect(settings).toHaveJSProperty("naturalWidth", 150);
    await expect(settings).toHaveCSS("object-fit", "contain");
    await profile.activate();
    await profile.dismissWelcome();
    await profile.closeSettings();

    const logo = profile.page.locator('nav > div > img[alt=""]');
    await expect(logo).toHaveJSProperty("naturalWidth", 512);
    await expect(logo).toHaveCSS("object-fit", "contain");
    await viewport(800, 1);
    await expect(logo).toHaveJSProperty("naturalWidth", 71);
    await expect(logo).toHaveCSS("width", "50px");
    // CDP needs a viewport resize to dispatch the resolution change. Keep the compact logo box unchanged.
    await viewport(799, 3);
    await expect(logo).toHaveCSS("width", "50px");
    await expect(logo).toHaveJSProperty("naturalWidth", 150);
    await viewport(800, 1);
    await expect(logo).toHaveJSProperty("naturalWidth", 71);

    // The second edition supplies dimensions for the square SVG, now preferred over matching rasters.
    (await download).end(second);
    await expect(logo).toHaveJSProperty("naturalWidth", 32);
    await viewport(1100, 1);
    await expect(logo).toHaveJSProperty("naturalWidth", 512);
    await profile.settings();
    await expect(settings).toHaveJSProperty("naturalWidth", 32);
    await session.detach();
});

test("Profile logos without complete dimensions use manifest order until removed", async ({ profile }) => {
    const download = profile.holdDownload();
    const second = profile.pack(2);
    await profile.start(profile.pack(1, {
        images: [
            { rel: "image", href: "art.svg", width: 75, height: 75 },
            { rel: "logo", href: "first.svg" },
            { rel: "logo", href: "alternate.svg", width: 128 },
        ],
        files: {
            "art.svg": badge(75, 75, "Art"),
            "first.svg": badge(300, 50, "First logo"),
            "alternate.svg": badge(128, 128, "2"),
        },
    }));
    const settings = profile.page.getByRole("radiogroup").locator('label img[alt=""]');
    await expect(settings).toHaveJSProperty("naturalWidth", 300);
    await profile.activate();
    await profile.dismissWelcome();
    const logo = profile.page.locator('nav > div > img[alt=""]');
    await expect(logo).toHaveJSProperty("naturalWidth", 300);
    (await download).end(second);
    await expect(profile.status).toContainText("Profile updated");
    await expect(profile.radio).toBeChecked();
    await expect(settings).toHaveCount(0);
    await expect(logo).toHaveCount(0);
});
