// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import debug_ from "debug";
import { Transform } from "node:stream";

const debug = debug_("r2:utils#stream/RangeStream");

// let _id = 0;

export class RangeStream extends Transform {
    private bytesReceived: number;
    private finished: boolean;
    private isClosed: boolean;
    private doneCallback: undefined | (() => void);

    // private _perfStart: number;
    // public _ID: number;

    constructor(readonly streamBegin: number, readonly streamEnd: number, readonly streamLength: number, doneCallback?: () => void) {
        super({
            // highWaterMark: streamLength > (1024 * 1024) ? (1024 * 1024) : 65536,
            // readableHighWaterMark: 16 * 16 * 1024, // 65536, // streamLength > (1024 * 1024) ? (1024 * 1024) : 65536,
            // writableHighWaterMark: 16 * 16 * 1024, // 65536, // streamLength > (1024 * 1024) ? (1024 * 1024) : 65536,
        });
        // this._ID = ++_id;
        // console.log(`PERF_TROUBLE-- ${this._ID} CONSTR RANGE STREAM watermark: ${this.readableHighWaterMark} / ${this.writableHighWaterMark} (${streamBegin} - ${streamEnd} (${streamEnd - streamBegin}) / ${streamLength})`);

        // this._perfStart = performance.now();

        this.bytesReceived = 0;
        this.finished = false;
        this.isClosed = false;
        this.doneCallback = doneCallback;

        this.on("error", (err) => {
             // "AbortError"
            debug("------ RangeStream ERROR", err.name);
            // console.log(`PERF_TROUBLE-- ${this._ID} ***ERROR [${err.name}] ${streamBegin}-${streamEnd} (${streamEnd - streamBegin})/${streamLength}`);
        });
        // this.on("end", () => {
        //     // debug("------ RangeStream END");
        //     console.log(`PERF_TROUBLE-- ${this._ID} ***END ${streamBegin}-${streamEnd} (${streamEnd - streamBegin})/${streamLength}`);
        // });
        // this.on("finish", () => {
        //     // debug("------ RangeStream FINISH");
        //     console.log(`PERF_TROUBLE-- ${this._ID} ***FINISH ${streamBegin}-${streamEnd} (${streamEnd - streamBegin})/${streamLength}`);
        // });
        // this.on("close", () => {
        //     // debug("------ RangeStream CLOSE");
        //     console.log(`PERF_TROUBLE-- ${this._ID} ***CLOSE ${streamBegin}-${streamEnd} (${streamEnd - streamBegin})/${streamLength}`);
        // });
        // this.on("drain", () => {
        //     // debug("------ RangeStream DRAIN");
        //     console.log(`PERF_TROUBLE-- ${this._ID} ***DRAIN ${streamBegin}-${streamEnd} (${streamEnd - streamBegin})/${streamLength}`);
        // });
        // this.on("pause", () => {
        //     // debug("------ RangeStream PAUSE");
        //     console.log(`PERF_TROUBLE-- ${this._ID} ***PAUSE ${streamBegin}-${streamEnd} (${streamEnd - streamBegin})/${streamLength}`);
        // });
        // this.on("resume", () => {
        //     // debug("------ RangeStream RESUME");
        //     console.log(`PERF_TROUBLE-- ${this._ID} ***RESUME ${streamBegin}-${streamEnd} (${streamEnd - streamBegin})/${streamLength}`);
        // });
        // this.on("pipe", () => {
        //     // debug("------ RangeStream PIPE");
        //     console.log(`PERF_TROUBLE-- ${this._ID} ***PIPE ${streamBegin}-${streamEnd} (${streamEnd - streamBegin})/${streamLength}`);
        // });
        // this.on("unpipe", () => {
        //     // debug("------ RangeStream UNPIPE");
        //     console.log(`PERF_TROUBLE-- ${this._ID} ***UNPIPE ${streamBegin}-${streamEnd} (${streamEnd - streamBegin})/${streamLength}`);
        // });
        // // this.on("readable", () => {
        // //     // debug("------ RangeStream READABLE");
        // //     console.log(`PERF_TROUBLE-- ${this._ID} ***READABLE ${streamBegin}-${streamEnd} (${streamEnd - streamBegin})/${streamLength}`);
        // // });
    }

    public _flush(callback: () => void): void {
        // debug("FLUSH");
        // console.log(`PERF_TROUBLE-- ${this._ID} ***FLUSH ${this.streamBegin}-${this.streamEnd} (${this.streamEnd - this.streamBegin})/${this.streamLength}`);
        callback();
    }

    public _transform(chunk: Buffer, _encoding: string, callback: () => void): void {
        this.bytesReceived += chunk.length;
        // debug(`_transform bytesReceived ${this.bytesReceived}`);

        if (this.finished) {
            if (!this.isClosed) {
                debug("RangeStream _transform ???? CLOSING...");
                this.isClosed = true;
                this.push(null);
            } else {
                debug("RangeStream _transform ???? STILL PIPE CALLING _transform ??!");
                this.end();
            }
        } else {
            if (this.bytesReceived > this.streamBegin) {
                // const _perfEnd = performance.now();
                // console.log(`PERF_TROUBLE-- ${this._ID} REACHED RANGE STREAM perf: ${(_perfEnd - this._perfStart).toFixed(3)} ms (BEGIN: ${this.streamBegin} END: ${this.streamEnd} LENGTH: ${this.streamLength}) chunk.length ${chunk.length} bytesReceived ${this.bytesReceived}`);

                let chunkBegin = 0;
                let chunkEnd = chunk.length - 1;

                chunkBegin = this.streamBegin - (this.bytesReceived - chunk.length);
                if (chunkBegin < 0) {
                    chunkBegin = 0;
                }

                if (this.bytesReceived > this.streamEnd) {
                    this.finished = true;
                    chunkEnd = chunk.length - (this.bytesReceived - this.streamEnd);
                }
                // console.log(`CHUNK: ${chunkBegin}-${chunkEnd}/${chunk.length}`);
                this.push(chunk.slice(chunkBegin, chunkEnd + 1));

                if (this.finished) {
                    // debug("FINISHING...");
                    // console.log(`PERF_TROUBLE-- ${this._ID} FINISHING`);
                    this.isClosed = true;
                    this.push(null);
                    this.end();
                    if (this.doneCallback) {
                        this.doneCallback();
                    }
                }
            } else {
                // console.log(`PERF_TROUBLE-- ${this._ID} SKIP chunk.length ${chunk.length} bytesReceived ${this.bytesReceived}`);
                // NOOP
                // no call to this.push(), we skip the entire current chunk buffer
            }
        }

        callback();
    }
}
