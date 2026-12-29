import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { DatabaseSync } from "node:sqlite";
import { EDrawType, INoteState } from "readium-desktop/common/redux/states/renderer/note";
import {
    sqliteInitTableNote, sqliteSaveAnnotation, sqliteTableHasNotesWherePubId, sqliteTableNoteInsert,
    sqliteTableNoteUpdate, sqliteTableSelectAllNotesWherePubId,
} from "readium-desktop/main/db/sqlite/note";

let database: DatabaseSync;
jest.mock("readium-desktop/main/db/sqlite", () => ({ getSqliteDatabaseSync: () => database }));

describe("annotation save reconciliation", () => {
    const note: INoteState = {
        uuid: "annotation-id", group: "annotation", created: 1, index: 1, textualValue: "Observation",
        drawType: EDrawType.underline, color: { red: 255, green: 255, blue: 0 }, tags: ["first"],
        locatorExtended: {
            locator: { href: "chapter.xhtml", locations: {}, text: { highlight: "x".repeat(300) } },
        } as INoteState["locatorExtended"],
    };

    beforeEach(() => {
        database = new DatabaseSync(":memory:");
        sqliteInitTableNote();
    });
    afterEach(() => database.close());

    test("only a retry can match a minimized locator, including after export selectors are generated", () => {
        expect(sqliteSaveAnnotation("book", note, false)).toBe("inserted");
        expect(sqliteSaveAnnotation("book", note, false)).toBe("conflict");
        expect(sqliteSaveAnnotation("book", note, true)).toBe("matched");
        const [stored] = sqliteTableSelectAllNotesWherePubId("book");
        expect(stored.locatorExtended.locator.text.highlight).toHaveLength(200);
        const enriched = { ...stored, readiumAnnotation: { export: { selector: [{ type: "TextQuoteSelector" }] } } };
        expect(sqliteTableNoteUpdate(enriched)).toBe(true);
        database.exec("CREATE TRIGGER reject_insert BEFORE INSERT ON notes BEGIN SELECT RAISE(ABORT, 'unexpected write'); END");
        expect(sqliteSaveAnnotation("book", note, true)).toBe("matched");
        expect(sqliteSaveAnnotation("other", note, true)).toBe("conflict");
        expect(sqliteSaveAnnotation("book", { ...note, textualValue: "Edited" }, true)).toBe("conflict");
        expect(sqliteSaveAnnotation("book", { ...note, locatorExtended: undefined }, true)).toBe("conflict");
        const differentSelectors: INoteState = { ...note, readiumAnnotation: { export: { selector: [] } } };
        expect(sqliteSaveAnnotation("book", differentSelectors, true)).toBe("conflict");
        expect(sqliteTableSelectAllNotesWherePubId("book")).toEqual([enriched]);
    });

    test("an ignored insert rechecks the winner's UUID and publication before acknowledging the retry", () => {
        database.exec(`
            CREATE TRIGGER competing_insert BEFORE INSERT ON notes WHEN NEW.updated_at <> 0 BEGIN
                INSERT INTO notes (pub_id, note_id, note_json, updated_at)
                VALUES (CASE WHEN NEW.note_id = 'collision' THEN 'other' ELSE NEW.pub_id END, NEW.note_id, NEW.note_json, 0);
            END
        `);
        expect(sqliteSaveAnnotation("book", note, true)).toBe("matched");
        expect(sqliteSaveAnnotation("book", { ...note, uuid: "collision" }, true)).toBe("conflict");
        expect(sqliteTableSelectAllNotesWherePubId("book")).toHaveLength(1);
        expect(sqliteTableSelectAllNotesWherePubId("other")).toHaveLength(1);
    });

    test("only a confirmed absence permits another insert after a write failure", () => {
        database.exec("PRAGMA query_only = ON");
        expect(sqliteSaveAnnotation("book", note, false)).toBe("failed");
        database.exec("PRAGMA query_only = OFF");
        expect(sqliteSaveAnnotation("book", note, true)).toBe("inserted");
        database.prepare("UPDATE notes SET note_json = ? WHERE note_id = ?").run("{", note.uuid);
        expect(sqliteSaveAnnotation("book", note, true)).toBe("unconfirmed");
        expect(database.prepare("SELECT note_json FROM notes").get().note_json).toBe("{");
        database.exec("DROP TABLE notes");
        expect(sqliteSaveAnnotation("book", note, true)).toBe("unconfirmed");
    });
});

test("only a newly persisted annotation can acknowledge a save, while migration stays idempotent", () => {
    database = new DatabaseSync(":memory:");
    try {
        const note: INoteState = {
            uuid: "annotation-id", group: "annotation", created: 1, index: 1,
            drawType: EDrawType.solid_background, color: { red: 255, green: 255, blue: 0 },
        };
        expect(sqliteTableNoteInsert("book", [note], { requireNew: true })).toBe(false);
        sqliteInitTableNote();
        expect(sqliteTableNoteInsert("book", [note], { requireNew: true })).toBe(true);
        expect(sqliteTableNoteInsert("book", [note], { requireNew: true })).toBe(false);
        expect(sqliteTableNoteInsert("book", [note])).toBe(true);
    } finally {
        database.close();
    }
});

test("the deletion check counts damaged notes for the correct book and never treats a database error as empty", () => {
    database = new DatabaseSync(":memory:");
    try {
        expect(() => sqliteTableHasNotesWherePubId("book")).toThrow(/no such table/);
        sqliteInitTableNote();
        const insert = database.prepare("INSERT INTO notes (pub_id, note_id, note_json) VALUES (?, ?, ?)");
        insert.run("other", "bookmark", JSON.stringify({ group: "bookmark" }));
        expect(sqliteTableHasNotesWherePubId("book")).toBe(false);
        insert.run("book", "broken", '{"textualValue":');
        expect(sqliteTableHasNotesWherePubId("book")).toBe(true);
        database.prepare("DELETE FROM notes WHERE pub_id = ?").run("book");
        expect(sqliteTableHasNotesWherePubId("book")).toBe(false);
        expect(sqliteTableHasNotesWherePubId("other")).toBe(true);
    } finally {
        database.close();
    }
});
