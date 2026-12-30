const { app, BrowserWindow } = require("electron");
const { convertHttpUrlToCustomScheme } = require("@r2-navigator-js/electron/common/sessions");
const { getWebViewSession } = require("@r2-navigator-js/electron/main/sessions");
const { initGlobalConverters_GENERIC, initGlobalConverters_SHARED } = require("@r2-shared-js/init-globals");
const observer = require("./observeParse.cjs");
const {
    initSessions, streamerAddPublications, streamerCachedPublication, streamerLoadOrGetCachedPublication,
    streamerRemovePublications,
} = require("readium-desktop/main/streamer/streamerNoHttp");

initGlobalConverters_SHARED();
initGlobalConverters_GENERIC();
initSessions();

const book = app.commandLine.getSwitchValue("epub");
const [manifest] = streamerAddPublications([book]);
const url = convertHttpUrlToCustomScheme("thoriumhttps://0.0.0.0" + manifest);
let win;
app.whenReady().then(() => {
    win = new BrowserWindow({ show: false, webPreferences: { session: getWebViewSession() } });
    return win.loadURL(new URL("EPUB/pr01.xhtml", url).href);
});

app.once("close-after-cache-hit", () => {
    // Keep the chapter open but force the next renderer request to parse the EPUB again.
    streamerRemovePublications([book]);
    streamerAddPublications([book]);
    observer.onParsed = async (file) => {
        const cached = streamerCachedPublication(file);
        const hit = await streamerLoadOrGetCachedPublication(file);
        streamerRemovePublications([file]);
        app.sharedPublicationRemoved = file === book && cached === hit;
    };
});

app.on("before-quit", () => streamerRemovePublications([book]));
