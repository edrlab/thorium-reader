// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import * as stylesAlertModals from "readium-desktop/renderer/assets/styles/components/alert.modals.scss";
import * as stylesButtons from "readium-desktop/renderer/assets/styles/components/buttons.scss";

import * as React from "react";
import { PublicationView } from "readium-desktop/common/views/publication";
import { useTranslator } from "readium-desktop/renderer/common/hooks/useTranslator";
import { useApi } from "readium-desktop/renderer/common/hooks/useApi";
import * as AlertDialog from "readium-desktop/renderer/common/components/AlertDialog";
import { useDispatch } from "readium-desktop/renderer/common/hooks/useDispatch";
import { dialogActions } from "readium-desktop/common/redux/actions";
import SVG from "../../../common/components/SVG";
import * as Trash from "readium-desktop/renderer/assets/icons/trash-icon.svg";
import { URL_PROTOCOL_THORIUMHTTPS, URL_HOST_COMMON, URL_PARAM_PUBNOTES_PRESENCE, URL_PATH_PREFIX_PUBNOTES } from "readium-desktop/common/streamerProtocol";

const DeletePublicationConfirm = ({ publicationView, trigger, ...dialogProps }:
    { publicationView: PublicationView, trigger: React.ReactNode } & AlertDialog.AlertDialogProps) => {
    const [_, remove] = useApi(undefined, "publication/delete");
    const dispatch = useDispatch();

    return (
        <AlertDialog.Root key={publicationView.identifier} {...dialogProps}>
            <AlertDialog.Trigger asChild>
                {trigger}
            </AlertDialog.Trigger>
            <AlertDialog.Portal className={stylesAlertModals.AlertDialogOverlay}>
                <Confirmation publicationView={publicationView} onDelete={() => {
                    dispatch(dialogActions.closeRequest.build());
                    remove(publicationView.identifier);
                }} />
            </AlertDialog.Portal>
        </AlertDialog.Root>
    );

};

// Mount the check with the alert so cancelling and reopening always reads the latest notes.
function Confirmation({ publicationView, onDelete }: { publicationView: PublicationView, onDelete: () => void }) {
    const [__] = useTranslator();
    const [notes, setNotes] = React.useState<"loading" | "empty" | "present" | "failed">("loading");
    const cancel = React.useRef<HTMLButtonElement>(null);
    const statusId = React.useId();
    const confirmed = React.useRef(false);
    const canDelete = notes === "empty" || notes === "present";

    React.useEffect(() => {
        const url = `${URL_PROTOCOL_THORIUMHTTPS}://${URL_HOST_COMMON}/${URL_PATH_PREFIX_PUBNOTES}/${publicationView.identifier}`;
        let controller: AbortController;
        // A fast lookup can resolve before the new modal enters the accessibility tree.
        // Give its live region time to register before publishing the destructive warning.
        let warningTimer: number;
        const warningReady = new Promise<void>((resolve) => {
            warningTimer = window.setTimeout(resolve, 600);
        });
        const checkNotes = async () => {
            controller?.abort();
            controller = new AbortController();
            const { signal } = controller;
            setNotes("loading");
            try {
                const response = await fetch(`${url}?${URL_PARAM_PUBNOTES_PRESENCE}`, { signal });
                const data = response.ok ? await response.json() : undefined;
                if (data === true) await warningReady;
                if (!signal.aborted) {
                    setNotes(typeof data !== "boolean" ? "failed" : data ? "present" : "empty");
                }
            } catch {
                if (!signal.aborted) setNotes("failed");
            }
        };
        // A reader in another window may have saved the first note while this alert was open.
        const onFocus = () => {
            cancel.current?.focus();
            void checkNotes();
        };
        void checkNotes();
        window.addEventListener("focus", onFocus);
        return () => {
            window.clearTimeout(warningTimer);
            window.removeEventListener("focus", onFocus);
            controller.abort();
        };
    }, [publicationView.identifier]);

    const removeAction = () => {
        // A second virtual click can arrive before React unmounts the confirmation.
        if (!canDelete || confirmed.current) return;
        confirmed.current = true;
        onDelete();
    };

    return (
        <AlertDialog.Content className={stylesAlertModals.AlertDialogContent} aria-details={statusId}>
            <AlertDialog.Title className={stylesAlertModals.AlertDialogTitle}>{__("dialog.deletePublication")}</AlertDialog.Title>
            <AlertDialog.Description className={stylesAlertModals.AlertDialogDescription}>
                {publicationView.documentTitle}
            </AlertDialog.Description>
            {/* Keep the asynchronous warning out of the dialog description so it is spoken only once. */}
            <div id={statusId} role="status" aria-atomic="true" style={{ fontSize: "14px", color: "var(--color-error-text)" }}>
                {notes === "loading" && __("accessibility.loading")}
                {notes === "present" && __("dialog.deletePublicationWithNotes")}
                {notes === "failed" && __("message.notifications.deleteFailed")}
            </div>
            <div className={stylesAlertModals.AlertDialogButtonContainer}>
                <AlertDialog.Cancel asChild>
                    <button ref={cancel} className={stylesButtons.button_secondary_blue}>{__("dialog.cancel")}</button>
                </AlertDialog.Cancel>
                <AlertDialog.Action asChild>
                    <button className={stylesButtons.button_primary_blue} disabled={!canDelete} onClick={removeAction} type="button">
                        <SVG ariaHidden svg={Trash} />
                        {__("dialog.yes")}
                    </button>
                </AlertDialog.Action>
            </div>
        </AlertDialog.Content>
    );
}

export default DeletePublicationConfirm;
