// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import * as disableKeyboardShortcutsTooltips from "./disableKeyboardShortcutsTooltips";

import * as disableGoogleAnalyticsTelemetry from "./disableGoogleAnalyticsTelemetry";
import * as disableHttpProxy from "./disableHttpProxy";
import * as enableAPIAPP from "./enableAPIAPP";
import * as keepLibraryWindowInBackgroundOnReaderClose from "./keepLibraryWindowInBackgroundOnReaderClose";
import * as keepLibraryWindowInBackgroundOnReaderOpen from "./keepLibraryWindowInBackgroundOnReaderOpen";
import * as lcpAutoDeleteExpiredPublications from "./lcpAutoDeleteExpiredPublications";
import * as lcpAutoDeleteExpiredPublicationsForced from "./lcpAutoDeleteExpiredPublicationsForced";
import * as libraryView from "./libraryView";
import * as minimizeLibraryToTray from "./minimizeLibraryToTray";
import * as oneReaderWindowPerPublication from "./oneReaderWindowPerPublication";

export {
    disableGoogleAnalyticsTelemetry, disableHttpProxy, disableKeyboardShortcutsTooltips, enableAPIAPP,
    keepLibraryWindowInBackgroundOnReaderClose,
    keepLibraryWindowInBackgroundOnReaderOpen, lcpAutoDeleteExpiredPublications,
    lcpAutoDeleteExpiredPublicationsForced, libraryView, minimizeLibraryToTray,
    oneReaderWindowPerPublication,
};

