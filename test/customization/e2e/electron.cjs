const { app } = require("electron");
const path = require("node:path");

// Keep test launches separate from the desktop installation and its protocol handlers.
const data = app.commandLine.getSwitchValue("user-data-dir");
if (!path.isAbsolute(data) || path.resolve(app.getPath("userData")) !== path.resolve(data)) {
    throw new Error("An isolated Electron user data directory is required");
}
app.setAsDefaultProtocolClient = () => false;
app.getPreferredSystemLanguages = () => ["en"];
require("../../../dist/main.js");
