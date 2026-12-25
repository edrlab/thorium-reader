const { app } = require("electron");
const path = require("node:path");

try {
    const data = app.commandLine.getSwitchValue("user-data-dir");
    if (!app.isPackaged) throw new Error("Expected a packaged test application");
    if (!path.isAbsolute(data) || path.resolve(app.getPath("userData")) !== path.resolve(data)) {
        throw new Error("Expected an isolated test profile");
    }
    app.setAsDefaultProtocolClient = () => false;
    app.getPreferredSystemLanguages = () => ["en"];
    require("./main.js");
} catch (error) {
    console.error(error);
    app.exit(1);
}
