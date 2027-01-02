// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import type { BrowserWindow, WebContents } from "electron";
import { winIpc } from "readium-desktop/common/ipc";

const zoomPercentages = [50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400];
const appContents = new Set<WebContents>();
let zoomPercent: number | undefined;

// Only the library and reader windows participate. Publication webviews keep their own zoom.
export function registerAppZoom(win: BrowserWindow) {
    const contents = win.webContents;
    appContents.add(contents);
    contents.once("destroyed", () => appContents.delete(contents));
    contents.on("did-finish-load", () => {
        if (zoomPercent !== undefined) {
            contents.setZoomFactor(zoomPercent / 100);
        }
    });

    contents.ipc.on(winIpc.APP_ZOOM_CHANNEL, (event, command: winIpc.AppZoomCommand) => {
        if (event.senderFrame !== contents.mainFrame) {
            return;
        }
        const current = zoomPercent ?? Math.round(contents.getZoomFactor() * 100);
        const next = command === "AppZoomIn" ? zoomPercentages.find(value => value > current) :
            command === "AppZoomOut" ? zoomPercentages.findLast(value => value < current) :
            command === "AppZoomReset" ? 100 : undefined;
        if (next === undefined) {
            return;
        }
        zoomPercent = next;
        for (const target of appContents) {
            target.setZoomFactor(next / 100);
        }
    });
}
