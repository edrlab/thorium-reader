const { app } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

// Keep test launches separate from the desktop installation and its protocol handlers.
const data = app.commandLine.getSwitchValue("user-data-dir");
if (!path.isAbsolute(data) || path.resolve(app.getPath("userData")) !== path.resolve(data)) {
    throw new Error("An isolated Electron user data directory is required");
}
app.setAsDefaultProtocolClient = () => false;
app.getPreferredSystemLanguages = () => ["en"];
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
        fs.writeFileSync(path.join(data, `e2e-coverage-${process.pid}-${sender.id}.json`), JSON.stringify(counters));
        return true;
    };
    ipcMain.on("thorium:e2e-coverage", snapshot);
    ipcMain.handle("thorium:e2e-coverage", snapshot);
}
require("../../../dist/main.js");
