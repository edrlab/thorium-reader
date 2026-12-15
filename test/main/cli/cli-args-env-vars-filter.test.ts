import { describe, expect, it } from "@jest/globals";
import { findUnsafeCliArg, findUnsafeEnv } from "readium-desktop/main/cli/cli-args-env-vars-filter";

describe("packaged launch hardening", () => {
    it("allows desktop and diagnostic environment variables", () => {
        expect(findUnsafeEnv({
            ELECTRON_OZONE_PLATFORM_HINT: "wayland",
            ELECTRON_ENABLE_LOGGING: "1",
            ELECTRON_DISABLE_SANDBOX: "1",
            ELECTRON_TRASH: "gio",
            ELECTRON_NO_ATTACH_CONSOLE: "1",
            NODE_ENV: "production",
        })).toBeUndefined();
    });

    it.each([
        "NODE_OPTIONS",
        "NODE_EXTRA_CA_CERTS",
        "NODE_PATH",
        "NODE_TLS_REJECT_UNAUTHORIZED",
        "ELECTRON_RUN_AS_NODE",
        "ELECTRON_NO_ASAR",
        "ELECTRON_PROFILE_INIT_SCRIPTS",
        "ELECTRON_LOG_FILE",
        "ELECTRON_SOME_FUTURE_VARIABLE",
    ])("rejects %s", (name) => {
        expect(findUnsafeEnv({ [name]: "1" })).toBe(name);
    });

    it("matches environment variable names case-insensitively", () => {
        expect(findUnsafeEnv({ node_options: "--require=/tmp/x.js" })).toBe("node_options");
        expect(findUnsafeEnv({ electron_ozone_platform_hint: "wayland" })).toBeUndefined();
    });

    it("allows end-user switches without inspecting positional arguments", () => {
        expect(findUnsafeCliArg([
            "/opt/thorium/thorium",
            "--disable-gpu",
            "--disable-gpu-compositing",
            "--disable-dev-shm-usage",
            "--no-sandbox",
            "--enable-logging",
            "--enable-logging=file",
            "--log-level=1",
            "--ozone-platform=x11",
            "--user-data-dir=/tmp/thorium",
            "--shared-computer",
            "/home/user/--logs/book.epub",
        ])).toBeUndefined();
    });

    it.each([
        "-r",
        "--require=./injected.js",
        "--import=./injected.mjs",
        "--inspect",
        "--inspect-brk=0.0.0.0:9229",
        "--debug",
        "--remote-debugging-port=9222",
        "--remote-allow-origins=*",
        "--js-flags=--allow-natives-syntax",
        "--enable-features=SomeFeature",
        "--disable-web-security",
        "--log-file=/tmp/thorium.log",
        "--log-net-log=/tmp/net.json",
        "--ignore-certificate-errors",
        "--force-fieldtrials=Test",
    ])("rejects %s", (arg) => {
        expect(findUnsafeCliArg(["/opt/thorium/thorium", arg])).toBeDefined();
    });

    it("ignores the executable path and still scans arguments after the switch terminator", () => {
        expect(findUnsafeCliArg(["--inspect"])).toBeUndefined();
        expect(findUnsafeCliArg(["/opt/thorium/thorium", "--", "--inspect"])).toBe("--inspect");
        expect(findUnsafeCliArg(["/opt/thorium/thorium", "--", "--disable-gpu"])).toBeUndefined();
    });
});
