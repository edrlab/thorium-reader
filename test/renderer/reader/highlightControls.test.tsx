import { expect, jest, test } from "@jest/globals";
import { JSDOM } from "jsdom";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { TTSStateEnum } from "@r2-navigator-js/electron/renderer/readaloud";
import { NOTE_DEFAULT_COLOR_OBJ } from "readium-desktop/common/redux/states/renderer/note";
import { AnnotationEdit } from "readium-desktop/renderer/reader/components/AnnotationEdit";
import { ReadingAudio } from "readium-desktop/renderer/reader/components/ReadingAudio";

jest.mock("@github/paste-markdown", () => ({}));
jest.mock("@r2-navigator-js/electron/renderer/readaloud", () => ({ TTSStateEnum: { STOPPED: "STOPPED" } }));
jest.mock("readium-desktop/common/redux/actions", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/annotations.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/buttons.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/global.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/reader-app.scss", () => ({}));
jest.mock("readium-desktop/renderer/common/components/ComboBox", () => ({ ComboBox: (): null => null }));
jest.mock("readium-desktop/renderer/common/components/SVG", () => ({ __esModule: true, default: (): null => null }));
jest.mock("readium-desktop/renderer/common/hooks/useDispatch", () => ({ useDispatch: () => jest.fn() }));
jest.mock("readium-desktop/renderer/common/hooks/useSelector", () => ({ useSelector: (): unknown[] => [] }));
jest.mock("readium-desktop/renderer/common/hooks/useTranslator", () => ({ useTranslator: () => [(key: string) => key] }));
jest.mock("readium-desktop/renderer/common/hooks/useReaderConfig", () => ({
    useReaderConfigAll: () => ({ mediaOverlaysUseTTSHighlights: true }),
    useSaveReaderConfigDebounced: () => jest.fn(),
}));

test.each([false, true])("highlight groups use their own visible labels and the preview can be disclosed (media overlays %s)", (useMO) => {
    const markup = renderToStaticMarkup(<>
        <ReadingAudio useMO={useMO} ttsState={TTSStateEnum.STOPPED} ttsPause={jest.fn()} ttsResume={jest.fn()} />
        <AnnotationEdit uuid="note" dockedMode save={jest.fn()} cancel={jest.fn()}
            comment="" tags={[]} color={NOTE_DEFAULT_COLOR_OBJ} drawType="solid_background" />
    </>);
    const dom = new JSDOM(markup);
    try {
        const doc = dom.window.document;
        const groups = Array.from(doc.querySelectorAll('[role="radiogroup"]'));
        expect(groups.map((group) => doc.getElementById(group.getAttribute("aria-labelledby"))?.textContent)).toEqual([
            "tts.highlight.mainColor", "tts.highlight.wordColor", "reader.annotations.Color", "reader.annotations.highlight",
        ]);
        for (const group of groups) {
            expect(group.querySelector('[role="radiogroup"]')).toBeNull();
            expect(group.querySelectorAll('input[type="radio"]:checked')).toHaveLength(1);
        }
        expect(groups[1].querySelector("input").disabled).toBe(useMO);
        const summary = doc.querySelector<HTMLElement>("details > summary");
        expect(summary.closest('[aria-hidden="true"]')).toBeNull();
        summary.click();
        expect(summary.closest("details").open).toBe(true);
    } finally {
        dom.window.close();
    }
});
