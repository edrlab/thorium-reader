jest.mock("readium-desktop/main/redux/sagas/api/opds/feed", () => ({ findAllFeeds: jest.fn() }));
import { describe, expect, it, jest, beforeEach } from "@jest/globals";
import { readFileSync } from "node:fs";
import { applyMiddleware, combineReducers, createStore, type Middleware } from "redux";
import createSagaMiddleware, { runSaga } from "redux-saga";
import { call as callTyped } from "typed-redux-saga/macro";
jest.mock("typed-redux-saga/macro", () => jest.requireActual("typed-redux-saga"));

jest.mock("readium-desktop/main/network/http", () => ({ httpGet: jest.fn() }));
jest.mock("readium-desktop/main/tools/error", () => ({ error: jest.fn() }));
jest.mock("readium-desktop/main/di", () => ({ diMainGet: jest.fn() }));
jest.mock("readium-desktop/common/utils/isURL", () => ({ __esModule: true, default: (url: string) => /^https?:\/\//.test(url) }));

import { httpGet } from "readium-desktop/main/network/http";
import { diMainGet } from "readium-desktop/main/di";
import { findAllFeeds } from "readium-desktop/main/redux/sagas/api/opds/feed";
import { customizationActions, historyActions } from "readium-desktop/common/redux/actions";
import { customizationPackageActivatingReducer } from "readium-desktop/common/redux/reducers/customization/activate";
import { customizationPackageProvisioningReducer } from "readium-desktop/common/redux/reducers/customization/provision";
import type { ICustomizationProfileProvisioned } from "readium-desktop/common/redux/states/customization";
import { triggerCatalogOpdsAuthentication, watchProfileCatalogAuthentication } from "readium-desktop/main/redux/sagas/opdsAuthentication";

const transform = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const get = jest.mocked(httpGet);
const response = (contentType: string) => ({ contentType }) as Awaited<ReturnType<typeof httpGet>>;
const home = "https://banq.pretnumerique.ca/v1/home.opds2";
const shelf = "https://banq.pretnumerique.ca/v1/my_profile/activity.opds2";

describe("feed card login", () => {
    beforeEach(() => {
        jest.resetAllMocks();
        jest.mocked(diMainGet).mockReturnValue({ opdsRequestTransformer: transform } as never);
    });

    it("passes authentication responses to the standard handler and finishes without waiting for login", async () => {
        const auth = response("application/opds-authentication+json");
        get.mockResolvedValue(auth);
        transform.mockResolvedValue({ title: "Unauthorized" });
        await runSaga({ dispatch: () => undefined }, triggerCatalogOpdsAuthentication, customizationActions.triggerOpdsAuth.build(home, shelf)).toPromise();
        expect(get).toHaveBeenCalledWith(shelf, expect.anything());
        expect(transform).toHaveBeenCalledWith(auth, get.mock.calls[0][1].signal);
    });

    it("follows the bookshelf when the badge endpoint returns a public feed", async () => {
        get.mockResolvedValueOnce(response("application/opds+json"));
        get.mockResolvedValueOnce(response("application/opds-authentication+json"));
        transform.mockResolvedValueOnce({ links: { bookshelf: [{ url: shelf }] } });
        transform.mockResolvedValueOnce({ title: "Unauthorized" });
        await runSaga({ dispatch: () => undefined }, triggerCatalogOpdsAuthentication, customizationActions.triggerOpdsAuth.build(home, home)).toPromise();
        expect(get).toHaveBeenNthCalledWith(2, shelf, expect.anything());
        expect(transform).toHaveBeenCalledTimes(2);
    });

    it("surfaces network errors instead of leaving the login watcher blocked", async () => {
        const dispatched: unknown[] = [];
        get.mockRejectedValue(new Error("offline"));
        await runSaga({ dispatch: (action) => dispatched.push(action) }, triggerCatalogOpdsAuthentication,
            customizationActions.triggerOpdsAuth.build(home, shelf)).toPromise();
        expect(dispatched).toHaveLength(1);
    });

    it.each(["authenticationDocument", "authenticate"])("prefers an explicit %s link over shelf", async (relation) => {
        const auth = "https://example.com/auth";
        get.mockResolvedValue(response("application/opds+json"));
        transform.mockResolvedValueOnce({ links: { [relation]: [{ url: auth }], bookshelf: [{ url: shelf }] } });
        transform.mockResolvedValueOnce({ title: "Unauthorized" });
        await runSaga({ dispatch: () => undefined }, triggerCatalogOpdsAuthentication,
            customizationActions.triggerOpdsAuth.build(home, home)).toPromise();
        expect(get).toHaveBeenNthCalledWith(2, auth, expect.objectContaining({ signal: get.mock.calls[0][1].signal }));
    });
});

describe("profile login lifetime", () => {
    const feed = { identifier: "catalog", title: "Catalog", url: home, authentified: false, color: "gray" as const };
    const type = "application/opds-authentication+json";
    const manifest: ICustomizationProfileProvisioned["presentation"] = JSON.parse(
        readFileSync("test/customization/profile/troublion/manifest.json", "utf8"),
    );
    const profile = (id: string, href = shelf): ICustomizationProfileProvisioned => ({
        id, fileName: id + ".thorium", title: id, description: "", version: 1, revision: id, selfLinkUrl: "",
        opdsPublicationView: [], presentation: {
            ...manifest, links: [{ rel: "catalog", href: home, properties: { authenticate: { type, href } } }],
        },
    });
    const a = profile("a");
    const b = profile("b");
    const { provisioning, activating, triggerOpdsAuth } = customizationActions;

    function startLoginWatcher() {
        const middleware = createSagaMiddleware();
        const output = jest.fn();
        const observe: Middleware = () => (next) => (action) => {
            output(action);
            return next(action);
        };
        const store = createStore(combineReducers({ customization: combineReducers({
            activate: customizationPackageActivatingReducer,
            provision: customizationPackageProvisioningReducer,
        }) }), applyMiddleware(observe, middleware));
        store.dispatch(provisioning.build([a, b], []));
        store.dispatch(activating.build(a.id));
        const task = middleware.run(watchProfileCatalogAuthentication);
        return { dispatch: store.dispatch, output, task };
    }

    beforeEach(() => {
        jest.resetAllMocks();
        jest.mocked(diMainGet).mockReturnValue({ opdsRequestTransformer: transform } as never);
        get.mockResolvedValue(response(type));
        transform.mockResolvedValue({ auth: { credentialsUrl: shelf } });
        jest.mocked(findAllFeeds).mockImplementation(function* () { return [feed]; });
    });

    it("starts the new profile's login even for a shared endpoint and ignores a late failure or delayed IPC from the old profile", async () => {
        const { dispatch, output, task } = startLoginWatcher();
        let fail: (error: Error) => void;
        get.mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject; }));
        try {
            dispatch(triggerOpdsAuth.forProfile(a));
            const first = get.mock.calls[0][1].signal;
            dispatch(activating.build(b.id));
            expect(first.aborted).toBe(true);
            dispatch(triggerOpdsAuth.forProfile(b));
            expect(get).toHaveBeenCalledTimes(2);
            output.mockClear();
            fail(new Error("offline"));
            await new Promise(setImmediate);
            expect(output.mock.calls).toEqual([[historyActions.pushFeed.build({ ...feed, url: shelf })]]);
            dispatch(triggerOpdsAuth.forProfile(a));
            expect(get).toHaveBeenCalledTimes(2);
        } finally {
            task.cancel();
        }
    });

    it.each(["default", "changed endpoint", "removed", "theme only"])("checks a pending login before redirecting after %s", async (change) => {
        const { dispatch, output, task } = startLoginWatcher();
        let finish: () => void;
        const waiting = new Promise<void>((resolve) => { finish = resolve; });
        jest.mocked(findAllFeeds).mockImplementation(function* () {
            yield* callTyped(() => waiting);
            return [feed];
        });
        try {
            dispatch(triggerOpdsAuth.forProfile(a));
            await new Promise(setImmediate);
            expect(findAllFeeds).toHaveBeenCalledTimes(1);
            if (change === "default") dispatch(activating.build(""));
            if (change === "changed endpoint") dispatch(provisioning.build([profile(a.id, shelf + "?new")], []));
            if (change === "removed") dispatch(provisioning.build([b], []));
            if (change === "theme only") dispatch(provisioning.build([{ ...a, revision: "updated" }], []));
            output.mockClear();
            finish();
            await new Promise(setImmediate);
            expect(get).toHaveBeenCalledTimes(1);
            expect(get.mock.calls[0][1].signal.aborted).toBe(change !== "theme only");
            expect(output.mock.calls).toEqual(change === "theme only" ? [[historyActions.pushFeed.build({ ...feed, url: shelf })]] : []);
        } finally {
            task.cancel();
        }
    });
});


it("opens the OPDS result view for Basic login from a feed card", async () => {
    jest.mocked(diMainGet).mockReturnValue({ opdsRequestTransformer: transform } as never);
    const feed = { identifier: "catalog", title: "Catalog", url: home, authentified: false, color: "gray" as const };
    jest.mocked(findAllFeeds).mockImplementation(function* () { return [feed]; });
    get.mockResolvedValue(response("application/opds-authentication+json"));
    transform.mockResolvedValue({ title: "Login", auth: { credentialsUrl: shelf } });
    const dispatch = jest.fn();
    await runSaga({ dispatch }, triggerCatalogOpdsAuthentication,
        customizationActions.triggerOpdsAuth.build(home, shelf)).toPromise();
    expect(dispatch).toHaveBeenCalledWith(historyActions.pushFeed.build({ ...feed, url: shelf }));
});
