import { expect, jest, test } from "@jest/globals";
import { labelExportDialog } from "readium-desktop/main/streamer/exportDownload";

test("the native picker names only Thorium exports and keeps existing dialog options", () => {
    const options = { defaultPath: "Notes", filters: [{ name: "HTML", extensions: ["html"] }] };
    const item = {
        getURL: () => "blob:filex://0.0.0.0/123",
        getFilename: () => "Édition ٢.html",
        getSaveDialogOptions: () => options,
        setSaveDialogOptions: jest.fn(),
    };
    for (const url of ["https://example.org/123", "blob:https://example.org/123", "blob:filex://0.0.0.0.example/123"]) {
        labelExportDialog({ ...item, getURL: () => url }, "Enregistrer sous");
    }
    labelExportDialog({ ...item, getSaveDialogOptions: () => ({ ...options, title: "Special export" }) }, "Save as");
    expect(item.setSaveDialogOptions).not.toHaveBeenCalled();

    labelExportDialog(item, "Enregistrer sous");
    expect(item.setSaveDialogOptions).toHaveBeenCalledWith({ ...options, title: "Enregistrer sous — Édition ٢.html" });
    labelExportDialog({ ...item, getFilename: () => "" }, "Save as");
    expect(item.setSaveDialogOptions).toHaveBeenLastCalledWith({ ...options, title: "Save as" });
});
