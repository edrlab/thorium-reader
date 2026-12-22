// ==LICENSE-BEGIN==
// Copyright 2026 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import * as React from "react";
import type { I18nFunction } from "readium-desktop/common/services/translator";
import * as stylesAlertModals from "readium-desktop/renderer/assets/styles/components/alert.modals.scss";
import * as stylesButtons from "readium-desktop/renderer/assets/styles/components/buttons.scss";
import * as AlertDialog from "readium-desktop/renderer/common/components/AlertDialog";

export function MissingPublicationDialog({ __, title, titleLang }: {
    __: I18nFunction;
    title: string;
    titleLang?: string;
}) {
    return (
        <AlertDialog.Portal className={stylesAlertModals.AlertDialogOverlay}>
            <AlertDialog.Content className={stylesAlertModals.AlertDialogContent}>
                <AlertDialog.Title className={stylesAlertModals.AlertDialogTitle}>
                    {__("catalog.missing")}
                </AlertDialog.Title>
                <AlertDialog.Description className={stylesAlertModals.AlertDialogDescription}>
                    <bdi lang={titleLang || undefined}>{title}</bdi>
                    <br />
                    {__("catalog.missingUnavailableDescription")}
                </AlertDialog.Description>
                <div className={stylesAlertModals.AlertDialogButtonContainer}>
                    <AlertDialog.Cancel asChild>
                        <button className={stylesButtons.button_secondary_blue} type="button">
                            {__("dialog.cancel")}
                        </button>
                    </AlertDialog.Cancel>
                </div>
            </AlertDialog.Content>
        </AlertDialog.Portal>
    );
}
