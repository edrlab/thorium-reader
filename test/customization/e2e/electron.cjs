const { app } = require("electron");
const fs = require("node:fs");
const { isIPv4, Socket } = require("node:net");
const path = require("node:path");
const { urlToHttpOptions } = require("node:url");

// Keep test launches separate from the desktop installation and its protocol handlers.
const data = app.commandLine.getSwitchValue("user-data-dir");
if (!path.isAbsolute(data) || path.resolve(app.getPath("userData")) !== path.resolve(data)) {
    throw new Error("An isolated Electron user data directory is required");
}
app.setAsDefaultProtocolClient = () => false;
app.getPreferredSystemLanguages = () => ["en"];

function isLoopback(host) {
    return host === "localhost" || host === "::1" || host === "[::1]" || (isIPv4(host) && host.startsWith("127."));
}

// Check node-fetch destinations before Thorium's agent can forward them to a system proxy.
// Send fixture traffic directly, including requests made after redirects.
for (const client of [require("node:http"), require("node:https")]) {
    for (const method of ["request", "get"]) {
        const send = client[method];
        client[method] = (input, options, callback) => {
            const request = typeof input === "string" || input instanceof URL
                ? { ...urlToHttpOptions(new URL(input)), ...options }
                : input;
            const host = request.hostname || request.host || "localhost";
            if (!isLoopback(host)) throw new Error("E2E blocked external host " + host);
            return send({ ...request, agent: false }, typeof options === "function" ? options : callback);
        };
    }
}

// Node's built-in fetch connects directly through net/tls, bypassing http.request.
const connect = Socket.prototype.connect;
Socket.prototype.connect = function (...args) {
    const [options, hostname] = Array.isArray(args[0]) ? args[0] : args;
    const host = typeof options === "object" ? options.host : typeof hostname === "string" ? hostname : undefined;
    if (host && !isLoopback(host)) return this.destroy(new Error("E2E blocked external host " + host));
    return connect.apply(this, args);
};

// Include partitioned webviews and Electron net.fetch, leaving Thorium's custom schemes alone.
app.on("session-created", session => {
    session.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] },
        ({ url }, respond) => respond({ cancel: !isLoopback(new URL(url).hostname) }));
});

// Electron's native exception dialog blocks unattended tests, even during shutdown.
process.on("uncaughtException", error => {
    const message = error.stack || String(error);
    console.error(message);
    fs.writeFileSync(path.join(data, "main-process-error.txt"), message);
    app.exit(1);
});
if (process.env.THORIUM_E2E_COVERAGE === "1") {
    const { ipcMain } = require("electron");
    const snapshot = ({ sender, senderFrame }, counters) => {
        if (!senderFrame || senderFrame !== sender.mainFrame ||
            !/^(?:filex:\/\/0\.0\.0\.0\/.*\/index_(?:library|reader)\.html|thoriumhttps:\/\/0\.0\.0\.0\/pdfjs\/web\/viewer\.html)(?:[?#]|$)/.test(senderFrame.url)) {
            return false;
        }
        // Overwrite earlier checkpoints from this window, keeping separate launches and guests.
        const runId = process.env.THORIUM_E2E_RUN_ID;
        fs.writeFileSync(path.join(data, `e2e-coverage-${process.pid}-${sender.id}.json`), JSON.stringify({ runId, counters }));
        return true;
    };
    ipcMain.on("thorium:e2e-coverage", snapshot);
    ipcMain.handle("thorium:e2e-coverage", snapshot);
}
require("../../../dist/main.js");
