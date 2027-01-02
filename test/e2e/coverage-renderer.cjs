const { ipcRenderer } = require("electron");

const capture = (event) => {
    const counters = {};
    for (const [file, { s, f, b }] of Object.entries(globalThis.__coverage__ || {})) {
        counters[file] = { s, f, b };
    }
    if (event) {
        ipcRenderer.send("thorium:e2e-coverage", counters);
    } else {
        return ipcRenderer.invoke("thorium:e2e-coverage", counters);
    }
};

// PDF extraction runs in an isolated preload and some windows close before test teardown.
window.addEventListener("load", capture, { once: true });
window.addEventListener("pagehide", capture, { once: true });
globalThis.__thoriumCaptureCoverage = capture;
