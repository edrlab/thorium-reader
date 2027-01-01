const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

function rendererFiles(src) {
    return fs.readdirSync(src, { recursive: true })
        .filter(file => /\.tsx?$/.test(file) && !file.endsWith(".d.ts"))
        .sort();
}

function fingerprint(root) {
    const src = path.join(root, "src", "renderer");
    const hash = createHash("sha256");
    for (const file of rendererFiles(src)) {
        hash.update(file).update("\0").update(fs.readFileSync(path.join(src, file))).update("\0");
    }
    return hash.digest("hex");
}

// Each suite must finish successfully on unchanged sources. Also bind the
// fingerprint to its JSON so a later targeted run cannot replace that report.
function coverageFiles(name, root = path.resolve(__dirname, "..")) {
    if (name !== "e2e" && name !== "renderer-jest") throw new Error("Unknown coverage suite: " + name);
    const dir = path.join(root, "coverage", name);
    const pending = path.join(dir, "pending.sha256");
    const stamp = path.join(dir, "report.sha256");
    const json = path.join(dir, "coverage-final.json");
    const command = name === "e2e" ? "test:e2e:coverage" : "test:renderer:coverage";
    const stale = () => new Error(`Missing, incomplete or stale ${name} coverage. Run npm run ${command}.`);
    const digest = (source, report) => createHash("sha256").update(source).update(report).digest("hex");
    const checkPending = () => {
        const source = fingerprint(root);
        if (!fs.existsSync(pending) || fs.readFileSync(pending, "utf8") !== source) throw stale();
        return source;
    };

    return {
        checkPending,
        start() {
            fs.rmSync(path.join(root, "coverage", "frontend-lines.json"), { force: true });
            fs.rmSync(dir, { force: true, recursive: true });
            if (name === "e2e") fs.rmSync(path.join(root, "dist", "e2e-coverage"), { force: true, recursive: true });
            fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(pending, fingerprint(root));
        },
        finish() {
            if (!fs.existsSync(json)) throw stale();
            fs.writeFileSync(stamp, digest(checkPending(), fs.readFileSync(json)));
            fs.unlinkSync(pending);
        },
        read() {
            if (fs.existsSync(pending) || !fs.existsSync(stamp) || !fs.existsSync(json)) throw stale();
            const report = fs.readFileSync(json);
            if (fs.readFileSync(stamp, "utf8") !== digest(fingerprint(root), report)) throw stale();
            return JSON.parse(report);
        },
    };
}

module.exports = { coverageFiles, rendererFiles };

if (require.main === module) {
    const [, , operation, name] = process.argv;
    if (name !== "renderer-jest") throw new Error("Use npm run test:e2e:coverage for a complete Electron run.");
    if (operation === "start") coverageFiles(name).start();
    else if (operation === "finish") coverageFiles(name).finish();
    else throw new Error("Expected start or finish followed by renderer-jest");
}
