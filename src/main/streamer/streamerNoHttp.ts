// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import { Readable } from "node:stream";
import { ReadableStream } from "node:stream/web";

import debug_ from "debug";
import * as crypto from "node:crypto";
// BeforeSendResponse, HeadersReceivedResponse, OnBeforeSendHeadersListenerDetails, OnHeadersReceivedListenerDetails
import { app, protocol, ProtocolRequest, ProtocolResponse, session } from "electron";
import * as mime from "mime-types";
import * as fs from "node:fs";
import * as path from "node:path";

import { TaJsonSerialize } from "@r2-lcp-js/serializable";
import { parseDOM, serializeDOM } from "@r2-navigator-js/electron/common/dom";
import { IEventPayload_R2_EVENT_READIUMCSS } from "@r2-navigator-js/electron/common/events";
import { readiumCssTransformHtml } from "@r2-navigator-js/electron/common/readium-css-inject";
import {
    convertCustomSchemeToHttpUrl, convertHttpUrlToCustomScheme, READIUM2_ELECTRON_HTTP_PROTOCOL,
} from "@r2-navigator-js/electron/common/sessions";
import { getWebViewSession } from "@r2-navigator-js/electron/main/sessions";
import {
    URL_PARAM_CLIPBOARD_INTERCEPT, URL_PARAM_CSS, URL_PARAM_DEBUG_VISUALS,
    URL_PARAM_EPUBREADINGSYSTEM, URL_PARAM_IS_IFRAME, URL_PARAM_SECOND_WEBVIEW,
    URL_PARAM_WEBVIEW_SLOT,
} from "@r2-navigator-js/electron/renderer/common/url-params";
import { zipHasEntry } from "@r2-shared-js/_utils/zipHasEntry";
import { Publication as R2Publication } from "@r2-shared-js/models/publication";
import { Link } from "@r2-shared-js/models/publication-link";
import {
    getAllMediaOverlays, getMediaOverlay, mediaOverlayURLParam, mediaOverlayURLPath,
} from "@r2-shared-js/parser/epub";
import { PublicationParsePromise } from "@r2-shared-js/parser/publication-parser";
import { Transformers } from "@r2-shared-js/transform/transformer";
import { TransformerHTML, TTransformFunction } from "@r2-shared-js/transform/transformer-html";
import { parseRangeHeader } from "@r2-utils-js/_utils/http/RangeUtils";
import { encodeURIComponent_RFC3986, isHTTP } from "@r2-utils-js/_utils/http/UrlUtils";
import { bufferToStream } from "@r2-utils-js/_utils/stream/BufferUtils";
import { IStreamAndLength, IZip } from "@r2-utils-js/_utils/zip/zip";

import {
    computeReadiumCssJsonMessageInStreamer, MATHJAX_FILE_PATH,
    READIUMCSS_FILE_PATH, setupMathJaxTransformer,
} from "./streamerCommon";
// import { URL_PROTOCOL_OPDS_MEDIA } from "readium-desktop/main/redux/sagas/getEventChannel";
import { zipLoadPromise } from "@r2-utils-js/_utils/zip/zipFactory";
import { INoteState } from "readium-desktop/common/redux/states/renderer/note";
import { SESSION_PARTITION_PDFJS, SESSION_PARTITION_PDFJSEXTRACT } from "readium-desktop/common/sessions";
import { URL_HOST_COMMON, URL_PATH_PREFIX_CUSTOMPROFILEZIP, URL_PATH_PREFIX_MATHJAX, URL_PATH_PREFIX_PDFJS, URL_PATH_PREFIX_PUB, URL_PATH_PREFIX_PUBNOTES, URL_PATH_PREFIX_READIUMCSS, URL_PROTOCOL_FILEX, URL_PROTOCOL_PDFJSEXTRACT, URL_PROTOCOL_THORIUMHTTPS } from "readium-desktop/common/streamerProtocol";
import { findMimeTypeWithExtension } from "readium-desktop/utils/mimeTypes";
import { isUUIDv4 } from "readium-desktop/utils/uuid";
import { customizationWellKnownFolder } from "../customization/provisioning";
import { diMainGet } from "../di";
import { getNotesFromMainWinState } from "../redux/sagas/note";
import { transformPublicationStream } from "./transformPublicationStream";

// import { clearSessions } from "@r2-navigator-js/electron/main/sessions";
import { clearSessions, initPermissions, initProtocols } from "readium-desktop/main/sessions";

// import { _USE_HTTP_STREAMER } from "readium-desktop/preprocessor-directives";

// const debug = (..._: any[]) => { };
const debug = debug_("readium-desktop:main#streamerNoHttp");
debug("_");

const USE_NEW_PROTOCOL_HANDLER = true;

// !!!!!!
/// BE CAREFUL DEBUG HAS BEED DISABLED IN package.json
// !!!!!!

const URL_PARAM_SESSION_INFO = "r2_SESSION_INFO";

// this ceiling value seems very arbitrary ... what would be a reasonable default value?
// ... based on what metric, any particular HTTP server or client implementation?
export const MAX_PREFETCH_LINKS = 10;

const scriptTextDrag = `
<script type="text/javascript">
// document.addEventListener("DOMContentLoaded", () => {
// });
window.addEventListener("load", () => {
setTimeout(() => {
    document.addEventListener("dragstart", (e) => {
        // console.log("dragstart capture currentTarget", typeof e.currentTarget, e.currentTarget);
        // console.log("dragstart capture target", typeof e.target, e.target, e.target.tagName?.toLowerCase());

        const sel = document.getSelection();
        if (sel && !sel.isCollapsed) {
            // console.log("dragstart capture document selection preventDefault");
            // e.preventDefault();
            e.dataTransfer.clearData();
            e.dataTransfer.setData("text/plain", " ");
        } else if (e.target.tagName) {
            const n = e.target.tagName.toLowerCase();
            if (n === "a") {
                // console.log("dragstart capture target preventDefault ", n);
                // e.preventDefault();
                e.dataTransfer.clearData();
                e.dataTransfer.setData("text/plain", "https://www.thoriumreader.com/");
            } else if (n === "img" || n === "video" || n === "svg") {
                // console.log("dragstart capture target preventDefault ", n);
                // e.preventDefault();
                e.dataTransfer.clearData();
                e.dataTransfer.setData("text/plain", " ");
            }
        }
    }, true);

    /*
    document.addEventListener("dragend", (e) => {
        console.log("dragend capture currentTarget", typeof e.currentTarget, e.currentTarget);
        console.log("dragend capture target", typeof e.target, e.target);
    }, true);

    document.addEventListener("dragstart", (e) => {
        console.log("dragstart not-capture currentTarget", typeof e.currentTarget, e.currentTarget);
        console.log("dragstart not-capture target", typeof e.target, e.target);
    }, false);

    document.addEventListener("dragend", (e) => {
        console.log("dragend not-capture currentTarget", typeof e.currentTarget, e.currentTarget);
        console.log("dragend not-capture target", typeof e.target, e.target);
    }, false);
     */
}, 100);
});
</script>
`;

if (true) { // !_USE_HTTP_STREAMER) {
    function isFixedLayout(publication: R2Publication, link: Link | undefined): boolean {
        if (link && link.Properties) {
            if (link.Properties.Layout === "fixed") {
                return true;
            }
            if (typeof link.Properties.Layout !== "undefined") {
                return false;
            }
        }
        if (publication &&
            publication.Metadata &&
            publication.Metadata.Rendition) {
            return publication.Metadata.Rendition.Layout === "fixed";
        }
        return false;
    }

    const transformerReadiumCss: TTransformFunction = async (
        publication: R2Publication,
        link: Link,
        url: string | undefined,
        str: string,
        sessionInfo: string | undefined,
    ): Promise<string> => {

        let isIframe = false;
        if (url) {
            const url_ = new URL(url);
            if (url_.searchParams.has(URL_PARAM_IS_IFRAME)) {
                isIframe = true;
            }
        }

        if (isIframe) {
            return str;
        }

        let readiumcssJson = await computeReadiumCssJsonMessageInStreamer(publication, link, sessionInfo);
        if (isFixedLayout(publication, link)) {
            const readiumcssJson_ = { setCSS: undefined, isFixedLayout: true } as IEventPayload_R2_EVENT_READIUMCSS;
            if (readiumcssJson.setCSS) {
                if (readiumcssJson.setCSS.mathJax) {
                    // TODO: apply MathJax to FXL?
                    // (reminder: setCSS must remain 'undefined'
                    // in order to completely remove ReadiumCSS from FXL docs)
                }
                if (readiumcssJson.setCSS.reduceMotion) {
                    // TODO: same as MathJax (see above)
                }
                // if (readiumcssJson.setCSS.audioPlaybackRate) {
                //     // TODO: same as MathJax (see above)
                // }
            }
            readiumcssJson = readiumcssJson_;
        }

        if (readiumcssJson) {
            if (!readiumcssJson.urlRoot) {
                // `/${URL_PATH_PREFIX_READIUMCSS}/`
                readiumcssJson.urlRoot = URL_PROTOCOL_THORIUMHTTPS + "://" + URL_HOST_COMMON;
                // readiumcssJson.urlRoot = convertHttpUrlToCustomScheme(readiumcssJson.urlRoot + "/xx/yy/zz").replace(/\/xx\/yy\/zz$/, "");
            }
            if (__TH__IS_DEV__) {
                debug("_____ readiumCssJson.urlRoot (setupReadiumCSS() transformer): ", readiumcssJson.urlRoot);
            }

            // import * as mime from "mime-types";
            let mediaType = "application/xhtml+xml"; // mime.lookup(link.Href);
            if (link && link.TypeLink) {
                mediaType = link.TypeLink;
            }

            return readiumCssTransformHtml(str, readiumcssJson, mediaType);
        } else {
            return str;
        }
    };
    Transformers.instance().add(new TransformerHTML(transformerReadiumCss));

    setupMathJaxTransformer(
        () => `${URL_PROTOCOL_THORIUMHTTPS}://${URL_HOST_COMMON}/${URL_PATH_PREFIX_MATHJAX}/tex-mml-chtml.js`,
    );
}

function getPreFetchResources(publication: R2Publication): Link[] {
    const links: Link[] = [];

    if (publication.Resources) {
        //https://www.w3.org/TR/epub-33/#sec-core-media-types
        // "application/x-font-sfnt" ?
        // https://github.com/w3c/epub-tests/pull/306
        // https://github.com/w3c/epubcheck/issues/1612
        // https://github.com/w3c/epub-specs/issues/667
        // https://github.com/w3c/epub-specs/pull/2726
        const mediaTypes = [
            "text/css",
            "text/javascript",
            "application/javascript",
            "application/vnd.ms-opentype",
            "font/otf",
            "application/x-font-ttf",
            "font/ttf",
            "application/font-sfnt",
            "font/woff",
            "application/font-woff",
            "font/woff2",
        ];
        for (const mediaType of mediaTypes) {
            for (const link of publication.Resources) {
                if (link.TypeLink === mediaType) {
                    links.push(link);
                }
            }
        }
    }

    return links;
}

const nodeStreamToWeb = (resultStream: Readable): ReadableStream => { // NodeJS.ReadStream

    // TODO: in some cases, NodeJS Readable.toWeb closes its controller twice!
    // https://github.com/nodejs/node/blob/e578c0b1e8d3dd817e692a0c5df1b97580bc7c7f/lib/internal/webstreams/adapters.js#L454
    // https://github.com/laurent22/joplin/blob/984bb0f3ef3943a3abd0e3de1110ce1723363ef7/packages/app-desktop/utils/customProtocols/handleCustomProtocols.ts#L32
    // https://github.com/nodejs/node/issues/54205
    return Readable.toWeb(resultStream);

	// resultStream.pause();

	// let closed = false;

	// return new ReadableStream({
	// 	start: (controller) => {
	// 		resultStream.on('data', (chunk) => {
	// 			if (closed) {
	// 				return;
	// 			}

	// 			if (Buffer.isBuffer(chunk)) {
	// 				controller.enqueue(new Uint8Array(chunk));
	// 			} else {
	// 				controller.enqueue(chunk);
	// 			}

	// 			if (controller.desiredSize <= 0) {
	// 				resultStream.pause();
	// 			}
	// 		});

	// 		resultStream.on('error', (error) => {
	// 			controller.error(error);
	// 		});

	// 		resultStream.on('end', () => {
	// 			if (!closed) {
	// 				closed = true;
	// 				controller.close();
	// 			}
	// 		});
	// 	},
	// 	pull: (_controller) => {
	// 		if (closed) {
	// 			return;
	// 		}

	// 		resultStream.resume();
	// 	},
	// 	cancel: () => {
	// 		if (!closed) {
	// 			closed = true;
	// 			// resultStream.close();
 //                resultStream.destroy();
	// 		}
	// 	},
	// }, { highWaterMark: resultStream.readableHighWaterMark });
};

// handler: (request: GlobalRequest) => (GlobalResponse) | (Promise<GlobalResponse>)
const streamProtocolHandlerTunnel_NEW = async (req: GlobalRequest): Promise<GlobalResponse> => {

    const headers: Record<string, string> = {};
    for (const entry of req.headers.entries()) {
        headers[entry[0]] = entry[1];
    }

    return new Promise<GlobalResponse>((resolve) => {
        streamProtocolHandlerTunnel({
            headers,
            method: req.method,
            referrer: req.referrer,
            url: req.url,
        },
        // (res: (NodeJS.ReadableStream) | (ProtocolResponse)) => {
        (res: ProtocolResponse) => {
            const arr: Array<[string, string]> = [];
            const keys = Object.keys(res.headers as Record<string, string>);
            for (const key of keys) {
                const value = (res.headers as Record<string, string>)[key];
                arr.push([key, value]);
            }
            const resHeaders = new Headers(arr);
            if (__TH__IS_DEV__) {
                debug("BEFORE NEW RESPONSE TUNNEL...", req.method, req.url, req.referrer, headers, typeof Response, res.statusCode, res.headers, typeof res.data, res.data instanceof ReadableStream, (res.data as any).readable, (res.data as any).writable, arr);
            }
            // as import("undici-types").Response
            // typeof import("@types/node").Response
            // eslint-disable-next-line @typescript-eslint/ban-ts-comment
            // @ ts-expect-error TS 2345
            // resolve(new global.Response(res.data as NodeJS.ReadableStream, {

            const resData = res.data as NodeJS.ReadStream;
            const resp = new Response(nodeStreamToWeb(resData) as BodyInit, {
                status: res.statusCode,
                headers: resHeaders,
            });
            const onAbort = () => {
                console.log("PERF_TROUBLE-- onAbort");
                try {
                    resData.emit("will-destroy-because-abort");
                    if (!resData.destroyed) resData.destroy();
                } catch (err) {
                    debug(err);
                }
            };
            if (req.signal.aborted) {
                console.log("PERF_TROUBLE-- req.signal.aborted");
                onAbort();
            } else {
                req.signal.addEventListener("abort", onAbort, { once: true });
            }
            resData.on("close", () => {
                // console.log("PERF_TROUBLE-- close ==> !!onAbort");
                req.signal.removeEventListener("abort", onAbort);
            });
            // import { addAbortSignal } from 'node:stream';
            // addAbortSignal(signal, resData);
            resolve(resp);
        },
        );
    });
};

const streamProtocolHandlerTunnel = (
    req: ProtocolRequest,
    // callback: (stream: (NodeJS.ReadableStream) | (ProtocolResponse)) => void,
    callback: (res: ProtocolResponse) => void,
) => {
    debug("............... streamProtocolHandlerTunnel req.url", req.url);
    req.url = convertCustomSchemeToHttpUrl(req.url);
    streamProtocolHandler(req, callback).then((_v) => { /* noop */ }).catch((err) => {
        debug(err);
        const obj = {
            data: "ERROR!",
            statusCode: 500,
            headers: { "Content-Type": "text/html" },
        } satisfies Electron.ProtocolResponse;
        callback(obj);
    });
};

// super hacky!! :(
// see usages of this boolean...
let _customUrlProtocolSchemeHandlerWasCalled = false;

// handler: (request: GlobalRequest) => (GlobalResponse) | (Promise<GlobalResponse>)
const streamProtocolHandler_NEW = async (req: GlobalRequest): Promise<GlobalResponse> => {

    const headers: Record<string, string> = {};
    for (const entry of req.headers.entries()) {
        headers[entry[0]] = entry[1];
    }

    return new Promise<GlobalResponse>((resolve, _reject) => {
        streamProtocolHandler({
            headers,
            method: req.method,
            referrer: req.referrer,
            url: req.url,
        },
        // (res: (NodeJS.ReadableStream) | (ProtocolResponse)) => {
        (res: ProtocolResponse) => {
            const arr: Array<[string, string]> = [];
            const keys = Object.keys(res.headers as Record<string, string>);
            for (const key of keys) {
                const value = (res.headers as Record<string, string>)[key];
                arr.push([key, value]);
            }
            const resHeaders = new Headers(arr);
            if (__TH__IS_DEV__) {
                debug("BEFORE NEW RESPONSE...", req.method, req.url, req.referrer, headers, typeof Response, res.statusCode, res.headers, typeof res.data, res.data instanceof ReadableStream, (res.data as any).readable, (res.data as any).writable, arr);
            }
            // as import("undici-types").Response
            // eslint-disable-next-line @typescript-eslint/ban-ts-comment
            // @ ts-expect-error TS 2345
            // resolve(new Response(res.data as NodeJS.ReadableStream, {

            const resData = res.data as NodeJS.ReadStream;
            const resp = new Response(nodeStreamToWeb(resData) as BodyInit, {
                status: res.statusCode,
                headers: resHeaders,
            });
            const onAbort = () => {
                console.log("PERF_TROUBLE-- onAbort");
                try {
                    resData.emit("will-destroy-because-abort");
                    if (!resData.destroyed) resData.destroy();
                } catch (err) {
                    debug(err);
                }
            };
            if (req.signal.aborted) {
                console.log("PERF_TROUBLE-- req.signal.aborted");
                onAbort();
            } else {
                req.signal.addEventListener("abort", onAbort, { once: true });
            }
            resData.on("close", () => {
                // console.log("PERF_TROUBLE-- close ==> !!onAbort");
                req.signal.removeEventListener("abort", onAbort);
            });
            // import { addAbortSignal } from 'node:stream';
            // addAbortSignal(signal, resData);
            resolve(resp);
        },
        ).then((_v) => { /* noop */ }).catch((err) => {
            debug(err);
            // reject(err);
            resolve(new Response("ERROR!" as BodyInit, {
                status: 500,
                statusText: "ERROR!",
                headers: { "Content-Type": "text/html" },
            }));
        });
    });
};

const streamProtocolHandler__ = (
    req: ProtocolRequest,
    // callback: (stream: (NodeJS.ReadableStream) | (ProtocolResponse)) => void,
    callback: (res: ProtocolResponse) => void,
) => {
    streamProtocolHandler(req, callback).then((_v) => { /* noop */ }).catch((err) => {
        debug(err);
        const obj = {
            data: "ERROR!",
            statusCode: 500,
            headers: { "Content-Type": "text/html" },
        } satisfies Electron.ProtocolResponse;
        callback(obj);
    });
};

const streamProtocolHandler = async (
    req: ProtocolRequest,
    // callback: (stream: (NodeJS.ReadableStream) | (ProtocolResponse)) => void,
    callback: (res: ProtocolResponse) => void,
) => {
    _customUrlProtocolSchemeHandlerWasCalled = true;

    // debug("streamProtocolHandler:");
    // debug(req.url);
    // debug(req.referrer);
    // debug(req.method);
    // debug(req.headers);

    debug("streamProtocolHandler req.url", req.url);
    const u = new URL(req.url);

    // https://github.com/readium/r2-streamer-js/commit/e214b7e1f8133a8400baec3c6f2d7c8204da01ad
    // At this point, route relative path is already normalised with respect to /../ and /./ dot segments,
    // but not double slashes (which seems to be an easy mistake to make at authoring time in EPUBs),
    // so we collapse multiple slashes into a single one.
    let uPathname = u.pathname;
    if (uPathname) {
        uPathname = uPathname.replace(/\/\/+/g, "/");
        try {
            uPathname = decodeURIComponent(uPathname);
        } catch (e) {
            debug("u.pathname decodeURIComponent!?");
            debug(e);
        }
    }

    const customProfileZipAssetsPrefix = `/${URL_PATH_PREFIX_CUSTOMPROFILEZIP}/`;
    const isCustomProfileZipAssets = uPathname.startsWith(customProfileZipAssetsPrefix);

    const notesFromPublicationPrefix = `/${URL_PATH_PREFIX_PUBNOTES}/`;
    const isNotesFromPublicationRequest = uPathname.startsWith(notesFromPublicationPrefix);

    const pdfjsAssetsPrefix = `/${URL_PATH_PREFIX_PDFJS}/`;
    const isPdfjsAssets = uPathname.startsWith(pdfjsAssetsPrefix);

    const publicationAssetsPrefix = `/${URL_PATH_PREFIX_PUB}/`;
    const isPublicationAssets = uPathname.startsWith(publicationAssetsPrefix);

    const mediaOverlaysSuffix = `/${mediaOverlayURLPath}`;
    const isMediaOverlays = uPathname.endsWith(mediaOverlaysSuffix);

    const mathJaxPrefix = `/${URL_PATH_PREFIX_MATHJAX}/`;
    const isMathJax = uPathname.startsWith(mathJaxPrefix);

    const readiumCssPrefix = `/${URL_PATH_PREFIX_READIUMCSS}/`;
    const isReadiumCSS = uPathname.startsWith(readiumCssPrefix);

    debug("streamProtocolHandler uPathname", uPathname);
    debug("streamProtocolHandler isCustomProfileZipAssets", isCustomProfileZipAssets);
    debug("streamProtocolHandler isNotesFromPublicationRequest", isNotesFromPublicationRequest);
    debug("streamProtocolHandler isPdfjsAssets", isPdfjsAssets);
    debug("streamProtocolHandler isPublicationAssets", isPublicationAssets);
    debug("streamProtocolHandler isMediaOverlays", isMediaOverlays);
    debug("streamProtocolHandler isMathJax", isMathJax);
    debug("streamProtocolHandler isReadiumCSS", isReadiumCSS);

    const isHead = req.method.toLowerCase() === "head";
    if (isHead) {
        debug("streamProtocolHandler HEAD !!!!!!!!!!!!!!!!!!!");
    }

    let ref = u.origin;
    debug("streamProtocolHandler u.origin", ref);
    if (req.referrer && req.referrer.trim()) {
        ref = req.referrer;
        debug("streamProtocolHandler req.referrer", ref);
    }

    if (__TH__IS_DEV__) {
        Object.keys(req.headers).forEach((header: string) => {
            const val = req.headers[header];

            debug("streamProtocolHandler req.header: " + header + " => " + val);

            // if (val) {
            //     headers[header] = val;
            // }
        });
    }

    // const headers: Record<string, (string) | (string[])> = {};
    const headers: Record<string, string> = {};
    if (ref && ref !== "null" && !/^https?:\/\/localhost.+/.test(ref) && !/^https?:\/\/127\.0\.0\.1.+/.test(ref)) {
        headers.referer = ref;
    } else {
        headers.referer = `${URL_PROTOCOL_THORIUMHTTPS}://${URL_HOST_COMMON}/`;
    }

    // headers["Content-Security-Policy"] = `default-src 'self' 'unsafe-inline' 'unsafe-eval' data: http: https: ${URL_PROTOCOL_THORIUMHTTPS}: ${READIUM2_ELECTRON_HTTP_PROTOCOL}:`;

    // CORS everything!
    headers["Access-Control-Allow-Origin"] = "*";
    headers["Access-Control-Allow-Methods"] = "GET, HEAD, OPTIONS"; // POST, DELETE, PUT, PATCH
    headers["Access-Control-Allow-Headers"] = "Content-Type, Content-Length, Accept-Ranges, Content-Range, Range, Link, Transfer-Encoding, X-Requested-With, Authorization, Accept, Origin, User-Agent, DNT, Cache-Control, Keep-Alive, If-Modified-Since";
    headers["Access-Control-Expose-Headers"] = "Content-Type, Content-Length, Accept-Ranges, Content-Range, Range, Link, Transfer-Encoding, X-Requested-With, Authorization, Accept, Origin, User-Agent, DNT, Cache-Control, Keep-Alive, If-Modified-Since";

    if (isCustomProfileZipAssets) {

        // /custom-profile-zip/<id-encoded>/<path-to-zip-encoded>/

        const route = uPathname.substr(customProfileZipAssetsPrefix.length);
        const [idEncoded, pathInZipEncoded] = route.split(/\/(.*)/s);
        const id = Buffer.from(decodeURIComponent(idEncoded), "base64").toString();

        const pathInZipEncoded_ = Buffer.from(decodeURIComponent(pathInZipEncoded), "base64").toString();
        debug("isCustomProfileZipAssets-- streamProtocolHandler pathInZipEncoded_", pathInZipEncoded_);

        // const pathInZip = path.resolve("/", pathInZipEncoded_.replace(/\\/g, "/").trim()).substr(1).replace(/^:\//, ""); // remove initial assumed slash, then removes Windows drive letter...hacky! (absolute path C:/..)
        const pathInZip = path.posix.normalize(pathInZipEncoded_.replace(/\\/g, "/")).trim().replace(/^\/+/, ""); // remove one or more '/' prefix(es)
        debug("isCustomProfileZipAssets-- streamProtocolHandler pathInZip", pathInZip);

        const state = diMainGet("store").getState();
        const profile = state.customization.provision.find((profile) => profile.id === id);

        if (!profile) {
            const err = "PROFILE ID " + uPathname + " ; " + id;
            debug("isCustomProfileZipAssets-- ", err);
            const buff = Buffer.from("<html><body><p>Internal Server Error</p><p>" + err + "</p></body></html>");
            headers["Content-Length"] = buff.length.toString();
            const obj = {
                // NodeJS.ReadableStream
                data: bufferToStream(buff),
                headers,
                statusCode: 500,
            } satisfies Electron.ProtocolResponse;
            callback(obj);
            return;
        }

        const fileName = profile.fileName;
        const fileAbsolutePath = path.resolve(customizationWellKnownFolder, fileName);
        debug("isCustomProfileZipAssets-- profileFilePath", fileAbsolutePath);

        if (!pathInZip) {
            const err = "PATH IN ZIP?? " + uPathname;
            debug("isCustomProfileZipAssets-- ", err);
            const buff = Buffer.from("<html><body><p>Internal Server Error</p><p>" + err + "</p></body></html>");
            headers["Content-Length"] = buff.length.toString();
            const obj = {
                // NodeJS.ReadableStream
                data: bufferToStream(buff),
                headers,
                statusCode: 500,
            } satisfies Electron.ProtocolResponse;
            callback(obj);
            return;
        }

        // https://github.com/edrlab/r2-shared-js/blob/develop/src/parser/epub.ts#L171C1-L183C6
        let zip: IZip;
        try {
            zip = await zipLoadPromise(fileAbsolutePath);
        } catch (err) {
            debug("isCustomProfileZipAssets-- ", err);
            // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
            // return Promise.reject(err);
            zip = undefined;
        }

        if (!zip.hasEntries()) {
            // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
            // return Promise.reject("EPUB zip empty");
            zip = undefined;
        }

        if (!zip) {
            const err = "No publication zip!";
            debug("isCustomProfileZipAssets-- ", err);
            const buff = Buffer.from("<html><body><p>Internal Server Error</p><p>" + err + "</p></body></html>");
            headers["Content-Length"] = buff.length.toString();
            const obj = {
                // NodeJS.ReadableStream
                data: bufferToStream(buff),
                headers,
                statusCode: 500,
            } satisfies Electron.ProtocolResponse;
            callback(obj);
            return;
        }

        const hasEnt = await zipHasEntry(zip, pathInZip, undefined);
        if (!hasEnt) {
            const err = "Asset not in zip! " + pathInZip;
            debug("isCustomProfileZipAssets-- ", err);
            const buff = Buffer.from("<html><body><p>Internal Server Error</p><p>" + err + "</p></body></html>");
            headers["Content-Length"] = buff.length.toString();
            const obj = {
                // NodeJS.ReadableStream
                data: bufferToStream(buff),
                headers,
                statusCode: 500,
            } satisfies Electron.ProtocolResponse;
            callback(obj);
            return;
        }


        // TODO: find link in manifest.json

        const mediaType = mime.lookup(pathInZip) || "stream/octet";
        // if (link && link.TypeLink) {
        //     mediaType = link.TypeLink;
        // }
        debug("isCustomProfileZipAssets-- streamProtocolHandler mediaType", mediaType);

        const isEncrypted = false;
        const headersRange = req.headers.Range || req.headers.range;

        const isPartialByteRangeRequest = ((req.headers && headersRange) ? true : false);
        debug("isCustomProfileZipAssets-- streamProtocolHandler isPartialByteRangeRequest", isPartialByteRangeRequest);

        // if (isEncrypted && isPartialByteRangeRequest) {
        //     const err = "Encrypted video/audio not supported (HTTP 206 partial request byte range)";
        //     debug(err);
        //     res.status(500).send("<html><body><p>Internal Server Error</p><p>"
        //         + err + "</p></body></html>");
        //     return;
        // }

        let partialByteBegin = 0; // inclusive boundaries
        let partialByteEnd = -1;
        if (isPartialByteRangeRequest) {
            debug("isCustomProfileZipAssets-- streamProtocolHandler isPartialByteRangeRequest", headersRange);

            const ranges = parseRangeHeader(headersRange);
            // debug(ranges);

            if (ranges && ranges.length) {
                if (ranges.length > 1) {
                    const err = "Too many HTTP ranges: " + headersRange;
                    debug("isCustomProfileZipAssets-- ", err);
                    const buff =
                        Buffer.from("<html><body><p>Internal Server Error</p><p>" + err + "</p></body></html>");
                    headers["Content-Length"] = buff.length.toString();
                    // headers["Content-Range"] = `*/${contentLength}`;
                    const obj = {
                        // NodeJS.ReadableStream
                        data: bufferToStream(buff),
                        headers,
                        statusCode: 416,
                    } satisfies Electron.ProtocolResponse;
                    callback(obj);
                    return;
                }
                partialByteBegin = ranges[0].begin;
                partialByteEnd = ranges[0].end;

                if (partialByteBegin < 0) {
                    partialByteBegin = 0;
                }
            }

            debug("isCustomProfileZipAssets-- streamProtocolHandler isPartialByteRangeRequest", `${pathInZip} >> ${partialByteBegin}-${partialByteEnd}`);
        }
        let zipStream_: IStreamAndLength;
        try {
            if (isPartialByteRangeRequest && !isEncrypted && !(partialByteBegin === 0 && partialByteEnd === -1)) {
                zipStream_ = await zip.entryStreamRangePromise(pathInZip, partialByteBegin, partialByteEnd);
            } else {
                zipStream_ = await zip.entryStreamPromise(pathInZip);
            }
        } catch (err) {
            debug("isCustomProfileZipAssets-- ", err);
            const buff = Buffer.from("<html><body><p>Internal Server Error</p><p>" + err + "</p></body></html>");
            headers["Content-Length"] = buff.length.toString();
            const obj = {
                // NodeJS.ReadableStream
                data: bufferToStream(buff),
                headers,
                statusCode: 500,
            } satisfies Electron.ProtocolResponse;
            callback(obj);
            return;
        }

        // The HTML transforms are chained here too, so cannot check server.disableDecryption at this level!
        // const doTransform = false; // !isEncrypted || (isObfuscatedFont || !server.disableDecryption);

        // decodeURIComponent already done
        const sessionInfo = u.searchParams.get(URL_PARAM_SESSION_INFO) || undefined;
        debug("isCustomProfileZipAssets-- streamProtocolHandler sessionInfo", sessionInfo);

        // if (doTransform && link) {

        //     const fullUrl = req.url; // `${URL_PROTOCOL_THORIUMHTTPS}://${URL_HOST_COMMON}${uPathname}`;

        //     let transformedStream: IStreamAndLength;
        //     try {
        //         transformedStream = await Transformers.tryStream(
        //             publication,
        //             link,
        //             fullUrl,
        //             zipStream_,
        //             isPartialByteRangeRequest,
        //             partialByteBegin,
        //             partialByteEnd,
        //             sessionInfo,
        //         );
        //     } catch (err) {
        //         debug(err);
        //         const buff = Buffer.from("<html><body><p>Internal Server Error</p><p>" + err + "</p></body></html>");
        //         headers["Content-Length"] = buff.length.toString();
        //         const obj = {
        //             // NodeJS.ReadableStream
        //             data: bufferToStream(buff),
        //             headers,
        //             statusCode: 500,
        //         } satisfies Electron.ProtocolResponse;
        //         callback(obj);
        //         return;
        //     }
        //     if (transformedStream) {
        //         if (transformedStream !== zipStream_) {
        //             debug("streamProtocolHandler Asset transformed ok", link.Href);
        //         }
        //         zipStream_ = transformedStream; // can be unchanged
        //     } else {
        //         const err = "Transform fail (encryption scheme not supported?)";
        //         debug(err);
        //         const buff = Buffer.from("<html><body><p>Internal Server Error</p><p>" + err + "</p></body></html>");
        //         headers["Content-Length"] = buff.length.toString();
        //         const obj = {
        //             // NodeJS.ReadableStream
        //             data: bufferToStream(buff),
        //             headers,
        //             statusCode: 500,
        //         } satisfies Electron.ProtocolResponse;
        //         callback(obj);
        //         return;
        //     }
        // }

        if (isPartialByteRangeRequest) {
            headers["Cache-Control"] = "no-cache, no-store, must-revalidate";
            headers.Pragma = "no-cache";
            headers.Expires = "0";
        } else {
            headers["Cache-Control"] = "public,max-age=86400";
        }

        if (mediaType) {
            headers["Content-Type"] = mediaType;
            // res.type(mediaType);
        }

        headers["Accept-Ranges"] = "bytes";
        headers["X-Content-Type-Options"] = "nosniff";

        let statusCode = 200;
        if (isPartialByteRangeRequest) {
            if (partialByteEnd < 0) {
                partialByteEnd = zipStream_.length - 1;
            }
            const partialByteLength = isPartialByteRangeRequest ?
                partialByteEnd - partialByteBegin + 1 :
                zipStream_.length;
            // res.setHeader("Connection", "close");
            // res.setHeader("Transfer-Encoding", "chunked");
            headers["Content-Length"] = `${partialByteLength}`;
            const rangeHeader = `bytes ${partialByteBegin}-${partialByteEnd}/${zipStream_.length}`;
            debug("isCustomProfileZipAssets-- streamProtocolHandler +++> " + rangeHeader + " (( " + partialByteLength);
            headers["Content-Range"] = rangeHeader;
            statusCode = 206;
        } else {
            headers["Content-Length"] = `${zipStream_.length}`;
            debug("isCustomProfileZipAssets-- streamProtocolHandler ---> " + zipStream_.length);
            statusCode = 200;
        }

        if (isHead) {
            debug("isCustomProfileZipAssets-- streamProtocolHandler HEAD RESPONSE HEADERS: ", headers);
            const obj = {
                // NodeJS.ReadableStream
                // data: null,
                headers,
                statusCode,
            } satisfies Electron.ProtocolResponse;
            callback(obj);
            return;
        } else {
            debug("isCustomProfileZipAssets-- streamProtocolHandler GET RESPONSE HEADERS: ", headers);
            const obj = {
                // NodeJS.ReadableStream
                data: zipStream_.stream,
                headers,
                statusCode,
            } satisfies Electron.ProtocolResponse;
            callback(obj);
            return;
        }
    } else if (isNotesFromPublicationRequest) {

        const publicationUUID = uPathname.substr(notesFromPublicationPrefix.length);

        const sagaMiddleware = diMainGet("saga-middleware");
        const notes = await sagaMiddleware.run(getNotesFromMainWinState, publicationUUID).toPromise<INoteState[]>();
        const notesSerialized = JSON.stringify(notes);
        const notesSerializedBuf = Buffer.from(notesSerialized, "utf8");
        const contentLength = `${notesSerializedBuf.length || 0}`;
        headers["Content-Length"] = contentLength;
        const contentType = "application/json; charset=utf-8";
        headers["Content-Type"] = contentType;

        const obj = {
            data: bufferToStream(notesSerializedBuf),
            headers,
            statusCode: 200,
        } satisfies Electron.ProtocolResponse;
        callback(obj);
        return;
    } else if (isPdfjsAssets) {

        const pdfjsUrlPathname = uPathname.substr(pdfjsAssetsPrefix.length);
        debug("PDFJS request this file:", pdfjsUrlPathname);

        const pdfjsFolder = "assets/lib/pdfjs";
        let folderPath: string = path.join(__dirname, pdfjsFolder);
        if (!__TH__IS_PACKAGED__) {
            folderPath = path.join(process.cwd(), "dist", pdfjsFolder);
        }
        folderPath = path.normalize(folderPath);
        const pdfjsFullPathname = path.normalize(path.join(folderPath, pdfjsUrlPathname));

        if (!pdfjsFullPathname.startsWith(folderPath) || !fs.existsSync(pdfjsFullPathname)) {
            const err = "404 NOT FOUND: " + pdfjsFullPathname;
            debug(err);
            const buff = Buffer.from("<html><body><p>Internal Server Error</p><p>" + err + "</p></body></html>");
            headers["Content-Length"] = buff.length.toString();
            const objz = {
                // NodeJS.ReadableStream
                data: bufferToStream(buff),
                headers,
                statusCode: 404,
            };
            callback(objz);
            return;
        }
        const fileExtension = path.extname(pdfjsFullPathname);
        debug("PDFJS full path name :", pdfjsFullPathname);

        const contentLength = `${fs.statSync(pdfjsFullPathname)?.size || 0}`;
        headers["Content-Length"] = contentLength;
        const contentType = `${findMimeTypeWithExtension(fileExtension) || ""}; charset=utf-8`;
        headers["Content-Type"] = contentType;
        debug("PDFJS content-type:", contentType, contentLength);

        let buff: Buffer | undefined;
        if (pdfjsFullPathname.endsWith("viewer.html")) {
            try {
                debug("PDFJS INTERCEPT:", pdfjsFullPathname);
                let str = fs.readFileSync(pdfjsFullPathname, { encoding: "utf8" });
                str = str.replace(/<\/head>/, `${scriptTextDrag}</head>`);
                buff = Buffer.from(str, "utf8");
            } catch (e) {
                debug("PDFJS INTERCEPT ERROR:", pdfjsFullPathname);
                debug(e);
            }
        }

        const obj = {
            // NodeJS.ReadableStream
            data: buff ? bufferToStream(buff) : fs.createReadStream(pdfjsFullPathname),
            headers,
            statusCode: 200,
        } satisfies Electron.ProtocolResponse;
        callback(obj);
        return;
    } else if (isPublicationAssets) { //  || isMediaOverlays IMPLIED!
        let b64Path = uPathname.substr(publicationAssetsPrefix.length);
        const i = b64Path.indexOf("/");
        let pathInZip = "";
        if (i >= 0) {
            pathInZip = b64Path.substr(i + 1);
            b64Path = b64Path.substr(0, i);
        }
        b64Path = decodeURIComponent(b64Path);

        debug("streamProtocolHandler b64Path", b64Path);
        debug("streamProtocolHandler pathInZip", pathInZip);

        if (!pathInZip) {
            const err = "PATH IN ZIP?? " + uPathname;
            debug(err);
            const buff = Buffer.from("<html><body><p>Internal Server Error</p><p>" + err + "</p></body></html>");
            headers["Content-Length"] = buff.length.toString();
            const obj = {
                // NodeJS.ReadableStream
                data: bufferToStream(buff),
                headers,
                statusCode: 500,
            } satisfies Electron.ProtocolResponse;
            callback(obj);
            return;
        }

        const pathBase64DecodedOrIdentifier = Buffer.from(b64Path, "base64").toString("utf8");
        let publicationPath = "";
        debug("streamProtocolHandler pathBase64Str", pathBase64DecodedOrIdentifier);
        if (
            (!pathBase64DecodedOrIdentifier.includes("/") && !pathBase64DecodedOrIdentifier.includes("\\")) // not a path on the filesystem
            || isUUIDv4(pathBase64DecodedOrIdentifier) // UUID v4 syntax ... though this is never reached because of the first predicate in the conditional if
            // || !fs.existsSync(pathBase64Str)
        ) {
            const pubStorage = diMainGet("publication-storage");
            publicationPath = await pubStorage.getPublicationEpubPath(pathBase64DecodedOrIdentifier);
        } else {
            publicationPath = pathBase64DecodedOrIdentifier; // base64Decoded is the file path
        }

        // const fileName = path.basename(pathBase64Str);
        // const ext = path.extname(fileName).toLowerCase();

        let publication: R2Publication;
        try {
            publication = await streamerLoadOrGetCachedPublication(publicationPath);
        } catch (err) {
            debug(err);
            const buff = Buffer.from("<html><body><p>Internal Server Error</p><p>" + err + "</p></body></html>");
            headers["Content-Length"] = buff.length.toString();
            const obj = {
                // NodeJS.ReadableStream
                data: bufferToStream(buff),
                headers,
                statusCode: 500,
            } satisfies Electron.ProtocolResponse;
            callback(obj);
            return;
        }

        if (isMediaOverlays) {
            let objToSerialize: any = null;

            // decodeURIComponent already done
            const resource = u.searchParams.get(mediaOverlayURLParam) || undefined;
            debug("streamProtocolHandler MO resource", resource);

            if (resource && resource !== "all") {
                try {
                    objToSerialize = await getMediaOverlay(publication, resource);
                } catch (err) {
                    debug(err);
                    const buff =
                        Buffer.from("<html><body><p>Internal Server Error</p><p>" + err + "</p></body></html>");
                    headers["Content-Length"] = buff.length.toString();
                    const objz = {
                        // NodeJS.ReadableStream
                        data: bufferToStream(buff),
                        headers,
                        statusCode: 500,
                    };
                    callback(objz);
                    return;
                }
            } else {
                try {
                    objToSerialize = await getAllMediaOverlays(publication);
                } catch (err) {
                    debug(err);
                    const buff =
                        Buffer.from("<html><body><p>Internal Server Error</p><p>" + err + "</p></body></html>");
                    headers["Content-Length"] = buff.length.toString();
                    const objz = {
                        // NodeJS.ReadableStream
                        data: bufferToStream(buff),
                        headers,
                        statusCode: 500,
                    };
                    callback(objz);
                    return;
                }
            }

            if (!objToSerialize) {
                objToSerialize = [];
            }
            debug("streamProtocolHandler objToSerialize", objToSerialize);

            const jsonObj = TaJsonSerialize(objToSerialize);
            // jsonObj = { "media-overlay": jsonObj };

            const jsonStr = global.JSON.stringify(jsonObj, null, "  ");

            const checkSum = crypto.createHash("sha256");
            checkSum.update(jsonStr);
            const hash = checkSum.digest("hex");

            const match = req.headers["If-None-Match"];
            if (match === hash) {
                debug("streamProtocolHandler smil cache");
                const obj = {
                    // NodeJS.ReadableStream
                    // data: null,
                    headers,
                    statusCode: 304, // StatusNotModified,
                } satisfies Electron.ProtocolResponse;
                callback(obj);
                return;
            }

            headers["Content-Type"] = "application/vnd.syncnarr+json; charset=utf-8";

            headers.ETag = hash;
            // headers["Cache-Control"] = "public,max-age=86400";

            if (isHead) {
                debug("streamProtocolHandler smil HEAD RESPONSE HEADERS: ", headers);

                const obj = {
                    // NodeJS.ReadableStream
                    // data: null,
                    headers,
                    statusCode: 200,
                } satisfies Electron.ProtocolResponse;
                callback(obj);
                return;
            } else {
                const buff = Buffer.from(jsonStr);
                headers["Content-Length"] = buff.length.toString();

                debug("streamProtocolHandler smil GET RESPONSE HEADERS: ", headers);

                const obj = {
                    // NodeJS.ReadableStream
                    data: bufferToStream(buff),
                    headers,
                    statusCode: 200,
                } satisfies Electron.ProtocolResponse;
                callback(obj);
                return;
            }
        }

        if (pathInZip === "manifest.json") {

            const rootUrl = URL_PROTOCOL_THORIUMHTTPS + "://" + URL_HOST_COMMON + "/" + URL_PATH_PREFIX_PUB + "/" + encodeURIComponent_RFC3986(b64Path);
            // const rootUrl = convertHttpUrlToCustomScheme(rootUrl_ + "/zz").replace(/\/zz$/, "");
            const manifestURL = convertHttpUrlToCustomScheme(rootUrl + "/" + "manifest.json");
            debug("manifest.json ROOT URL", rootUrl);

            const contentType =
                (publication.Metadata && publication.Metadata.RDFType &&
                    /http[s]?:\/\/schema\.org\/Audiobook$/.test(publication.Metadata.RDFType)) ?
                    "application/audiobook+json" : ((publication.Metadata && publication.Metadata.RDFType &&
                        (/http[s]?:\/\/schema\.org\/ComicStory$/.test(publication.Metadata.RDFType) ||
                            /http[s]?:\/\/schema\.org\/VisualNarrative$/.test(publication.Metadata.RDFType))) ? "application/divina+json" :
                        "application/webpub+json");

            const selfLink = publication.searchLinkByRel("self");
            if (!selfLink) {
                publication.AddLink(contentType, ["self"], manifestURL, undefined);
            }

            function absoluteURL(href: string): string {
                return convertHttpUrlToCustomScheme(rootUrl + "/" + href);
            }

            let hasMO = false;
            if (publication.Spine) {
                const linkk = publication.Spine.find((l) => {
                    if (l.Properties && l.Properties.MediaOverlay) {
                        return true;
                    }
                    return false;
                });
                if (linkk) {
                    hasMO = true;
                }
            }
            if (hasMO) {
                const moLink = publication.searchLinkByRel("media-overlay");
                if (!moLink) {
                    const moURL = // rootUrl + "/" +
                        mediaOverlayURLPath +
                        "?" + mediaOverlayURLParam + "={path}";
                    publication.AddLink("application/vnd.syncnarr+json", ["media-overlay"], moURL, true);
                }
            }

            let coverImage: string | undefined;
            const coverLink = publication.GetCover();
            if (coverLink) {
                coverImage = coverLink.Href;
                if (coverImage && !isHTTP(coverImage)) {
                    coverImage = absoluteURL(coverImage);
                }
            }

            headers["Content-Type"] = `${contentType}; charset=utf-8`;

            const publicationJsonObj = TaJsonSerialize(publication);

            // absolutizeURLs(publicationJsonObj);

            const publicationJsonStr = global.JSON.stringify(publicationJsonObj, null, "  ");

            const checkSum = crypto.createHash("sha256");
            checkSum.update(publicationJsonStr);
            const hash = checkSum.digest("hex");

            const match = req.headers["If-None-Match"];
            if (match === hash) {
                debug("streamProtocolHandler manifest.json cache");
                const obj = {
                    // NodeJS.ReadableStream
                    // data: null,
                    headers,
                    statusCode: 304, // StatusNotModified,
                } satisfies Electron.ProtocolResponse;
                callback(obj);
                return;
            }

            headers.ETag = hash;
            // headers["Cache-Control"] = "public,max-age=86400";

            const links = getPreFetchResources(publication);
            if (links && links.length) {
                let n = 0;
                let prefetch = "";
                for (const l of links) {
                    n++;
                    if (n > MAX_PREFETCH_LINKS) {
                        break;
                    }
                    const href = absoluteURL(l.Href);
                    prefetch += "<" + href + ">;" + "rel=prefetch,";
                }
                headers.Link = prefetch;
            }

            if (isHead) {
                debug("streamProtocolHandler manifest HEAD RESPONSE HEADERS: ", headers);

                const obj = {
                    // NodeJS.ReadableStream
                    // data: null,
                    headers,
                    statusCode: 200,
                } satisfies Electron.ProtocolResponse;
                callback(obj);
                return;
            } else {
                const buff = Buffer.from(publicationJsonStr);
                headers["Content-Length"] = buff.length.toString();

                debug("streamProtocolHandler manifest GET RESPONSE HEADERS: ", headers);

                const obj = {
                    // NodeJS.ReadableStream
                    data: bufferToStream(buff),
                    headers,
                    statusCode: 200,
                } satisfies Electron.ProtocolResponse;
                callback(obj);
                return;
            }
        }

        const zipInternal = publication.findFromInternal("zip");
        if (!zipInternal) {
            const err = "No publication zip!";
            debug(err);
            const buff = Buffer.from("<html><body><p>Internal Server Error</p><p>" + err + "</p></body></html>");
            headers["Content-Length"] = buff.length.toString();
            const obj = {
                // NodeJS.ReadableStream
                data: bufferToStream(buff),
                headers,
                statusCode: 500,
            } satisfies Electron.ProtocolResponse;
            callback(obj);
            return;
        }
        const zip = zipInternal.Value as IZip;

        const hasEntry = await zipHasEntry(zip, pathInZip, undefined);
        if (!hasEntry) {
            const err = "Asset not in zip! " + pathInZip;
            debug(err);
            const buff = Buffer.from("<html><body><p>Internal Server Error</p><p>" + err + "</p></body></html>");
            headers["Content-Length"] = buff.length.toString();
            const obj = {
                // NodeJS.ReadableStream
                data: bufferToStream(buff),
                headers,
                statusCode: 500,
            } satisfies Electron.ProtocolResponse;
            callback(obj);
            return;
        }

        const isDivina = publication.Metadata && publication.Metadata.RDFType &&
            (/http[s]?:\/\/schema\.org\/ComicStory$/.test(publication.Metadata.RDFType) ||
                /http[s]?:\/\/schema\.org\/VisualNarrative$/.test(publication.Metadata.RDFType));

        let link: Link | undefined;

        const findLinkRecursive = (relativePath: string, l: Link): Link | undefined => {
            if (l.Href === relativePath) {
                return l;
            }
            let found: Link | undefined;
            if (l.Children) {
                for (const child of l.Children) {
                    found = findLinkRecursive(relativePath, child);
                    if (found) {
                        return found;
                    }
                }
            }
            if (l.Alternate) {
                for (const alt of l.Alternate) {
                    found = findLinkRecursive(relativePath, alt);
                    if (found) {
                        return found;
                    }
                }
            }
            return undefined;
        };

        if ((publication.Resources || publication.Spine || publication.Links)
            && pathInZip.indexOf("META-INF/") !== 0
            && !pathInZip.endsWith(".opf")) {

            const relativePath = pathInZip;

            if (publication.Resources) {
                for (const l of publication.Resources) {
                    link = findLinkRecursive(relativePath, l);
                    if (link) {
                        break;
                    }
                }
            }
            if (!link) {
                if (publication.Spine) {
                    for (const l of publication.Spine) {
                        link = findLinkRecursive(relativePath, l);
                        if (link) {
                            break;
                        }
                    }
                }
            }
            if (!link) {
                if (publication.Links) {
                    for (const l of publication.Links) {
                        link = findLinkRecursive(relativePath, l);
                        if (link) {
                            break;
                        }
                    }
                }
            }
            if (!link &&
                !isDivina) {
                const err = "Asset not declared in publication spine/resources! " + relativePath;
                debug(err);
                const buff = Buffer.from("<html><body><p>Internal Server Error</p><p>" + err + "</p></body></html>");
                headers["Content-Length"] = buff.length.toString();
                const obj = {
                    // NodeJS.ReadableStream
                    data: bufferToStream(buff),
                    headers,
                    statusCode: 500,
                } satisfies Electron.ProtocolResponse;
                callback(obj);
                return;
            }
        }

        let mediaType = mime.lookup(pathInZip) || "stream/octet";
        if (link && link.TypeLink) {
            mediaType = link.TypeLink;
        }
        debug("streamProtocolHandler mediaType", mediaType);


        // https://www.electronjs.org/docs/latest/api/client-request
        // https://developer.mozilla.org/en-US/docs/Web/API/Window/fetch#redirect
        // protocol.handle("http", (request) => {
        //     return net.fetch(request.url, { redirect: "manual" });
        // });
        // session.defaultSession.interceptHttpProtocol("http", (request, callback) => {
        //     callback({...request, redirect: "manual", session: null});
        // });
        // if (mediaType.startsWith("audio")) {
        //     debug("streamProtocolHandler AUDIO redirect...", req.headers);
        //     callback({
        //         // data: null,
        //         // headers: req.headers,
        //         headers: { ...req.headers, Location: "https://woolyss.com/f/audio-sample.mp3" }, // https://tools.woolyss.com/html5-audio-video-tester/?u=woolyss.com/f/audio-sample.mp3
        //         statusCode: 301,
        //     });
        //     return;
        // }

        // const isText = (typeof mediaType === "string") && (
        //     mediaType.indexOf("text/") === 0 ||
        //     mediaType.indexOf("application/xhtml") === 0 ||
        //     mediaType.indexOf("application/xml") === 0 ||
        //     mediaType.indexOf("application/json") === 0 ||
        //     mediaType.indexOf("application/svg") === 0 ||
        //     mediaType.indexOf("application/smil") === 0 ||
        //     mediaType.indexOf("+json") > 0 ||
        //     mediaType.indexOf("+smil") > 0 ||
        //     mediaType.indexOf("+svg") > 0 ||
        //     mediaType.indexOf("+xhtml") > 0 ||
        //     mediaType.indexOf("+xml") > 0);

        // const isVideoAudio = mediaType && (
        //     mediaType.indexOf("audio/") === 0 ||
        //     mediaType.indexOf("video/") === 0);
        // if (isVideoAudio) {
        //     debug(req.headers);
        // }

        const isEncrypted = link && link.Properties && link.Properties.Encrypted;
        // const isObfuscatedFont = isEncrypted && link &&
        //     (link.Properties.Encrypted.Algorithm === "http://ns.adobe.com/pdf/enc#RC"
        //         || link.Properties.Encrypted.Algorithm === "http://www.idpf.org/2008/embedding");
        debug("streamProtocolHandler isEncrypted", isEncrypted);

        const headersRange = req.headers.Range || req.headers.range;

        const isPartialByteRangeRequest = ((req.headers && headersRange) ? true : false);
        debug("streamProtocolHandler isPartialByteRangeRequest", isPartialByteRangeRequest);

        // if (isEncrypted && isPartialByteRangeRequest) {
        //     const err = "Encrypted video/audio not supported (HTTP 206 partial request byte range)";
        //     debug(err);
        //     res.status(500).send("<html><body><p>Internal Server Error</p><p>"
        //         + err + "</p></body></html>");
        //     return;
        // }

        let partialByteBegin = 0; // inclusive boundaries
        let partialByteEnd = -1;
        if (isPartialByteRangeRequest) {
            debug("streamProtocolHandler isPartialByteRangeRequest", headersRange);

            const ranges = parseRangeHeader(headersRange);
            // debug(ranges);

            if (ranges && ranges.length) {
                if (ranges.length > 1) {
                    const err = "Too many HTTP ranges: " + headersRange;
                    debug(err);
                    const buff =
                        Buffer.from("<html><body><p>Internal Server Error</p><p>" + err + "</p></body></html>");
                    headers["Content-Length"] = buff.length.toString();
                    // headers["Content-Range"] = `*/${contentLength}`;
                    const obj = {
                        // NodeJS.ReadableStream
                        data: bufferToStream(buff),
                        headers,
                        statusCode: 416,
                    } satisfies Electron.ProtocolResponse;
                    callback(obj);
                    return;
                }
                partialByteBegin = ranges[0].begin;
                partialByteEnd = ranges[0].end;

                if (partialByteBegin < 0) {
                    partialByteBegin = 0;
                }
            }

            debug("streamProtocolHandler isPartialByteRangeRequest", `${pathInZip} >> ${partialByteBegin}-${partialByteEnd}`);
        }
        let zipStream_: IStreamAndLength;
        try {
            if (isPartialByteRangeRequest && !isEncrypted && !(partialByteBegin === 0 && partialByteEnd === -1)) {
                zipStream_ = await zip.entryStreamRangePromise(pathInZip, partialByteBegin, partialByteEnd);
            } else {
                zipStream_ = await zip.entryStreamPromise(pathInZip);
            }
        } catch (err) {
            debug(err);
            const buff = Buffer.from("<html><body><p>Internal Server Error</p><p>" + err + "</p></body></html>");
            headers["Content-Length"] = buff.length.toString();
            const obj = {
                // NodeJS.ReadableStream
                data: bufferToStream(buff),
                headers,
                statusCode: 500,
            } satisfies Electron.ProtocolResponse;
            callback(obj);
            return;
        }

        // The HTML transforms are chained here too, so cannot check server.disableDecryption at this level!
        const doTransform = true; // !isEncrypted || (isObfuscatedFont || !server.disableDecryption);

        // decodeURIComponent already done
        const sessionInfo = u.searchParams.get(URL_PARAM_SESSION_INFO) || undefined;
        debug("streamProtocolHandler sessionInfo", sessionInfo);

        if (doTransform && link) {

            const fullUrl = req.url; // `${URL_PROTOCOL_THORIUMHTTPS}://${URL_HOST_COMMON}${uPathname}`;

            let transformedStream: IStreamAndLength;
            try {
                transformedStream = await transformPublicationStream(
                    publication,
                    link,
                    fullUrl,
                    zipStream_,
                    isPartialByteRangeRequest,
                    partialByteBegin,
                    partialByteEnd,
                    sessionInfo,
                );
            } catch (err) {
                debug(err);
                const buff = Buffer.from("<html><body><p>Internal Server Error</p><p>" + err + "</p></body></html>");
                headers["Content-Length"] = buff.length.toString();
                const obj = {
                    // NodeJS.ReadableStream
                    data: bufferToStream(buff),
                    headers,
                    statusCode: 500,
                } satisfies Electron.ProtocolResponse;
                callback(obj);
                return;
            }
            if (transformedStream) {
                if (transformedStream !== zipStream_) {
                    debug("streamProtocolHandler Asset transformed ok", link.Href);
                }
                zipStream_ = transformedStream; // can be unchanged
            } else {
                const err = "Transform fail (encryption scheme not supported?)";
                debug(err);
                const buff = Buffer.from("<html><body><p>Internal Server Error</p><p>" + err + "</p></body></html>");
                headers["Content-Length"] = buff.length.toString();
                const obj = {
                    // NodeJS.ReadableStream
                    data: bufferToStream(buff),
                    headers,
                    statusCode: 500,
                } satisfies Electron.ProtocolResponse;
                callback(obj);
                return;
            }
        }

        if (isPartialByteRangeRequest) {
            headers["Cache-Control"] = "no-cache, no-store, must-revalidate";
            headers.Pragma = "no-cache";
            headers.Expires = "0";
        } else {
            headers["Cache-Control"] = "public,max-age=86400";
        }

        if (mediaType) {
            headers["Content-Type"] = mediaType;
            // res.type(mediaType);
        }

        headers["Accept-Ranges"] = "bytes";
        headers["X-Content-Type-Options"] = "nosniff";

        let statusCode = 200;
        if (isPartialByteRangeRequest) {
            if (partialByteEnd < 0) {
                partialByteEnd = zipStream_.length - 1;
            }
            const partialByteLength = isPartialByteRangeRequest ?
                partialByteEnd - partialByteBegin + 1 :
                zipStream_.length;
            // res.setHeader("Connection", "close");
            // res.setHeader("Transfer-Encoding", "chunked");
            headers["Content-Length"] = `${partialByteLength}`;
            const rangeHeader = `bytes ${partialByteBegin}-${partialByteEnd}/${zipStream_.length}`;
            debug("streamProtocolHandler +++> " + rangeHeader + " (( " + partialByteLength);
            headers["Content-Range"] = rangeHeader;
            statusCode = 206;
        } else {
            headers["Content-Length"] = `${zipStream_.length}`;
            debug("streamProtocolHandler ---> " + zipStream_.length);
            statusCode = 200;
        }

        if (isHead) {
            debug("streamProtocolHandler HEAD RESPONSE HEADERS: ", headers);
            const obj = {
                // NodeJS.ReadableStream
                // data: null,
                headers,
                statusCode,
            } satisfies Electron.ProtocolResponse;
            callback(obj);
            return;
        } else {
            debug("streamProtocolHandler GET RESPONSE HEADERS: ", headers);

//             console.log("PERF_TROUBLE-- HTTP PassThrough");
//             const passtream = new PassThrough({
//                 readableHighWaterMark: 16 * 16 * 1024,
//                 writableHighWaterMark: 16 * 16 * 1024,
//             });
//             passtream.on("error", (err) => {
//                 // "AbortError"
//                 // debug("------ RangeStream ERROR");
//                 console.log(`PERF_TROUBLE-- HTTP PASSTRU ***ERROR [${err.name}] ${partialByteBegin}-${partialByteEnd}/${zipStream_.length}`);
//             });
//             passtream.on("end", () => {
//                 // debug("------ RangeStream END");
//                 console.log(`PERF_TROUBLE-- HTTP PASSTRU ***END ${partialByteBegin}-${partialByteEnd}/${zipStream_.length}`);
//             });
//             passtream.on("finish", () => {
//                 // debug("------ RangeStream FINISH");
//                 console.log(`PERF_TROUBLE-- HTTP PASSTRU ***FINISH ${partialByteBegin}-${partialByteEnd}/${zipStream_.length}`);
//             });
//             passtream.on("close", () => {
//                 // debug("------ RangeStream CLOSE");
//                 console.log(`PERF_TROUBLE-- HTTP PASSTRU ***CLOSE ${partialByteBegin}-${partialByteEnd}/${zipStream_.length}`);
//             });
//             passtream.on("drain", () => {
//                 // debug("------ RangeStream DRAIN");
//                 console.log(`PERF_TROUBLE-- HTTP PASSTRU ***DRAIN ${partialByteBegin}-${partialByteEnd}/${zipStream_.length}`);
//             });
//             passtream.on("pause", () => {
//                 // debug("------ RangeStream PAUSE");
//                 console.log(`PERF_TROUBLE-- HTTP PASSTRU ***PAUSE ${partialByteBegin}-${partialByteEnd}/${zipStream_.length}`);
//             });
//             passtream.on("resume", () => {
//                 // debug("------ RangeStream RESUME");
//                 console.log(`PERF_TROUBLE-- HTTP PASSTRU ***RESUME ${partialByteBegin}-${partialByteEnd}/${zipStream_.length}`);
//             });
//             passtream.on("pipe", () => {
//                 // debug("------ RangeStream PIPE");
//                 console.log(`PERF_TROUBLE-- HTTP PASSTRU ***PIPE ${partialByteBegin}-${partialByteEnd}/${zipStream_.length}`);
//             });
//             passtream.on("unpipe", () => {
//                 // debug("------ RangeStream UNPIPE");
//                 console.log(`PERF_TROUBLE-- HTTP PASSTRU ***UNPIPE ${partialByteBegin}-${partialByteEnd}/${zipStream_.length}`);
//             });
//             // passtream.on("readable", () => {
//             //     // debug("------ RangeStream READABLE");
//             //     console.log(`PERF_TROUBLE-- HTTP PASSTRU ***READABLE ${partialByteBegin}-${partialByteEnd}/${zipStream_.length}`);
//             // });
//             passtream.on("will-destroy-because-abort", () => {
//                 // debug("------ RangeStream UNPIPE");
//                 console.log(`PERF_TROUBLE-- HTTP PASSTRU ***will-destroy-because-abort ${partialByteBegin}-${partialByteEnd}/${zipStream_.length}`);
//             });
//
//             zipStream_.stream.pipe(passtream);

            const obj = {
                // NodeJS.ReadableStream
                data: zipStream_.stream, // passtream
                headers,
                statusCode,
            } satisfies Electron.ProtocolResponse;
            callback(obj);
            return;
        }
    } else if (isMathJax || isReadiumCSS) {

        const rootPathConstraint = path.normalize(isReadiumCSS ? READIUMCSS_FILE_PATH : MATHJAX_FILE_PATH);
        const p = path.normalize(path.join(rootPathConstraint, uPathname.substr((isReadiumCSS ? readiumCssPrefix : mathJaxPrefix).length)));
        debug("streamProtocolHandler isMathJax || isReadiumCSS", p);

        if (!p.startsWith(rootPathConstraint) || !fs.existsSync(p)) {
            const err = "404 NOT FOUND: " + p;
            debug(err);
            const buff = Buffer.from("<html><body><p>Internal Server Error</p><p>" + err + "</p></body></html>");
            headers["Content-Length"] = buff.length.toString();
            const objz = {
                // NodeJS.ReadableStream
                data: bufferToStream(buff),
                headers,
                statusCode: 404,
            };
            callback(objz);
            return;
        }
        fs.readFile(p, (e, buffer) => {
            if (e) {
                const err = e + " :ERROR: " + p;
                debug(err);
                const buff = Buffer.from("<html><body><p>Internal Server Error</p><p>" + err + "</p></body></html>");
                headers["Content-Length"] = buff.length.toString();
                const objz = {
                    // NodeJS.ReadableStream
                    data: bufferToStream(buff),
                    headers,
                    statusCode: 500,
                };
                callback(objz);
                return;
            }

            const mediaType = mime.lookup(p) || "stream/octet";
            headers["Content-Type"] = mediaType;

            const checkSum = crypto.createHash("sha256");
            checkSum.update(buffer);
            const hash = checkSum.digest("hex");

            const match = req.headers["If-None-Match"];
            if (match === hash) {
                debug("streamProtocolHandler cached: " + p);
                const obj_: ProtocolResponse = {
                    // NodeJS.ReadableStream
                    // data: null,
                    headers,
                    statusCode: 304, // StatusNotModified,
                };
                callback(obj_);
                return;
            }

            headers.ETag = hash;
            // headers["Cache-Control"] = "public,max-age=86400";

            headers["Content-Length"] = buffer.length.toString();

            debug("streamProtocolHandler MATHJAX / READIUMCSS RESPONSE HEADERS: ", headers);
            const obj = {
                // NodeJS.ReadableStream
                data: bufferToStream(buffer),
                headers,
                statusCode: 200,
            } satisfies Electron.ProtocolResponse;
            callback(obj);
            return;
        });
        return;
    } else {
        const err = "NOPE :( " + uPathname;
        debug(err);
        const buff = Buffer.from("<html><body><p>Internal Server Error</p><p>" + err + "</p></body></html>");
        headers["Content-Length"] = buff.length.toString();
        const obj = {
            // NodeJS.ReadableStream
            data: bufferToStream(buff),
            headers,
            statusCode: 404,
        } satisfies Electron.ProtocolResponse;
        callback(obj);
        return;
    }
};

const transformerIFrames: TTransformFunction = async (
    _publication: R2Publication,
    link: Link,
    url: string | undefined,
    htmlStr: string,
    _sessionInfo: string | undefined,
): Promise<string> => {
    // super hacky! (guarantees that convertCustomSchemeToHttpUrl() is necessary,
    // unlike this `url` function parameter which is always HTTP as it originates
    // from the streamer/server)
    if (!_customUrlProtocolSchemeHandlerWasCalled) {
        return htmlStr;
    }

    if (!url) {
        return htmlStr;
    }

    if (htmlStr.indexOf("<iframe") < 0) {
        return htmlStr;
    }

    // let's remove the DOCTYPE (which can contain entities)

    const iHtmlStart = htmlStr.indexOf("<html");
    if (iHtmlStart < 0) {
        return htmlStr;
    }
    const iBodyStart = htmlStr.indexOf("<body");
    if (iBodyStart < 0) {
        return htmlStr;
    }
    const parseableChunk = htmlStr.substr(iHtmlStart);
    const htmlStrToParse = `<?xml version="1.0" encoding="utf-8"?>${parseableChunk}`;

    // import * as mime from "mime-types";
    let mediaType = "application/xhtml+xml"; // mime.lookup(link.Href);
    if (link && link.TypeLink) {
        mediaType = link.TypeLink;
    }

    // debug(htmlStrToParse);
    const documant = parseDOM(htmlStrToParse, mediaType);

    // debug(url);
    let urlHttp = url;
    if (!urlHttp.startsWith(READIUM2_ELECTRON_HTTP_PROTOCOL + "://")) {
        // urlHttp = convertCustomSchemeToHttpUrl(urlHttp);
        urlHttp = convertHttpUrlToCustomScheme(urlHttp);
    }
    const url_ = new URL(urlHttp);

    // const r2_GOTO = url_.searchParams.get(URL_PARAM_GOTO);
    // const r2_GOTO_DOM_RANGE = url_.searchParams.get(URL_PARAM_GOTO_DOM_RANGE);
    // const r2_REFRESH = url_.searchParams.get(URL_PARAM_REFRESH);
    const r2CSS = url_.searchParams.get(URL_PARAM_CSS);
    const r2ERS = url_.searchParams.get(URL_PARAM_EPUBREADINGSYSTEM);
    const r2DEBUG = url_.searchParams.get(URL_PARAM_DEBUG_VISUALS);
    const r2CLIPBOARDINTERCEPT = url_.searchParams.get(URL_PARAM_CLIPBOARD_INTERCEPT);
    const r2SESSIONINFO = url_.searchParams.get(URL_PARAM_SESSION_INFO);
    const r2WEBVIEWSLOT = url_.searchParams.get(URL_PARAM_WEBVIEW_SLOT);
    const r2SECONDWEBVIEW = url_.searchParams.get(URL_PARAM_SECOND_WEBVIEW);

    url_.search = "";
    url_.hash = "";
    const urlStr = url_.toString();
    // debug(urlStr);

    const patchElementSrc = (el: Element) => {
        const src = el.getAttribute("src");
        if (!src || src[0] === "/" ||
            /^http[s]?:\/\//.test(src) || src.startsWith("data://")) {
            return;
        }
        let src_ = src;
        if (src_.startsWith("./")) {
            src_ = src_.substr(2);
        }
        src_ = `${urlStr}/../${src_}`;
        const iframeUrl = new URL(src_);

        if (r2CLIPBOARDINTERCEPT) {
            iframeUrl.searchParams.append(URL_PARAM_CLIPBOARD_INTERCEPT, r2CLIPBOARDINTERCEPT);
        }
        if (r2SESSIONINFO) {
            iframeUrl.searchParams.append(URL_PARAM_SESSION_INFO, r2SESSIONINFO);
        }
        if (r2DEBUG) {
            iframeUrl.searchParams.append(URL_PARAM_DEBUG_VISUALS, r2DEBUG);
        }
        if (r2ERS) {
            iframeUrl.searchParams.append(URL_PARAM_EPUBREADINGSYSTEM, r2ERS);
        }
        if (r2CSS) {
            iframeUrl.searchParams.append(URL_PARAM_CSS, r2CSS);
        }
        if (r2WEBVIEWSLOT) {
            iframeUrl.searchParams.append(URL_PARAM_WEBVIEW_SLOT, r2WEBVIEWSLOT);
        }
        if (r2SECONDWEBVIEW) {
            iframeUrl.searchParams.append(URL_PARAM_SECOND_WEBVIEW, r2SECONDWEBVIEW);
        }

        iframeUrl.searchParams.append(URL_PARAM_IS_IFRAME, "1");
        // debug(iframeUrl.search);

        src_ = iframeUrl.toString();
        debug(`IFRAME SRC PATCH: ${src} ==> ${src_}`);
        el.setAttribute("src", src_);
    };
    const processTree = (el: Element) => {
        const elName = el.nodeName.toLowerCase();
        if (elName === "iframe") {
            patchElementSrc(el);
        } else {
            if (!el.childNodes) {
                return;
            }
            for (let i = 0; i < el.childNodes.length; i++) {
                const childNode = el.childNodes[i];
                if (childNode.nodeType === 1) { // Node.ELEMENT_NODE
                    processTree(childNode as Element);
                }
            }
        }
    };
    processTree(documant.body);

    const serialized = serializeDOM(documant);

    const prefix = htmlStr.substr(0, iHtmlStart);

    const iHtmlStart_ = serialized.indexOf("<html");
    if (iHtmlStart_ < 0) {
        return htmlStr;
    }

    const remaining = serialized.substr(iHtmlStart_);
    const newStr = `${prefix}${remaining}`;
    // debug(newStr);
    return newStr;
};

export function initSessions() {
    Transformers.instance().add(new TransformerHTML(transformerIFrames));

    protocol.registerSchemesAsPrivileged([
        // HACK!! TODO: FIXME (Electron lifecycle requires this before app.ready, and called only once!)
        // see src/main/redux/sagas/getEventChannel.ts
    // {
    //     privileges: {
    //         allowServiceWorkers: false, // Default false
    //         bypassCSP: false, // Default false
    //         corsEnabled: false, // Default false
    //         secure: false, // Default false
    //         stream: false, // Default false
    //         supportFetchAPI: false, // Default false
    //         standard: false, // Default false
    //         codeCache: false, // Default false (only works with standard=true)
    //         allowExtensions: false, // Default false
    //     },
    //     scheme: URL_PROTOCOL_STORE,
    // },
    {
        privileges: {
            allowServiceWorkers: false, // Default false
            bypassCSP: false, // Default false
            corsEnabled: true, // Default false
            secure: true, // Default false
            stream: true, // Default false
            supportFetchAPI: false, // Default false
            standard: true, // Default false
            codeCache: true, // Default false (only works with standard=true)
            allowExtensions: false, // Default false
        },
        scheme: URL_PROTOCOL_FILEX,
    },
    {
        privileges: {
            allowServiceWorkers: false, // Default false
            bypassCSP: false, // Default false
            corsEnabled: true, // Default false
            secure: false, // Default false
            stream: false, // Default false
            supportFetchAPI: false, // Default false
            standard: false, // Default false
            codeCache: false, // Default false (only works with standard=true)
            allowExtensions: false, // Default false
        },
        scheme: URL_PROTOCOL_PDFJSEXTRACT,
    },
    // {
    //     privileges: {
    //         allowServiceWorkers: false, // Default false
    //         bypassCSP: false, // Default false
    //         corsEnabled: false, // Default false
    //         secure: false, // Default false
    //         stream: false, // Default false
    //         supportFetchAPI: false, // Default false
    //         standard: false, // Default false
    //         codeCache: false, // Default false (only works with standard=true)
    //         allowExtensions: false, // Default false
    //     },
    //     scheme: URL_PROTOCOL_OPDS_MEDIA, // TODO: what about URL_PROTOCOL_OPDS?
    // },
    {
        privileges: {
            allowServiceWorkers: false,
            bypassCSP: false,
            corsEnabled: true,
            secure: true,
            stream: true,
            supportFetchAPI: true,
            standard: true, // Default false
            codeCache: false, // Default false (only works with standard=true)
            allowExtensions: false, // Default false
        },
        scheme: URL_PROTOCOL_THORIUMHTTPS,
    },
    {
        privileges: {
            allowServiceWorkers: false,
            bypassCSP: false,
            corsEnabled: true,
            secure: true,
            stream: true,
            supportFetchAPI: true,
            standard: true, // Default false
            codeCache: false, // Default false (only works with standard=true)
            allowExtensions: false, // Default false
        },
        scheme: READIUM2_ELECTRON_HTTP_PROTOCOL,
    }]);

    // const filter = { urls: ["*://*/*", URL_PROTOCOL_THORIUMHTTPS + "://*/*", READIUM2_ELECTRON_HTTP_PROTOCOL + "://*/*"] };

    // const onBeforeSendHeadersCB = (
    //     details: OnBeforeSendHeadersListenerDetails,
    //     callback: (beforeSendResponse: BeforeSendResponse) => void) => {

    //     debug("onBeforeSendHeaders");
    //     debug(details);

    //     // details.requestHeaders["User-Agent"] = "R2 Electron";

    //     if (!details.url) {
    //         callback({});
    //         return;
    //     }

    //     if (details.url.startsWith(READIUM2_ELECTRON_HTTP_PROTOCOL + "://") || details.url.startsWith(URL_PROTOCOL_THORIUMHTTPS + "://")) {
    //         debug("onBeforeSendHeaders YES");
    //         details.requestHeaders["X-Thorium-Test"] = "Header";
    //         callback({
    //             cancel: false,
    //             requestHeaders: {
    //                 ...details.requestHeaders,
    //             },
    //         });
    //     } else {
    //         debug("onBeforeSendHeaders NO");
    //         // HTTP headers passthrough
    //         // https://github.com/electron/electron/issues/23988
    //         callback({
    //             cancel: false,
    //             requestHeaders: {
    //                 ...details.requestHeaders,
    //             },
    //         });
    //     }
    // };

    // const onHeadersReceivedCB = (
    //     details: OnHeadersReceivedListenerDetails,
    //     callback: (headersReceivedResponse: HeadersReceivedResponse) => void) => {

    //     debug("onHeadersReceived");
    //     debug(details);

    //     if (!details.url) {
    //         callback({});
    //         return;
    //     }

    //     if (details.url.startsWith(READIUM2_ELECTRON_HTTP_PROTOCOL + "://") || details.url.startsWith(URL_PROTOCOL_THORIUMHTTPS + "://")) {
    //         debug("onHeadersReceived YES CSP");
    //         callback({
    //             cancel: false,
    //             responseHeaders: {
    //                 ...details.responseHeaders,
    //                 "cross-origin-resource-policy": "cross-origin",
    //                 // https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy#fetch_directives
    //                 // https://www.electronjs.org/docs/latest/tutorial/security
    //                 // https://github.com/electron/electron/blob/main/docs/tutorial/security.md#7-define-a-content-security-policy
    //                 "Content-Security-Policy":
    //                     // "default-src 'none'; style-src 'unsafe-inline'; sandbox"
    //                     `default-src 'self' 'unsafe-inline' 'unsafe-eval' data: http: https: ${READIUM2_ELECTRON_HTTP_PROTOCOL}: ${URL_PROTOCOL_THORIUMHTTPS}:`,
    //             },
    //             // statusLine
    //         });
    //     } else {
    //         debug("onHeadersReceived NO CSP");
    //         // HTTP headers passthrough
    //         // https://github.com/electron/electron/issues/23988
    //         callback({
    //             cancel: false,
    //             responseHeaders: {
    //                 ...details.responseHeaders,
    //             },
    //             // statusLine
    //         });
    //     }
    // };

    app.on("ready", () => {
        debug("app ready");

        initProtocols();

        initPermissions();

        if (session.defaultSession) {
            // session.defaultSession.webRequest.onHeadersReceived(filter, onHeadersReceivedCB);
            // session.defaultSession.webRequest.onBeforeSendHeaders(filter, onBeforeSendHeadersCB);
            // session.defaultSession.setCertificateVerifyProc(setCertificateVerifyProcCB);

            if (USE_NEW_PROTOCOL_HANDLER) {
                session.defaultSession.protocol.handle(URL_PROTOCOL_THORIUMHTTPS, streamProtocolHandler_NEW);
                session.defaultSession.protocol.handle(READIUM2_ELECTRON_HTTP_PROTOCOL, streamProtocolHandlerTunnel_NEW);
            } else {
                session.defaultSession.protocol.registerStreamProtocol(
                    URL_PROTOCOL_THORIUMHTTPS,
                    streamProtocolHandler__);
                session.defaultSession.protocol.registerStreamProtocol(
                    READIUM2_ELECTRON_HTTP_PROTOCOL,
                    streamProtocolHandlerTunnel);
            }
        }

        const webViewSession = getWebViewSession();
        if (webViewSession) {
            // webViewSession.webRequest.onHeadersReceived(filter, onHeadersReceivedCB);
            // webViewSession.webRequest.onBeforeSendHeaders(filter, onBeforeSendHeadersCB);
            // webViewSession.setCertificateVerifyProc(setCertificateVerifyProcCB);

            if (USE_NEW_PROTOCOL_HANDLER) {
                webViewSession.protocol.handle(URL_PROTOCOL_THORIUMHTTPS, streamProtocolHandler_NEW);
                webViewSession.protocol.handle(READIUM2_ELECTRON_HTTP_PROTOCOL, streamProtocolHandlerTunnel_NEW);
            } else {
                webViewSession.protocol.registerStreamProtocol(
                    URL_PROTOCOL_THORIUMHTTPS,
                    streamProtocolHandler__);
                webViewSession.protocol.registerStreamProtocol(
                    READIUM2_ELECTRON_HTTP_PROTOCOL,
                    streamProtocolHandlerTunnel);
            }
        }

        const pdfSession = session.fromPartition(SESSION_PARTITION_PDFJS, { cache: false });
        if (pdfSession) {
            // pdfSession.webRequest.onHeadersReceived(filter, onHeadersReceivedCB);
            // pdfSession.webRequest.onBeforeSendHeaders(filter, onBeforeSendHeadersCB);
            // pdfSession.setCertificateVerifyProc(setCertificateVerifyProcCB);

            if (USE_NEW_PROTOCOL_HANDLER) {
                pdfSession.protocol.handle(URL_PROTOCOL_THORIUMHTTPS, streamProtocolHandler_NEW);
                // pdfSession.protocol.handle(READIUM2_ELECTRON_HTTP_PROTOCOL, streamProtocolHandlerTunnel_NEW);
            } else {
                pdfSession.protocol.registerStreamProtocol(
                    URL_PROTOCOL_THORIUMHTTPS,
                    streamProtocolHandler__);
                // pdfSession.protocol.registerStreamProtocol(
                //     READIUM2_ELECTRON_HTTP_PROTOCOL,
                //     streamProtocolHandlerTunnel);
            }
        }

        const pdfExtractSession = session.fromPartition(SESSION_PARTITION_PDFJSEXTRACT, { cache: false });
        if (pdfExtractSession) {
            // pdfExtractSession.webRequest.onHeadersReceived(filter, onHeadersReceivedCB);
            // pdfExtractSession.webRequest.onBeforeSendHeaders(filter, onBeforeSendHeadersCB);
            // pdfExtractSession.setCertificateVerifyProc(setCertificateVerifyProcCB);

            // pdfExtractSession.webRequest.onBeforeSendHeaders((details, callback) => {
            //     debug("pdfExtractSession details.requestHeaders: ", details.url, details.resourceType, details.referrer, details.requestHeaders);
            //     callback({
            //         requestHeaders: {
            //             ...details.requestHeaders,
            //             // "Origin": "*",
            //             // "Origin": "thoriumhttps://0.0.0.0",
            //         }
            //     });
            // });
            pdfExtractSession.webRequest.onHeadersReceived((details, callback) => {
                debug("pdfExtractSession details.responseHeaders: ", details.url, details.resourceType, details.referrer, details.responseHeaders);
                callback({
                    responseHeaders: {
                        ...details.responseHeaders,
                        "Content-Security-Policy": ["default-src 'self' data: http: https: httpsr2: thoriumhttps: pdfjs-extract: 'unsafe-inline'"],
                    },
                });
            });

            if (USE_NEW_PROTOCOL_HANDLER) {
                pdfExtractSession.protocol.handle(URL_PROTOCOL_THORIUMHTTPS, streamProtocolHandler_NEW);
                // pdfExtractSession.protocol.handle(READIUM2_ELECTRON_HTTP_PROTOCOL, streamProtocolHandlerTunnel_NEW);
            } else {
                pdfExtractSession.protocol.registerStreamProtocol(
                    URL_PROTOCOL_THORIUMHTTPS,
                    streamProtocolHandler__);
                // pdfExtractSession.protocol.registerStreamProtocol(
                //     READIUM2_ELECTRON_HTTP_PROTOCOL,
                //     streamProtocolHandlerTunnel);
            }
        }

        clearSessions().then((_v) => { /* noop */ }).catch((err) => { debug(err); });
    });
}

interface IPathPublicationMap { [key: string]: R2Publication; }
const _publications: string[] = [];
const _pathPublicationMap: IPathPublicationMap = {};

export function streamerAddPublications(pubs: string[]): string[] {
    pubs.forEach((pub) => {
        if (_publications.indexOf(pub) < 0) {
            _publications.push(pub);
        }
    });

    return pubs.map((pub) => {
        const pubid = encodeURIComponent_RFC3986(Buffer.from(pub).toString("base64"));
        return `/${URL_PATH_PREFIX_PUB}/${pubid}/manifest.json`;
    });
}

export function streamerRemovePublications(pubs: string[]): string[] {
    pubs.forEach((pub) => {
        streamerUncachePublication(pub);
        const i = _publications.indexOf(pub);
        if (i >= 0) {
            _publications.splice(i, 1);
        }
    });

    return pubs.map((pub) => {
        const pubid = encodeURIComponent_RFC3986(Buffer.from(pub).toString("base64"));
        return `/${URL_PATH_PREFIX_PUB}/${pubid}/manifest.json`;
    });
}

export async function streamerLoadOrGetCachedPublication(filePath: string): Promise<R2Publication> {

    let publication = streamerCachedPublication(filePath);
    if (!publication) {

        // const fileName = path.basename(pathBase64Str);
        // const ext = path.extname(fileName).toLowerCase();

        try {
            publication = await PublicationParsePromise(filePath);
        } catch (err) {
            debug(err);
            return Promise.reject(err);
        }

        streamerCachePublication(filePath, publication);
    }
    // return Promise.resolve(publication);
    return publication;
}

export function streamerIsPublicationCached(filePath: string): boolean {
    return typeof streamerCachedPublication(filePath) !== "undefined";
}

export function streamerCachedPublication(filePath: string): R2Publication | undefined {
    return _pathPublicationMap[filePath];
}

export function streamerCachePublication(filePath: string, pub: R2Publication) {
    // TODO: implement LRU caching algorithm? Anything smarter than this will do!
    if (!streamerIsPublicationCached(filePath)) {
        _pathPublicationMap[filePath] = pub;
    }
}

export function streamerUncachePublication(filePath: string) {
    if (streamerIsPublicationCached(filePath)) {
        const pub = streamerCachedPublication(filePath);
        if (pub) {
            pub.freeDestroy();
        }
        _pathPublicationMap[filePath] = undefined;
        delete _pathPublicationMap[filePath];
    }
}

// export function streamerGetPublications(): string[] {
//     return _publications;
// }

// export function streamerUncachePublications() {
//     Object.keys(_pathPublicationMap).forEach((filePath) => {
//         streamerUncachePublication(filePath);
//     });
// }
