import { expect, jest, test } from "@jest/globals";
import { DatabaseSync } from "node:sqlite";
import { sqliteInitTableNote, sqliteTableHasNotesWherePubId } from "readium-desktop/main/db/sqlite/note";

let database: DatabaseSync;
jest.mock("readium-desktop/main/db/sqlite", () => ({ getSqliteDatabaseSync: () => database }));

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
