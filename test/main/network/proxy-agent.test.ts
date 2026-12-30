// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import { afterEach, describe, expect, it, jest } from "@jest/globals";
import { ProxyAgent, setHttpProxyEnabled } from "readium-desktop/main/network/proxy-agent";

afterEach(() => {
    setHttpProxyEnabled(true);
});

describe("ProxyAgent runtime toggle", () => {
    it("uses the direct agent while disabled and proxies again after re-enabling", async () => {
        const getProxyForUrl = jest.fn(async (): Promise<string> => "http://127.0.0.1:8888");
        const proxyAgent = new ProxyAgent({ getProxyForUrl });
        const req = {
            getHeader: (): undefined => undefined,
            path: "/test",
        } as any;
        const opts = { secureEndpoint: false } as any;

        setHttpProxyEnabled(false);
        expect(await proxyAgent.connect(req, opts)).toBe(proxyAgent.httpAgent);
        expect(getProxyForUrl).not.toHaveBeenCalled();

        setHttpProxyEnabled(true);
        const proxiedAgent = await proxyAgent.connect(req, opts);
        expect(getProxyForUrl).toHaveBeenCalledTimes(1);
        expect(proxiedAgent).not.toBe(proxyAgent.httpAgent);

        proxyAgent.destroy();
    });
});
