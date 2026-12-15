// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

// Node options and certificates are injected before the application starts.
const BLOCKED_NODE_ENV = new Set([
    "NODE_EXTRA_CA_CERTS",
    "NODE_OPENSSL_CONF",
    "NODE_OPTIONS",
    "NODE_PATH",
    "NODE_REPL_EXTERNAL_MODULE",
    "NODE_TLS_REJECT_UNAUTHORIZED",
    "NODE_V8_COVERAGE",
]);

// Allow-list rather than blocking a prefix: unknown future ELECTRON_* variables
// must not weaken the packaged application behind our back.
const ALLOWED_ELECTRON_ENV = new Set([
    "ELECTRON_DEFAULT_ERROR_MODE",
    "ELECTRON_DEBUG_DRAGGABLE_REGIONS",
    "ELECTRON_DEBUG_MSIX_UPDATER",
    "ELECTRON_DEBUG_NOTIFICATIONS",
    // Equivalent to --no-sandbox, which end-users may need on Linux systems
    // where the Chromium sandbox cannot be initialized.
    "ELECTRON_DISABLE_SANDBOX",
    "ELECTRON_DISABLE_SECURITY_WARNINGS",
    "ELECTRON_ENABLE_LOGGING",
    "ELECTRON_ENABLE_SECURITY_WARNINGS",
    "ELECTRON_ENABLE_STACK_DUMPING",
    "ELECTRON_FORCE_IS_PACKAGED",
    "ELECTRON_FORCE_WINDOW_MENU_BAR",
    // Install-time variables from the electron npm package, ignored at runtime.
    "ELECTRON_INSTALL_ARCH",
    "ELECTRON_INSTALL_PLATFORM",
    "ELECTRON_NO_ATTACH_CONSOLE",
    "ELECTRON_OVERRIDE_DIST_PATH",
    // Removed from Electron 38+, but still exported globally by some desktops.
    "ELECTRON_OZONE_PLATFORM_HINT",
    "ELECTRON_TRASH",
    "ELECTRON_USE_UBUNTU_NOTIFIER",
]);

// Switches that are safe for end-user diagnostics / GPU / sandbox workarounds,
// even though the family is otherwise rejected.
const ALLOWED_CLI_SWITCHES = new Set([
    "--disable-dev-shm-usage",
    "--disable-gpu",
    "--disable-gpu-compositing",
    "--disable-setuid-sandbox",
    "--disable-software-rasterizer",
    "--enable-logging",
    "--log-level",
    "--no-sandbox",
]);

const BLOCKED_CLI_SWITCHES = new Set([
    "-r",
    "--allow-insecure-localhost",
    "--allow-running-insecure-content",
    "--auto-open-devtools-for-tabs",
    "--expose-internals",
    "--import",
    "--open-devtools",
    "--reduce-security-for-testing",
    "--require",
    "--use-bundled-ca",
    "--use-openssl-ca",
]);

const BLOCKED_CLI_SWITCH_PREFIXES = [
    "--auth",
    "--debug",
    "--disable",
    "--disk",
    "--dns",
    "--enable",
    "--experimental",
    "--flag",
    "--force",
    "--host",
    "--ignore",
    "--import",
    "--inspect",
    "--js",
    "--log",
    "--proxy",
    "--remote",
    "--require",
    "--throw",
    "--trace",
];

const normalizeSwitch = (arg: string) => arg.split("=", 1)[0].toLowerCase();

export function findUnsafeEnv(env: NodeJS.ProcessEnv): string | undefined {
    for (const rawName of Object.keys(env)) {
        const name = rawName.toUpperCase();
        if (BLOCKED_NODE_ENV.has(name)) {
            return rawName;
        }
        if (name.startsWith("ELECTRON_") && !ALLOWED_ELECTRON_ENV.has(name)) {
            return rawName;
        }
    }
    return undefined;
}

export function findUnsafeCliArg(
    argv: readonly string[],
): string | undefined {
    for (const rawArg of argv.slice(1)) {
        // Skip the "--" terminator itself, but keep scanning: CLI args after it may still be interpreted downstream.
        if (rawArg === "--") {
            continue;
        }
        if (!rawArg.startsWith("-") || rawArg === "-") {
            continue;
        }
        const name = normalizeSwitch(rawArg);
        if (ALLOWED_CLI_SWITCHES.has(name)) {
            continue;
        }
        if (BLOCKED_CLI_SWITCHES.has(name) ||
            BLOCKED_CLI_SWITCH_PREFIXES.some((prefix) => name.startsWith(prefix))) {
            return name;
        }
    }
    return undefined;
}
