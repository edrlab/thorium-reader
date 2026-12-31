
import debug_ from "debug";
import { isDeepStrictEqual } from "node:util";
import { getSqliteDatabaseSync } from ".";
import type { AnnotationSaveResult } from "readium-desktop/common/redux/states/renderer/annotation";
import { INoteState } from "readium-desktop/common/redux/states/renderer/note";
import { minimizeLocatorExtended } from "readium-desktop/common/redux/states/locatorInitialState";
import { JsonStringifySortedKeys } from "readium-desktop/common/utils/json";

const debug = debug_("readium-desktop:main:db:sqlite:note");

const INSERT_NOTE_SQL = "INSERT OR IGNORE INTO notes (pub_id, note_id, note_json) VALUES (?, ?, ?)";

const serializeNote = (note: INoteState): string => JsonStringifySortedKeys(note.locatorExtended ? {
    ...note,
    locatorExtended: minimizeLocatorExtended(note.locatorExtended),
} : note);

export const sqliteInitTableNote = () => {

    const database = getSqliteDatabaseSync();

    try {
        database.exec(`
            CREATE TABLE IF NOT EXISTS notes (
            id INTEGER PRIMARY KEY,
            created_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
            updated_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
            pub_id TEXT NOT NULL,
            note_id TEXT NOT NULL UNIQUE,
            note_json TEXT NOT NULL
            ) STRICT
        `);
    } catch (e) {
        debug("SQLITE INIT TABLE NOTE ERROR !!!");
        debug(e);

        throw new Error("Cannot instanciate sqlite database with the table 'notes'");
    }


    debug("SQLITE INIT TABLE NOTE");

};


export const sqliteTableNoteInsert = (pubId: string, notes: INoteState[], options?: { requireNew: boolean }): boolean => {

    const database = getSqliteDatabaseSync();

    try {
        const stm = database.prepare(INSERT_NOTE_SQL);
        debug("SQLITE INSERT STATEMENT:", stm.sourceSQL);
        for (const note of notes) {
            const result = stm.run(pubId, note.uuid, serializeNote(note));
            debug(`TRYING TO INSERT ${note.uuid} from ${pubId} in sqlite notes table, result=`, result);
            // Migrations tolerate duplicates. An ignored INSERT must never
            // acknowledge a new annotation and consume the user's selection.
            if (options?.requireNew && !result.changes) return false;
        }

    } catch (e) {
        debug(`SQLITE INSERT notes (${notes.length}) ERROR !!!`);
        debug(e);
        return false;
    }
    return true;
};

export const sqliteSaveAnnotation = (pubId: string, note: INoteState, retry: boolean): AnnotationSaveResult => {
    try {
        const serialized = serializeNote(note);
        const lookup = (): AnnotationSaveResult | undefined => {
            try {
                // note_id is globally unique, including across publications.
                const row = getSqliteDatabaseSync().prepare("SELECT pub_id, note_json FROM notes WHERE note_id = ?").get(note.uuid);
                if (!row) return undefined;
                if (!retry || row.pub_id !== pubId) return { outcome: "conflict" };
                if (typeof row.note_json !== "string") return { outcome: "unconfirmed" };
                if (row.note_json === serialized) return { outcome: "matched", note };

                // Another reader may have generated export selectors since the insert.
                // Compare persisted representations but return the full submitted locator.
                const stored: INoteState = JSON.parse(row.note_json);
                const selector = stored?.readiumAnnotation?.export?.selector;
                const candidate = note.readiumAnnotation?.export === undefined && Array.isArray(selector) ?
                    { ...note, readiumAnnotation: { ...note.readiumAnnotation, export: { selector } } } : note;
                const expected = candidate === note ? serialized : serializeNote(candidate);
                return isDeepStrictEqual(stored, JSON.parse(expected)) ?
                    { outcome: "matched", note: candidate } : { outcome: "conflict" };
            } catch (e) {
                debug("SQLITE annotation lookup failed", e);
                return { outcome: "unconfirmed" };
            }
        };
        if (retry) {
            const existing = lookup();
            if (existing) return existing;
        }
        const result = getSqliteDatabaseSync().prepare(INSERT_NOTE_SQL).run(pubId, note.uuid, serialized);
        // A competing insert may have claimed this UUID since the lookup.
        return result.changes ? { outcome: "inserted", note } : lookup() ?? { outcome: "failed" };
    } catch (e) {
        debug("SQLITE annotation insert failed", e);
        return { outcome: "failed" };
    }
};

export const sqliteTableNoteInsertOrReplace = (pubId: string, notes: INoteState[]): boolean => {

    const database = getSqliteDatabaseSync();

    try {
        const stm = database.prepare("INSERT OR REPLACE INTO notes (pub_id, note_id, note_json) VALUES (?, ?, ?)");
        debug("SQLITE INSERT OR REPLACE STATEMENT:", stm.sourceSQL);
        for (const note of notes) {
            const result = stm.run(pubId, note.uuid, serializeNote(note));
            debug(`TRYING TO INSERT OR REPLACE ${note.uuid} from ${pubId} in sqlite notes table, result=`, result);
        }

    } catch (e) {
        debug(`SQLITE INSERT OR REPLACE notes (${notes.length}) ERROR !!!`);
        debug(e);
        return false;
    }
    return true;
};

export const sqliteTableNoteUpdate = (note: INoteState): boolean => {

    const database = getSqliteDatabaseSync();

    try {
        const stm = database.prepare("UPDATE notes SET updated_at=(strftime('%s','now')),note_json=? WHERE note_id=?");
        debug("SQLITE UPDATE STATEMENT:", stm.sourceSQL);
        const result = stm.run(serializeNote(note), note.uuid);
        debug(`TRYING TO UPDATE ${note.uuid} in sqlite notes table, result=`, result);

    } catch (e) {
        debug(`SQLITE UPDATE note (${note.uuid}) ERROR !!!`);
        debug(e);
        return false;
    }

    return true;
};

// A deletion warning must include unreadable notes and distinguish lookup failure from an empty result.
export const sqliteTableHasNotesWherePubId = (pubId: string): boolean =>
    getSqliteDatabaseSync().prepare("SELECT 1 FROM notes WHERE pub_id = ? LIMIT 1").get(pubId) !== undefined;

export const sqliteTableSelectAllNotesWherePubId = (pubId: string): INoteState[] => {

    const database = getSqliteDatabaseSync();

    try {
        const stm = database.prepare("SELECT (note_json) FROM notes where pub_id=? ORDER BY updated_at");
        debug("SQLITE SELECT STATEMENT:", stm.sourceSQL);
        const result = stm.all(pubId);
        debug(`TRYING TO SELECT all note from pubId=${pubId} in sqlite notes table, result=`);
        // debug(JSON.stringify(result, null, 4)); // debug

        const notes_raw = result.map((rec) => rec["note_json"]);
        const notes = notes_raw.map((value) => typeof value === "string" ? JSON.parse(value) : undefined).filter((v) => !!v);

        // debug(JSON.stringify(notes, null, 4));

        return notes;


    } catch (e) {
        debug("SQLITE SELECT note ERROR !!!");
        debug(e);
    }
    return [];
};

export const sqliteTableSelectLastModifiedDateWherePubId = (pubId: string): number => {

    const database = getSqliteDatabaseSync();

        try {
        const stm = database.prepare("SELECT (updated_at) FROM notes where pub_id=? ORDER BY updated_at DESC LIMIT 1");
        debug("SQLITE SELECT STATEMENT:", stm.sourceSQL);
        const result = stm.all(pubId);
        debug(`TRYING TO SELECT last updated_at(modified) from pubId=${pubId} in sqlite notes table, result=`);
        // debug(JSON.stringify(result, null, 4)); // debug

        const updated_at = (result[0]?.updated_at || 0) as number * 1000 + 999; // json epoch is in ms sqlite is in second, so let's add artificially less than 1sec to trigger sqlite as winner between both
        return updated_at;


    } catch (e) {
        debug("SQLITE SELECT note ERROR !!!");
        debug(e);
    }
    return 0;
};

export const sqliteTableNoteDelete = (noteId: string): boolean => {

    const database = getSqliteDatabaseSync();

    try {
        const stm = database.prepare("DELETE FROM notes WHERE note_id=?");
        debug("SQLITE DELETE STATEMENT:", stm.sourceSQL);
        const result = stm.run(noteId);
        debug(`TRYING TO DELETE ${noteId} in sqlite notes table, result=`, result);

    } catch (e) {
        debug(`SQLITE DELETE note (${noteId}) ERROR !!!`);
        debug(e);
        return false;
    }

    return true;
};

export const sqliteTableNoteDeleteWherePubId = (pubId: string): boolean => {

    const database = getSqliteDatabaseSync();

    try {
        const stm = database.prepare("DELETE FROM notes WHERE pub_id=?");
        debug("SQLITE DELETE STATEMENT:", stm.sourceSQL);
        const result = stm.run(pubId);
        debug(`TRYING TO DELETE all notes attached to ${pubId} publicationId in sqlite notes table, result=`, result);

    } catch (e) {
        debug(`SQLITE DELETE note (${pubId}) ERROR !!!`);
        debug(e);
        return false;
    }

    return true;
};
