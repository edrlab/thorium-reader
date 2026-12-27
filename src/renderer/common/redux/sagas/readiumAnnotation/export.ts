// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END=

import debug_ from "debug";
import { select as selectTyped, call as callTyped, spawn as spawnTyped, take as takeTyped } from "typed-redux-saga/macro";
import { SagaGenerator } from "typed-redux-saga";
import type { ExportDownloadResult } from "readium-desktop/common/ipc/exportDownload";
import {
    buildPublicationUserAnalyticsParams,
    publicationAnalyticsEvents,
} from "readium-desktop/common/analytics/publication";
import { convertAnnotationStateArrayToReadiumAnnotationSet } from "readium-desktop/common/readium/annotation/converter";
import { IReadiumAnnotation, IReadiumAnnotationSet, LEGACY_ANNOTATION_CONTEXT } from "readium-desktop/common/readium/annotation/annotationModel.type";

// https://github.com/janl/mustache.js/issues/797
// export 'render' (imported as 'Mustache') was not found in 'mustache' (possible exports: default)
// import * as Mustache from "mustache";
import Mustache from "mustache";
// esModuleInterop?

import { annotationHtmlBody, noteExportHtmlMustacheTemplate } from "readium-desktop/common/readium/annotation/htmlTemplate";
import DOMPurify from "dompurify";
import { INoteState } from "readium-desktop/common/redux/states/renderer/note";
import { PublicationView } from "readium-desktop/common/views/publication";
import { ICommonRootState } from "readium-desktop/common/redux/states/commonRootState";
import { marked } from "readium-desktop/renderer/common/marked/marked";
import { JsonStringifySortedKeys } from "readium-desktop/common/utils/json";

import { sanitizeForFilename } from "readium-desktop/common/safe-filename";
import { EXT_ANNOTATIONS, EXT_ANNOTATIONS_LEGACY } from "readium-desktop/common/extension";
import { mimeTypes } from "readium-desktop/utils/mimeTypes";
import { logEvent } from "readium-desktop/renderer/common/analytics";
import { createDetachedAnnotationPackage } from "./detachedPackage";
import { exportDownloadEvents } from "./download";

// Logger
const debug = debug_("readium-desktop:renderer:common:redux:sagas:readiumAnnotation:export");


const __htmlMustacheViewConverterFn: (readiumAnnotation: IReadiumAnnotationSet) => Promise<object> = async (readiumAnnotation) => {

    const view = {
        ...readiumAnnotation,
    };
    const tmpItems = [];
    for (const item of (view.items || [])) {
        const htmlItem = { ...item, body: annotationHtmlBody(item) };

        try {
            tmpItems.push({ ...htmlItem, body: { ...htmlItem.body, htmlValue: DOMPurify.sanitize(await marked.parse((item.body?.value || "").replace(/^[\u200B\u200C\u200D\u200E\u200F\uFEFF]/, ""), { gfm: true })) } });
        } catch (_) {
            tmpItems.push(htmlItem);
        }
    }
    view.items = tmpItems as IReadiumAnnotation[];

    return view;
};
const convertReadiumAnnotationSetToHtml = async (
    readiumAnnotation: IReadiumAnnotationSet,
    viewConverterFn: (_: IReadiumAnnotationSet) => Promise<object> = __htmlMustacheViewConverterFn,
    htmlMustacheTemplate: string = noteExportHtmlMustacheTemplate,
): Promise<string> => {
    const output = Mustache.render(htmlMustacheTemplate, await viewConverterFn(readiumAnnotation));
    return output + `

<!--
JSON (base64):
${Buffer.from(JsonStringifySortedKeys(readiumAnnotation, 2)).toString("base64")}
-->
`;
};
function* downloadAnnotationFile(data: string | ArrayBuffer, filenameWithExtension: string, extension: typeof EXT_ANNOTATIONS | typeof EXT_ANNOTATIONS_LEGACY | ".html"): SagaGenerator<ExportDownloadResult> {

    const blob = new Blob([data], { type: extension === EXT_ANNOTATIONS ? mimeTypes.annotations : extension === EXT_ANNOTATIONS_LEGACY ? mimeTypes.annotation : "text/html" });
    const jsonObjectUrl = URL.createObjectURL(blob);
    const events = exportDownloadEvents(jsonObjectUrl);
    try {
        const anchorEl = document.createElement("a");
        anchorEl.href = jsonObjectUrl;
        anchorEl.download = filenameWithExtension;
        anchorEl.click();
        return yield* takeTyped(events);
    } finally {
        events.close();
        URL.revokeObjectURL(jsonObjectUrl);
    }
}
export function* exportAnnotationSet(notes: INoteState[], publicationView: PublicationView, annoSetTitle?: string, fileType: "html" | "annotation" = "annotation"): SagaGenerator<ExportDownloadResult> {

    debug("exportAnnotationSet just started !");
    debug("AnnotationArray: ", notes);
    debug("PubView ok?", typeof publicationView);
    debug("annotation set title:", annoSetTitle);
    debug("fileType:", fileType);

    const locale = yield* selectTyped((state: ICommonRootState) => state.i18n.locale);
    const exportPackage = __TH__EPUB_ANNOTATION_PACKAGE_EXPORT_ENABLED__ && publicationView.isEPUB && fileType === "annotation";
    const readiumAnnotationSet = yield* callTyped(() => convertAnnotationStateArrayToReadiumAnnotationSet(locale, notes, publicationView, annoSetTitle, exportPackage ? undefined : LEGACY_ANNOTATION_CONTEXT));

    debug("readiumAnnotationSet generated, prepare to download it");

    const {htmlContent, overrideHTMLTemplate} = (yield* selectTyped((state: ICommonRootState) => state.noteExport));
    const htmlMustacheTemplateContent = overrideHTMLTemplate ? htmlContent : noteExportHtmlMustacheTemplate || noteExportHtmlMustacheTemplate;

    const extension = fileType === "annotation" ? (exportPackage ? EXT_ANNOTATIONS : EXT_ANNOTATIONS_LEGACY) : ".html";
    const serializedAnnotationSet = JsonStringifySortedKeys(readiumAnnotationSet, 2);
    const fileData = extension === EXT_ANNOTATIONS ?
        yield* callTyped(() => createDetachedAnnotationPackage(serializedAnnotationSet)) :
        extension === EXT_ANNOTATIONS_LEGACY ? serializedAnnotationSet :
            yield* callTyped(() => convertReadiumAnnotationSetToHtml(readiumAnnotationSet, __htmlMustacheViewConverterFn, htmlMustacheTemplateContent));

    const filenameWithExtension = sanitizeForFilename(annoSetTitle + extension);

    const result = yield* downloadAnnotationFile(fileData, filenameWithExtension, extension);
    if (result !== "completed") return result;
    yield* spawnTyped(function*() {
        yield* callTyped(
            logEvent,
            publicationAnalyticsEvents.exportAnnotations,
            buildPublicationUserAnalyticsParams(publicationView),
        );
    });
    return result;
}
