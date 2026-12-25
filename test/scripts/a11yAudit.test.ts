import { expect, test } from "@jest/globals";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buffer } from "node:stream/consumers";
import { ZipFile } from "yazl";

const { tables, reconcile } = require("../../scripts/a11y-audit.cjs");

async function zip(files: Array<[string, string | Buffer]>) {
    const archive = new ZipFile();
    const result = buffer(archive.outputStream);
    for (const [path, content] of files) {
        archive.addBuffer(typeof content === "string" ? Buffer.from(content) : content, path);
    }
    archive.end();
    return result;
}

function workbook(sheets: Record<string, string>, strings?: string) {
    const files: Array<[string, string]> = [];
    const names: string[] = [];
    const links: string[] = [];
    for (const [name, rows] of Object.entries(sheets)) {
        const id = names.length + 1;
        const path = "worksheets/sheet" + (id + 3) + ".xml";
        names.push(`<sheet name="${name}" sheetId="${id}" r:id="rId${id}"/>`);
        links.push(`<Relationship Id="rId${id}" Target="${id % 2 ? "" : "/xl/"}${path}"/>`);
        files.push(["xl/" + path, "<worksheet><sheetData>" + rows + "</sheetData></worksheet>"]);
    }
    files.push(["xl/workbook.xml", `<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
        <sheets>${names.join("")}</sheets></workbook>`]);
    files.push(["xl/_rels/workbook.xml.rels", "<Relationships>" + links.join("") + "</Relationships>"]);
    if (strings) files.push(["xl/sharedStrings.xml", "<sst>" + strings + "</sst>"]);
    return zip(files);
}

const indexSheet = `<row r="7"><c r="A7" t="inlineStr"><is><t>23 - Test screen</t></is></c><c r="D7"><v>1</v></c></row>`;
const summarySheet = `<row r="3"><c r="A3" t="inlineStr"><is><t>Page</t></is></c>
    <c r="B3" t="str"><v>low</v></c><c r="C3" t="str"><v>medium</v></c><c r="D3" t="str"><v>high</v></c></row>
    <row r="9"><c r="A9" t="s"><v>0</v></c><c r="B9"><v>0</v></c><c r="C9"><v>0</v></c>
    <c r="D9"><v>1</v></c><c r="E9"><v>1</v></c></row>`;
const detailSheet = `<row r="4"><c r="A4" t="str"><v>Issue link</v></c><c r="B4" t="str"><v>Description</v></c>
    <c r="H4" t="str"><v>Severity</v></c><c r="J4" t="str"><v>Dupe</v></c></row>
    <row r="17"><c r="A17" t="str"><f>HYPERLINK("https://example.invalid","other")</f><v>AI900</v></c>
    <c r="B17" t="s"><v>1</v></c><c r="C17" t="str"><v>2.1.1</v></c>
    <c r="H17" t="inlineStr"><is><t>high</t></is></c><c r="J17" t="str"><v>no</v></c>
    <c r="AA17" t="str"><v>Unused</v></c></row>`;
const shared = "<si><t>23 - Test screen</t></si><si><r><t>Clavier &amp; </t></r><r><t>focus&#10;Synthetic notes</t></r></si>";

test("sparse sheets use workbook relationships, rich shared strings and only the cached formula value", async () => {
    const index = await tables(await workbook({ "List 1": indexSheet }));
    const details = await tables(await workbook({ Summary: summarySheet, "Page 23": detailSheet,
        Notes: '<row><c r="invalid"><v>Ignored</v></c></row>' }, shared));
    expect(Object.keys(details)).toEqual(["Summary", "Page 23"]);
    const row = details["Page 23"][1];
    expect(row).toHaveLength(27);
    expect(row[26]).toBe("Unused");
    expect(row[4]).toBeUndefined();
    expect(row[1]).toBe("Clavier & focus\nSynthetic notes");
    const report = reconcile([index, details]);
    expect(report.summary).toMatchObject({ pages: 1, actual: 1, expected: 1, discrepancies: [], status: { unverified: 1 } });
    expect(report.rows).toEqual([expect.objectContaining({
        key: "P23-AI900", criterion: "2.1.1", title: "Clavier & focus", level: "high",
        priority: "P0", pr: undefined, group: "Keyboard and focus", candidateTest: "test/accessibility/selection.e2e.ts",
    })]);
});

test.each([
    ["empty shared string reference", '<c r="A1" t="s"><v/></c>'],
    ["negative shared string reference", '<c r="A1" t="s"><v>-1</v></c>'],
    ["non-numeric shared string reference", '<c r="A1" t="s"><v>NaN</v></c>'],
    ["missing shared string", '<c r="A1" t="s"><v>2</v></c>'],
    ["repeated reference", '<c r="A1"><v>1</v></c><c r="A1"><v>2</v></c>'],
    ["invalid column", '<c r="AAAA1"><v>2</v></c>'],
])("rejects malformed data before reconciliation: %s", async (_reason, cells) => {
    await expect(tables(await workbook({ Summary: "<row>" + cells + "</row>" }, shared))).rejects.toThrow();
});

test("refuses ambiguous or unsupported workbook XML", async () => {
    await expect(tables(await zip([["xl/workbook.xml", "<!DOCTYPE workbook><workbook/>"],
        ["xl/_rels/workbook.xml.rels", "<Relationships/>"]]))).rejects.toThrow(/unsupported XML/i);
    await expect(tables(await zip([["xl/workbook.xml", "<workbook/>"], ["xl/workbook.xml", "<workbook/>"]])))
        .rejects.toThrow(/repeated archive entry/i);
});

const index = { "List 1": [["3 - Example", "", "", "3"], ["999 - Unmapped", "", "", "2"]] };
const columns = ["Issue link", "Description", "Criterion", "", "Element", "", "", "Severity", "", "Dupe"];

test("the deletion and EPUB selection PRs match both the page and the finding within P0", () => {
    const keyboard = (id: string) => [id, "Keyboard", "2.1.1", "", "", "", "", "high", "", "no"];
    const { rows, summary: totals } = reconcile([{
        "List 1": [["4 - Library", "", "", "2"], ["23 - Reader", "", "", "2"]],
        Summary: [["Page", "low", "medium", "high", "total"], ["4 - Library", "0", "0", "2", "2"],
            ["23 - Reader", "0", "0", "2", "2"]],
        "Page 4": [columns, keyboard("AI40"), keyboard("AI69")],
        "Page 23": [columns, keyboard("AI40"), keyboard("AI69")],
    }]);
    expect(totals).toMatchObject({ discrepancies: [], priorities: { P0: 4 } });
    expect(rows).toEqual(expect.arrayContaining([
        expect.objectContaining({ key: "P4-AI40", pr: 4253, candidateTest: "test/accessibility/deletion.e2e.ts" }),
        expect.objectContaining({ key: "P4-AI69", pr: undefined }),
        expect.objectContaining({ key: "P23-AI40", pr: undefined }),
        expect.objectContaining({ key: "P23-AI69", pr: 4258, candidateTest: "test/accessibility/selection.e2e.ts" }),
    ]));
});

test("publication focus and the formatting switch share keyboard tests but have separate PRs", () => {
    const focus = ["AI109", "Focus visible", "2.4.7", "", "", "", "", "high", "", "no"];
    const formatting = ["MI1", "Formatting switch", "3.2.2", "", "", "", "", "high", "", "no"];
    const { rows, summary: totals } = reconcile([{
        "List 1": [["27 - Search", "", "", "2"], ["37 - Settings", "", "", "2"]],
        Summary: [["Page", "low", "medium", "high", "total"], ["27 - Search", "0", "0", "2", "2"],
            ["37 - Settings", "0", "0", "2", "2"]],
        "Page 27": [columns, focus, formatting],
        "Page 37": [columns, focus, formatting],
    }]);
    expect(totals).toMatchObject({ discrepancies: [], priorities: { P0: 4 } });
    expect(rows).toEqual(expect.arrayContaining([
        expect.objectContaining({ key: "P27-AI109", pr: 4260, candidateTest: "test/accessibility/keyboard.e2e.ts" }),
        expect.objectContaining({ key: "P27-MI1", pr: undefined }),
        expect.objectContaining({ key: "P37-AI109", pr: undefined }),
        expect.objectContaining({ key: "P37-MI1", pr: 4262, candidateTest: "test/accessibility/keyboard.e2e.ts" }),
    ]));
});

test("the zoom PR covers the ten audited rows without capturing other findings on the same screens", () => {
    const screens = [
        [5, "AI66", "AI90"], [9, "AI102", "AI135"], [12, "AI56", "AI60"],
        [14, "AI209"], [16, "AI57"], [17, "AI55"], [24, "AI64"],
    ] as const;
    const sample = screens.map(([pageNumber, ...ids]) => {
        const label = pageNumber + " - Example";
        const count = String(ids.length + 1);
        const findings = [...ids, "AI1"].map(id =>
            [id, "Reflow", "1.4.10", "", "", "", "", "high", "", "no"]);
        return { label, count, sheet: "Page " + pageNumber, findings };
    });
    const report = reconcile([{
        "List 1": sample.map(({ label, count }) => [label, "", "", count]),
        Summary: [["Page", "low", "medium", "high", "total"],
            ...sample.map(({ label, count }) => [label, "0", "0", count, count])],
        ...Object.fromEntries(sample.map(({ sheet, findings }) => [sheet, [columns, ...findings]])),
    }]);
    expect(report.summary).toMatchObject({ discrepancies: [], priorities: { P0: 17 } });
    for (const row of report.rows) {
        expect(row.pr).toBe(row.key.endsWith("-AI1") ? undefined : 4256);
    }
});

const summary = [["Page", "low", "medium", "high", "total"], ["3 - Example", "0", "1", "2", "3"],
    ["999 - Unmapped", "2", "0", "0", "2"], ["Total"], ["5 - Not a page", "bad"]];
const page = [columns,
    ["AI10", "Text reflow", "1.4.10", "", "", "", "", "high", "", "yes"],
    ["MI2", "Incorrect heading", "1.3.1", "", "", "", "", "high", "", "no"],
    ["AI2", "Missing name", "4.1.2", "", "", "", "", "medium", "", "no"]];
const details = { Summary: summary, "Page 3": page, "Page 999": [columns,
    ["AI2", "Not a valid HTML element", "", "", "<webview>", "", "", "low", "", "no"],
    ["AI3", "Nonstandard color", "", "", "", "", "", "low", "", "no"]] };

test("issues on the same screen can point to different regressions without claiming verification", () => {
    const report = reconcile([{ "List 1": [["9 - Books", "", "", "2"], ["36 - Notes", "", "", "2"]] }, {
        Summary: [summary[0], ["9 - Books", "0", "0", "2", "2"], ["36 - Notes", "0", "0", "2", "2"]],
        "Page 9": [columns, ["AI1", "Text reflow", "1.4.10", "", "", "", "", "high", "", "no"],
            ["AI2", "Table name", "4.1.2", "", "", "", "", "high", "", "no"]],
        "Page 36": [columns, ["AI1", "\n<h1> used for styling", "1.3.1", "", "", "", "", "high", "", "no"],
            ["AI2", "Colour controls", "4.1.2", "", "", "", "", "high", "", "no"]],
    }]);
    expect(report.summary).toMatchObject({ discrepancies: [], status: { unverified: 4 } });
    expect(report.rows.map((r: { candidateTest: string }) => r.candidateTest)).toEqual([
        "test/accessibility/libraryReflow.e2e.ts", "test/accessibility/controls.e2e.ts",
        "test/accessibility/navigation.e2e.ts", "test/renderer/reader/highlightControls.test.tsx",
    ]);
});

test("equal aggregate counts still expose mismatched page totals and severity swaps with signed deltas", () => {
    const report = reconcile([index, { ...details, Summary: [summary[0],
        ["3 - Example", "0", "2", "1", "3"], ["999 - Unmapped", "1", "0", "0", "3"]] }]);
    expect(report.summary).toMatchObject({ expected: 5, actual: 5, severity: { low: 2, medium: 1, high: 2 },
        priorities: { P0: 1, P1: 1, P2: 1, P3: 2 }, reportedDuplicates: 1, noCandidate: 1 });
    expect(report.summary.discrepancies).toEqual([
        { page: 3, level: "medium", expected: 2, actual: 1, delta: 1 },
        { page: 3, level: "high", expected: 1, actual: 2, delta: -1 },
        { page: 999, check: "summary", index: 2, summary: { low: 1, medium: 0, high: 0, total: 3 } },
        { page: 999, level: "low", expected: 1, actual: 2, delta: -1 },
    ]);
});

test("review status is independent of reported duplicates and candidate tests, including repeated IDs across pages", () => {
    const report = reconcile([details, index], {
        "P3-AI2": { status: "duplicate", of: "P999-AI3", evidence: "Same control on two screens" },
        "P3-MI2": { status: "resolved", evidence: "Manual inspection of the heading" },
        "P999-AI2": { status: "exception", evidence: "Host-specific element" },
        "P999-AI3": { status: "verified", evidence: "Recorded retest" },
    });
    expect(report.summary).toMatchObject({ discrepancies: [], reportedDuplicates: 1,
        status: { verified: 1, duplicate: 1, unverified: 1, resolved: 1, exception: 1 } });
    expect(report.rows).toMatchObject([
        { key: "P3-AI2", status: "duplicate", reportedDuplicate: false, of: "P999-AI3" },
        { key: "P3-AI10", status: "unverified", reportedDuplicate: true, group: "Appearance and reflow" },
        { key: "P3-MI2", status: "resolved", group: "Structure and language" },
        { key: "P999-AI2", group: "Electron frame", candidateTest: "test/accessibility/axe.e2e.ts" },
        { key: "P999-AI3", status: "verified", evidence: "Recorded retest" },
    ]);
});

test.each([
    { extra: index, message: /Duplicate index/ },
    { extra: { Summary: summary }, message: /Duplicate summary/ },
    { extra: { Summary: [summary[0]], "Page 3": [columns, page[1]] }, message: /Duplicate finding/ },
    { extra: { Summary: [summary[0]], "Page 4": [["Unsupported"]] }, message: /Unsupported detail/ },
    { extra: { Summary: [summary[0]], "Page 4": [columns, ["AI1", "Missing fields"]] }, message: /Unrecognized detail/ },
    { extra: { "List 1": [["4 - Example", "", "", "1.5"]] }, message: /Invalid finding count/ },
])("rejects inconsistent exports with $message", ({ extra, message }) => {
    expect(() => reconcile([index, details, extra])).toThrow(message);
});

test.each([
    [],
    null,
    { "P3-AI2": { status: "resolved", evidence: "   " } },
    { "P3-AI2": { status: "resolved", evidence: "Reviewed", of: "P3-AI10" } },
    { "P3-AI2": { status: "unknown", evidence: "Reviewed" } },
    { "P3-AI50": { status: "resolved", evidence: "Not in export" } },
    { "P3-AI2": { status: "duplicate", of: "P3-AI2", evidence: "Circular" } },
    { "P3-AI2": { status: "duplicate", of: "P3-AI10", evidence: "Unreviewed" } },
    { "P3-AI2": { status: "duplicate", of: ["P3-AI10"], evidence: "Not a string" },
        "P3-AI10": { status: "verified", evidence: "Retested" } },
    { "P3-AI2": { status: "duplicate", of: "P3-AI10", evidence: "Excluded" },
        "P3-AI10": { status: "exception", evidence: "Not verified" } },
].map(reviews => ({ reviews })))("rejects invalid review decisions $reviews", ({ reviews }) => {
    expect(() => reconcile([index, details], reviews)).toThrow();
});

test("CLI distinguishes discrepancies from invalid input and never overwrites an existing private report", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thorium-audit-"));
    try {
        const input = join(dir, "synthetic.zip");
        const output = join(dir, "report.json");
        const reviews = join(dir, "reviews.json");
        await writeFile(input, await zip([
            ["example_Pages.xlsx", await workbook({ "List 1": indexSheet.replace("<v>1</v>", "<v>2</v>") })],
            ["nested/example_23.xlsx", await workbook({ Summary: summarySheet, "Page 23": detailSheet }, shared)],
            ["unrelated.xlsx", "Not an audit workbook"],
        ]));
        await writeFile(reviews, JSON.stringify({ "P23-AI900": { status: "verified", evidence: "Synthetic evidence" } }));
        const args = [join(__dirname, "../../scripts/a11y-audit.cjs"), input, output, reviews];
        const run = spawnSync(process.execPath, args, { encoding: "utf8" });
        expect(run.status).toBe(2);
        const saved = await readFile(output, "utf8");
        const report = JSON.parse(saved);
        expect(JSON.parse(run.stdout)).toEqual(report.summary);
        expect(run.stdout).not.toContain("Synthetic evidence");
        expect(report.rows[0]).toMatchObject({ key: "P23-AI900", status: "verified", evidence: "Synthetic evidence" });
        expect(spawnSync(process.execPath, args, { encoding: "utf8" }).status).toBe(1);
        expect(await readFile(output, "utf8")).toBe(saved);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});
