import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { JSDOM } from "jsdom";
import { applyMiddleware, combineReducers, legacy_createStore as createStore } from "redux";
import createSagaMiddleware, { type Task } from "redux-saga";
import { DialogTypeName } from "readium-desktop/common/models/dialog";
import { DockTypeName } from "readium-desktop/common/models/dock";
import { dialogReducer } from "readium-desktop/common/redux/reducers/dialog";
import { dockReducer } from "readium-desktop/common/redux/reducers/dock";
import {
    readerLocalActionToggleMenu as menu, readerLocalActionToggleSettings as settings,
} from "readium-desktop/renderer/reader/redux/actions";
import { readerConfigReducer } from "readium-desktop/renderer/reader/redux/reducers/readerConfig";
import { saga } from "readium-desktop/renderer/reader/redux/sagas/settingsOrMenu";

jest.mock("typed-redux-saga/macro", () => jest.requireActual("typed-redux-saga"));
jest.mock("readium-desktop/renderer/reader/createStore", () => ({}));

let dom: JSDOM;
let watchers: Task[] = [];

beforeEach(() => {
    dom = new JSDOM('<button id="toolbar">Navigation</button><main></main>');
    const { window } = dom;
    Object.assign(globalThis, { window, document: window.document, MutationObserver: window.MutationObserver });
    jest.useFakeTimers();
});

afterEach(() => {
    watchers.forEach(task => task.cancel());
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
    dom.window.close();
    for (const key of ["window", "document", "MutationObserver"]) Reflect.deleteProperty(globalThis, key);
});

async function openReader() {
    const middleware = createSagaMiddleware();
    const store = createStore(combineReducers({
        dialog: dialogReducer, dock: dockReducer,
        reader: combineReducers({ config: readerConfigReducer }),
    }), applyMiddleware(middleware));
    watchers = await middleware.run(saga).toPromise<Task[]>();
    return store;
}

test("a second annotation supersedes pending focus and only its mounted editor receives focus", async () => {
    const { dispatch, getState } = await openReader();
    const toolbar = document.getElementById("toolbar");
    toolbar.focus();
    dispatch(menu.build({ open: true, section: "tab-annotation", id: "first", edit: true, focus: true }));
    const main = document.querySelector("main");
    main.innerHTML = '<button id="first">First note</button>';
    await Promise.resolve();
    expect(document.activeElement).toBe(toolbar);

    jest.advanceTimersByTime(2900);
    dispatch(menu.build({ open: true, id: "second", edit: true, focus: true }));
    expect(getState().dialog).toEqual({ type: DialogTypeName.ReaderMenu, open: true, data: { id: "second", edit: true } });
    expect(getState().reader.config.readerMenuSection).toBe("tab-annotation");
    main.insertAdjacentHTML("beforeend", '<textarea id="first_edit"></textarea>');
    await Promise.resolve();
    expect(document.activeElement).toBe(toolbar);

    // The first request's deadline must not disconnect the second observer.
    jest.advanceTimersByTime(200);
    main.insertAdjacentHTML("beforeend", '<section><textarea id="second_edit"></textarea></section>');
    await Promise.resolve();
    expect(document.activeElement).toBe(document.getElementById("second_edit"));
    toolbar.focus();
    main.append(document.createElement("button"));
    await Promise.resolve();
    expect(document.activeElement).toBe(toolbar);
});

test("closing the dock stops delayed focus and reopening targets the current accessible panel", async () => {
    const { dispatch, getState } = await openReader();
    const toolbar = document.getElementById("toolbar");
    toolbar.focus();
    dispatch(settings.build({ readerDockingMode: "right", section: "tab-spacing", id: "spacing", focus: true }));
    expect(getState().dock).toMatchObject({ open: true, type: DockTypeName.ReaderSettings });
    dispatch(settings.build({}));
    expect(getState().dock.open).toBe(false);
    document.body.insertAdjacentHTML("beforeend", '<button id="spacing">Old panel</button>');
    await Promise.resolve();
    expect(document.activeElement).toBe(toolbar);

    document.body.insertAdjacentHTML("beforeend", '<section role="tabpanel" data-focus-id="spacing"></section>');
    dispatch(settings.build({ open: true, id: "spacing", focus: true }));
    const panel = document.querySelector("[role=tabpanel]");
    expect(document.activeElement).toBe(panel);
    expect(panel.getAttribute("tabindex")).toBe("-1");
    expect(getState().reader.config).toMatchObject({ readerSettingsSection: "tab-spacing", readerDockingMode: "right" });
    dispatch(settings.build({ open: true, section: "tab-display", id: "display" }));
    expect(getState().dock).toEqual({ type: DockTypeName.ReaderSettings, open: true, data: { id: "display", edit: false } });
    expect(getState().reader.config.readerSettingsSection).toBe("tab-display");
});

test("a late mount after the focus timeout cannot move focus until a new explicit request", async () => {
    const { dispatch, getState } = await openReader();
    const toolbar = document.getElementById("toolbar");
    toolbar.focus();
    dispatch(menu.build({ id: "missing", focus: true }));
    jest.advanceTimersByTime(3000);
    document.body.insertAdjacentHTML("beforeend", '<button id="missing">Bookmark</button>');
    await Promise.resolve();
    expect(document.activeElement).toBe(toolbar);
    expect(getState().dialog.open).toBe(true);
    dispatch(menu.build({ open: true, id: "missing", focus: true }));
    expect(document.activeElement).toBe(document.getElementById("missing"));
    dispatch(menu.build({}));
    expect(getState().dialog.open).toBe(false);
});
