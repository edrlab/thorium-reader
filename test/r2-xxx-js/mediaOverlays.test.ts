import { expect, jest, test } from "@jest/globals";
import { setImmediate } from "node:timers/promises";

import {
    MediaOverlaysStateEnum, R2_EVENT_MEDIA_OVERLAY_CLICK, R2_EVENT_MEDIA_OVERLAY_HIGHLIGHT,
} from "@r2-navigator-js/electron/common/events";
import type { IReadiumElectronWebview } from "@r2-navigator-js/electron/renderer/webview/state";

jest.mock("@r2-navigator-js/electron/renderer/location", () => ({ getCurrentReadingLocation: (): undefined => undefined }));

test("paused overlays ignore reflow, but accept a click or a new location after navigation", async () => {
    // Text-only SMIL pairs use the same playback state without needing a media element.
    const spine = ["one.xhtml", "two.xhtml"].map((Href) => ({
        Href,
        Properties: { MediaOverlay: Href + ".smil" },
        MediaOverlays: { initialized: true, Text: Href + "#passage" },
    }));
    const send = jest.fn<(channel: string, ...args: unknown[]) => Promise<void>>().mockResolvedValue(undefined);
    const webview = {
        READIUM2: { link: spine[0], DOMisReady: true },
        addEventListener: jest.fn(),
        send,
    };
    const READIUM2 = {
        publication: { Spine: spine },
        getFirstWebView: () => webview,
        getActiveWebViews: () => [webview],
    };
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    Object.defineProperty(globalThis, "window", { configurable: true, value: { READIUM2 } });
    try {
        const overlays = await import("@r2-navigator-js/electron/renderer/media-overlays");
        const onState = jest.fn();
        overlays.mediaOverlaysListen(onState);
        const notify = async (userInteract: boolean) => {
            const handled = overlays.mediaOverlaysHandleIpcMessage(R2_EVENT_MEDIA_OVERLAY_CLICK,
                [{ userInteract, textFragmentIDChain: ["passage"] }], webview as unknown as IReadiumElectronWebview);
            expect(handled).toBe(true);
            await setImmediate();
        };

        overlays.mediaOverlaysPlay(1);
        await setImmediate();
        expect(onState).toHaveBeenLastCalledWith(MediaOverlaysStateEnum.PLAYING);
        overlays.mediaOverlaysPause();
        expect(onState).toHaveBeenLastCalledWith(MediaOverlaysStateEnum.PAUSED);
        send.mockClear();
        await notify(false);
        expect(send).not.toHaveBeenCalled();
        expect(onState).toHaveBeenLastCalledWith(MediaOverlaysStateEnum.PAUSED);

        await notify(true);
        expect(onState).toHaveBeenLastCalledWith(MediaOverlaysStateEnum.PLAYING);

        overlays.mediaOverlaysInterrupt();
        webview.READIUM2.link = spine[1];
        await notify(false);
        expect(send).toHaveBeenCalledWith(R2_EVENT_MEDIA_OVERLAY_HIGHLIGHT,
            expect.objectContaining({ speech: "two.xhtml#passage" }), expect.any(Number));
        expect(onState).toHaveBeenLastCalledWith(MediaOverlaysStateEnum.PLAYING);
    } finally {
        if (originalWindow) {
            Object.defineProperty(globalThis, "window", originalWindow);
        } else {
            Reflect.deleteProperty(globalThis, "window");
        }
    }
});
