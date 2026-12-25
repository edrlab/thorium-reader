// Read only the exported tables. Never follow workbook links or evaluate formulas.
const { readFile, writeFile } = require("node:fs/promises");
const { DOMParser } = require("@xmldom/xmldom");
const yauzl = require("yauzl");

async function entries(data, wanted) {
    const archive = await new Promise((resolve, reject) =>
        yauzl.fromBuffer(data, { lazyEntries: true }, (error, file) => error ? reject(error) : resolve(file)));
    const files = new Map();
    let remaining = 128 * 1024 * 1024;
    return new Promise((resolve, reject) => {
        archive.on("error", reject);
        archive.on("end", () => resolve(files));
        archive.on("entry", entry => {
            if (!wanted.test(entry.fileName)) {
                archive.readEntry();
                return;
            }
            remaining -= entry.uncompressedSize;
            if (remaining < 0 || files.has(entry.fileName)) {
                reject(new Error("Oversized or repeated archive entry"));
                return;
            }
            archive.openReadStream(entry, (error, stream) => {
                if (error) return reject(error);
                const chunks = [];
                stream.on("error", reject);
                stream.on("data", chunk => chunks.push(chunk));
                stream.on("end", () => {
                    files.set(entry.fileName, Buffer.concat(chunks));
                    archive.readEntry();
                });
            });
        });
        archive.readEntry();
    });
}

async function tables(data) {
    const files = await entries(data, /^xl\/(?:workbook|sharedStrings|worksheets\/sheet\d+)\.xml$|^xl\/_rels\/workbook\.xml\.rels$/);
    function xml(name) {
        const source = files.get(name)?.toString("utf8");
        if (!source || /<!DOCTYPE/i.test(source)) throw new Error("Missing or unsupported XML " + name);
        return new DOMParser().parseFromString(source, "application/xml");
    }
    const nodes = (doc, tag) => Array.from(doc.getElementsByTagName(tag));
    const links = new Map(nodes(xml("xl/_rels/workbook.xml.rels"), "Relationship")
        .map(link => [link.getAttribute("Id"), link.getAttribute("Target")]));
    const shared = files.has("xl/sharedStrings.xml") ?
        nodes(xml("xl/sharedStrings.xml"), "si").map(item => item.textContent) : [];
    const result = {};
    for (const sheet of nodes(xml("xl/workbook.xml"), "sheet")) {
        const name = sheet.getAttribute("name");
        if (!/^(Summary|List 1|Page \d+)$/.test(name)) continue;
        const target = links.get(sheet.getAttribute("r:id"));
        if (!target || result[name]) throw new Error("Unresolved or duplicate sheet " + name);
        const doc = xml(target.startsWith("/") ? target.slice(1) : "xl/" + target);
        result[name] = nodes(doc, "row").map(row => {
            const cells = [];
            for (const cell of nodes(row, "c")) {
                const col = cell.getAttribute("r")?.match(/^([A-Z]+)\d+$/)?.[1];
                if (!col || col.length > 3) throw new Error("Invalid cell reference");
                const index = [...col].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
                const value = nodes(cell, "v")[0]?.textContent ?? nodes(cell, "is")[0]?.textContent ?? "";
                if (Object.hasOwn(cells, index)) throw new Error("Duplicate cell reference");
                if (cell.getAttribute("t") === "s") {
                    if (!/^\d+$/.test(value) || Number(value) >= shared.length) throw new Error("Invalid shared string index");
                    cells[index] = shared[Number(value)];
                } else {
                    cells[index] = value;
                }
            }
            return cells;
        });
    }
    return result;
}

const severity = ["low", "medium", "high"];
const priorityPRs = { P1: 4246, P2: 4247, P3: 4248 };
const zoomFindings = new Set([
    "P5-AI66", "P5-AI90", "P9-AI102", "P9-AI135",
    "P12-AI56", "P12-AI60", "P14-AI209", "P16-AI57", "P17-AI55", "P24-AI64",
]);

function candidate(page, level, title, criterion, element) {
    const keyboard = /^(2\.1\.1|2\.4\.7|3\.2\.2|1\.4\.(4|10|12))$/.test(criterion);
    const priority = level === "high" ? (keyboard ? "P0" : "P1") : level === "medium" ? "P2" : "P3";
    let group = "Control names and feedback";
    if (/not a valid HTML element/i.test(title)) {
        group = /webview/i.test(element + title) ? "Electron frame" : "Sprite metadata";
    } else if (/(contrast|colour|color|resizing|reflow|text style|hover)/i.test(title)) {
        group = "Appearance and reflow";
    } else if (["1.3.1", "2.4.2", "3.1.2"].includes(criterion)) {
        group = "Structure and language";
    } else if (keyboard) {
        group = "Keyboard and focus";
    }
    const screens = {
        1: "libraryReflow", 2: "axe", 3: "publicationInfo", 4: "deletion", 5: "libraryReflow",
        6: "feedback", 7: "feedback", 8: "feedback", 9: "controls", 10: "libraryReflow",
        11: "catalogReflow", 12: "catalogReflow", 13: "catalogReflow", 14: "catalogReflow",
        15: "catalogSession", 16: "catalogReflow", 17: "catalogReflow", 18: "librarySettings", 19: "feedback",
        20: "librarySettings", 21: "feedback", 22: "librarySettings", 23: "selection",
        24: "playerReflow", 25: "controls", 26: "playerReflow", 27: "keyboard", 28: "keyboard",
        29: "navigation", 30: "results", 31: "results", 32: "readerFeedback", 33: "export",
        34: "readerFeedback", 35: "readerFeedback", 36: "results", 37: "readerSettings",
        38: "readerSettings", 39: "readerSettings",
    };
    let suite = screens[page];
    if (group === "Sprite metadata" || group === "Electron frame" || /<iframe>/i.test(title)) {
        suite = "axe";
    } else if (page === 9 && /^1\.4\.(4|10|12)$/.test(criterion)) {
        suite = "libraryReflow";
    } else if (page === 37 && criterion === "3.2.2") {
        suite = "keyboard";
    } else if (page === 19 && level === "high") {
        suite = "controls";
    } else if ([30, 31, 36].includes(page) && /<h1>/i.test(title)) {
        suite = "navigation";
    }
    const candidateTest = page === 36 && level === "high" && criterion === "4.1.2"
        ? "test/renderer/reader/highlightControls.test.tsx"
        : suite && "test/accessibility/" + suite + ".e2e.ts";
    return { priority, pr: priorityPRs[priority], group, candidateTest };
}

function reconcile(books, decisions = {}) {
    if (!decisions || Array.isArray(decisions) || typeof decisions !== "object") throw new Error("Invalid review data");
    const summaries = new Map();
    const counts = new Map();
    const issues = new Map();
    const discrepancies = [];
    const pageNumber = label => Number(label?.match(/^(\d+)\s*-/)?.[1]);
    const count = value => {
        if (!/^\d+$/.test(value)) throw new Error("Invalid finding count");
        return Number(value);
    };
    for (const book of books) {
        for (const [label, , , total] of book["List 1"] || []) {
            const page = pageNumber(label);
            if (!page) continue;
            if (counts.has(page)) throw new Error("Duplicate index page " + page);
            counts.set(page, count(total));
        }
        const summaryRows = book.Summary ?? [];
        const start = summaryRows.findIndex(r => r[0] === "Page" && r[1] === "low" && r[2] === "medium" && r[3] === "high");
        if (start < 0 && !book["List 1"]) throw new Error("Unsupported Summary headers");
        for (const [label, low, medium, high, total] of summaryRows.slice(start + 1)) {
            if (label === "Total") break;
            const page = pageNumber(label);
            if (!page || start < 0) continue;
            if (summaries.has(page)) throw new Error("Duplicate summary page " + page);
            summaries.set(page, { low: count(low), medium: count(medium), high: count(high), total: count(total) });
        }
        for (const [sheet, rows] of Object.entries(book)) {
            const page = Number(sheet.match(/^Page (\d+)$/)?.[1]);
            if (!page) continue;
            const header = rows.findIndex(r => r[0] === "Issue link" && r[1] === "Description" &&
                r[7] === "Severity" && r[9] === "Dupe");
            if (header < 0) throw new Error("Unsupported detail columns on " + sheet);
            for (const [id, description, criterion, , element, , , level, , duplicate] of rows.slice(header + 1)) {
                if (!id && !description && !level) continue;
                if (!/^(AI|MI)\d+$/.test(id) || !severity.includes(level) || !description || !["yes", "no"].includes(duplicate)) {
                    throw new Error("Unrecognized detail row on " + sheet);
                }
                const key = "P" + page + "-" + id;
                if (issues.has(key)) throw new Error("Duplicate finding " + key);
                const title = description.trim().split("\n")[0].trim();
                if (!title) throw new Error("Missing title for " + key);
                const match = candidate(page, level, title, criterion, element);
                if (key === "P4-AI40") match.pr = 4253;
                if (key === "P23-AI69") match.pr = 4258;
                if (key === "P27-AI109") match.pr = 4260;
                if (key === "P37-MI1") match.pr = 4262;
                if (zoomFindings.has(key)) match.pr = 4256;
                issues.set(key, { key, page, level, criterion, title, ...match,
                    reportedDuplicate: duplicate === "yes", status: "unverified" });
            }
        }
    }
    if (!counts.size || !summaries.size || !issues.size) throw new Error("Missing index, summary or detail data");
    for (const [key, decision] of Object.entries(decisions)) {
        const row = issues.get(key);
        if (!row || !["verified", "resolved", "duplicate", "exception"].includes(decision?.status) ||
            typeof decision.evidence !== "string" || !decision.evidence.trim()) throw new Error("Invalid review for " + key);
        if (decision.status !== "duplicate" && decision.of !== undefined) throw new Error("Unexpected duplicate target for " + key);
        if (decision.status === "duplicate" && (typeof decision.of !== "string" ||
            !["verified", "resolved"].includes(decisions[decision.of]?.status))) {
            throw new Error("Duplicate requires a verified target for " + key);
        }
        Object.assign(row, { status: decision.status, evidence: decision.evidence, of: decision.of });
    }
    const rows = [...issues.values()].sort((a, b) => a.page - b.page || a.key.localeCompare(b.key, "en", { numeric: true }));
    const pages = [...new Set([...counts.keys(), ...summaries.keys(), ...rows.map(r => r.page)])].sort((a,b) => a-b);
    for (const page of pages) {
        const summary = summaries.get(page);
        const found = rows.filter(r => r.page === page);
        if (!summary || counts.get(page) !== summary.total ||
            severity.reduce((sum, level) => sum + summary[level], 0) !== summary.total) {
            discrepancies.push({ page, check: "summary", index: counts.get(page), summary });
        }
        for (const level of severity) {
            const actual = found.filter(row => row.level === level).length;
            const expected = summary?.[level] ?? 0;
            if (expected !== actual) discrepancies.push({ page, level, expected, actual, delta: expected - actual });
        }
    }
    const groupBy = key => Object.fromEntries([...new Set(rows.map(r => r[key]))].map(value =>
        [value, rows.filter(r => r[key] === value).length]));
    return { summary: { pages: pages.length, expected: [...counts.values()].reduce((a,b) => a+b, 0), actual: rows.length,
        severity: groupBy("level"), priorities: groupBy("priority"), status: groupBy("status"),
        groups: groupBy("group"),
        reportedDuplicates: rows.filter(r => r.reportedDuplicate).length,
        noCandidate: rows.filter(r => !r.candidateTest).length, discrepancies }, rows };
}

async function main([input, output, reviews]) {
    if (!input || !output) throw new Error("Usage: node scripts/a11y-audit.cjs <audit.zip> <new-private-file.json> [review.json]");
    const files = await entries(await readFile(input), /_(?:Pages|\d+)\.xlsx$/i);
    const books = [];
    for (const data of files.values()) books.push(await tables(data));
    const report = reconcile(books, reviews ? JSON.parse(await readFile(reviews, "utf8")) : {});
    await writeFile(output, JSON.stringify(report, undefined, 2) + "\n", { flag: "wx", mode: 0o600 });
    console.log(JSON.stringify(report.summary));
    if (report.summary.discrepancies.length) process.exitCode = 2;
}

module.exports = { tables, reconcile };
if (require.main === module) main(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
