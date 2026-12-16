import { afterEach, expect, it, jest } from "@jest/globals";
import { applyMiddleware, combineReducers, createStore, type Middleware } from "redux";
import createSagaMiddleware, { type Task } from "redux-saga";
import { DialogTypeName, type DialogType } from "readium-desktop/common/models/dialog";
import { profileAssetUrl, profileBaseUrl } from "readium-desktop/common/readium/customization/profileUrl";
import { apiActions, customizationActions, dialogActions } from "readium-desktop/common/redux/actions";
import { customizationPackageActivatingReducer } from "readium-desktop/common/redux/reducers/customization/activate";
import { customizationPackageProvisioningReducer } from "readium-desktop/common/redux/reducers/customization/provision";
import { dialogReducer } from "readium-desktop/common/redux/reducers/dialog";
import type { ICustomizationProfileProvisioned } from "readium-desktop/common/redux/states/customization";
import type { IOpdsPublicationView } from "readium-desktop/common/views/opds";
import { saga as startDialog } from "readium-desktop/renderer/common/redux/sagas/dialog/publicationInfoOpds";
import { libraryApiReducer } from "readium-desktop/renderer/library/redux/reducers/api";

jest.mock("typed-redux-saga/macro", () => jest.requireActual("typed-redux-saga"));

function profile(version: number, entry = false): ICustomizationProfileProvisioned {
    const id = "urn:profile";
    const revision = String(version).repeat(64);
    const baseUrl = profileBaseUrl(id, revision);
    const book: IOpdsPublicationView = {
        baseUrl, profileSource: { id, revision }, workIdentifier: "urn:book", documentTitle: "Edition " + version,
        authorsLangString: [], numberOfPages: 12, catalogLinkView: [],
        openAccessLinks: [{ url: profileAssetUrl(baseUrl, "book.epub"), type: "application/epub+zip" }],
        entryLinks: entry ? [{ url: "https://example.org/details" }] : [],
    };
    return {
        id, version, revision, fileName: "profile.thorium", opdsPublicationView: [book], title: "Books",
        description: "", selfLinkUrl: "", presentation: { images: [], theme: undefined },
    };
}

let watcher: Task;
async function setup(first: ICustomizationProfileProvisioned) {
    const requests: apiActions.request.TAction[] = [];
    const observe: Middleware = () => (next) => (action) => {
        if ((action as apiActions.request.TAction).type === apiActions.request.ID) requests.push(action as apiActions.request.TAction);
        return next(action);
    };
    const middleware = createSagaMiddleware();
    const store = createStore(combineReducers({
        api: libraryApiReducer,
        dialog: dialogReducer,
        customization: combineReducers({
            activate: customizationPackageActivatingReducer,
            provision: customizationPackageProvisioningReducer,
        }),
    }), applyMiddleware(observe, middleware));
    watcher = await middleware.run(function* () {
        return yield startDialog();
    }).toPromise<Task>();
    const provision = (...profiles: ICustomizationProfileProvisioned[]) =>
        store.dispatch(customizationActions.provisioning.build(profiles, []));
    const open = (publication: IOpdsPublicationView) =>
        store.dispatch(dialogActions.openRequest.build(DialogTypeName.PublicationInfoOpds, { publication }));
    const displayed = () => (store.getState().dialog.data as DialogType[DialogTypeName.PublicationInfoOpds])?.publication;
    provision(first);
    store.dispatch(customizationActions.activating.build(first.id));
    open(first.opdsPublicationView[0]);
    return { ...store, requests, provision, open, displayed };
}

afterEach(() => watcher?.cancel());

it("refreshes the open acquisition link across successive revisions and closes when its card is gone", async () => {
    const first = profile(1);
    const { provision, displayed, getState, open } = await setup(first);
    const before = getState().dialog;
    provision(structuredClone(first), { ...profile(2), id: "inactive" });
    expect(getState().dialog).toBe(before);
    for (const version of [2, 3]) {
        const updated = profile(version);
        provision(updated);
        expect(displayed()).toBe(updated.opdsPublicationView[0]);
        expect(displayed().openAccessLinks[0].url).not.toBe(first.opdsPublicationView[0].openAccessLinks[0].url);
    }
    provision({ ...profile(4), opdsPublicationView: [] });
    expect(getState().dialog.open).toBe(false);
    open(first.opdsPublicationView[0]);
    expect(getState().dialog.open).toBe(false);
});

it("closes instead of retargeting a book dialog after a reorder or ambiguous work identifier", async () => {
    const first = profile(1);
    const { provision, getState, open } = await setup(first);
    const second = profile(2);
    second.opdsPublicationView.unshift({ ...second.opdsPublicationView[0], workIdentifier: "another" });
    provision(second);
    expect(getState().dialog.open).toBe(false);
    open(second.opdsPublicationView[1]);
    expect(getState().dialog.open).toBe(true);
    const third = profile(3);
    third.opdsPublicationView.push({ ...third.opdsPublicationView[0] });
    provision(third);
    expect(getState().dialog.open).toBe(false);
});

it("isolates pending entry responses across profile changes, rapid reopens and unrelated OPDS dialogs", async () => {
    const first = profile(1, true);
    const { provision, displayed, getState, open, requests, dispatch } = await setup(first);
    const second = profile(2, true);
    provision(second);
    expect(requests).toHaveLength(1);
    expect(displayed()).toBe(second.opdsPublicationView[0]);
    dispatch(dialogActions.closeRequest.build());
    open(second.opdsPublicationView[0]);
    expect(requests).toHaveLength(2);
    const respond = (index: number, documentTitle: string) => dispatch(apiActions.result.build(requests[index].meta.api, {
        data: { opds: { publications: [{ documentTitle, authorsLangString: [] }] } },
    }));
    respond(0, "Late");
    expect(displayed().documentTitle).toBe("Edition 2");
    respond(1, "Fresh");
    expect(displayed().documentTitle).toBe("Fresh");
    expect(getState().api[requests[0].meta.api.requestId]).toBeUndefined();
    dispatch(customizationActions.activating.build(""));
    expect(getState().dialog.open).toBe(false);
    const external: IOpdsPublicationView = {
        ...second.opdsPublicationView[0], baseUrl: "https://example.org/", profileSource: undefined,
        openAccessLinks: [{ url: "https://example.org/other.epub", type: "application/epub+zip" }],
    };
    open(external);
    provision();
    expect(displayed()).toBe(external);
    respond(2, "Catalog");
    expect(displayed().documentTitle).toBe("Catalog");
});
