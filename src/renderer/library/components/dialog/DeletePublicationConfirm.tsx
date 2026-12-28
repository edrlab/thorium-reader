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

type Props = { publicationView: PublicationView, trigger: React.ReactNode };
type Notes = "closed" | "checking" | "refreshing" | "empty" | "present" | "failed";

export default function DeletePublicationConfirm(props: Props) {
    const [_, remove] = useApi(undefined, "publication/delete");
    const dispatch = useDispatch();
    return <Confirmation key={props.publicationView.identifier} {...props} onDelete={() => {
        dispatch(dialogActions.closeRequest.build());
        remove(props.publicationView.identifier);
    }} />;
}

function Confirmation({ publicationView, trigger, onDelete }: Props & { onDelete: () => void }) {
    const [__] = useTranslator();
    const [notes, setNotes] = React.useState<Notes>("closed");
    const [announceUpdate, setAnnounceUpdate] = React.useState(false);
    const request = React.useRef<AbortController>();
    const cancel = React.useRef<HTMLButtonElement>(null);
    const confirmed = React.useRef(false);
    const open = notes !== "closed" && notes !== "checking";
    const canDelete = notes === "empty" || notes === "present";
    const { identifier } = publicationView;

    const checkNotes = React.useCallback(async (refresh: boolean) => {
        request.current?.abort();
        request.current = new AbortController();
        const { signal } = request.current;
        setAnnounceUpdate(refresh);
        if (refresh) cancel.current?.focus();
        setNotes(refresh ? "refreshing" : "checking");
        try {
            const url = `${URL_PROTOCOL_THORIUMHTTPS}://${URL_HOST_COMMON}/${URL_PATH_PREFIX_PUBNOTES}/${identifier}`;
            const response = await fetch(`${url}?${URL_PARAM_PUBNOTES_PRESENCE}`, { signal });
            const data = response.ok ? await response.json() : undefined;
            if (!signal.aborted) {
                setNotes(typeof data !== "boolean" ? "failed" : data ? "present" : "empty");
            }
        } catch {
            if (!signal.aborted) setNotes("failed");
        }
    }, [identifier]);

    React.useEffect(() => () => request.current?.abort(), []);

    React.useEffect(() => {
        if (!open) return undefined;
        // A reader in another window may have saved the first note.
        const onFocus = () => { void checkNotes(true); };
        window.addEventListener("focus", onFocus);
        return () => window.removeEventListener("focus", onFocus);
    }, [open, checkNotes]);

    const close = () => {
        request.current?.abort();
        setNotes("closed");
    };

    const removeAction = () => {
        if (!canDelete || confirmed.current) return;
        confirmed.current = true;
        onDelete();
    };

    return (
        <AlertDialog.Root isOpen={open} onOpenChange={(next) => {
            if (!next) {
                close();
            } else if (notes === "closed") {
                confirmed.current = false;
                void checkNotes(false);
            }
        }}>
            <AlertDialog.Trigger asChild
                aria-busy={notes === "checking"}
                onBlur={() => { if (notes === "checking") close(); }}
                onKeyDown={(event) => {
                    if (notes === "checking" && event.key === "Escape") {
                        event.stopPropagation();
                        close();
                    }
                }}>
                {trigger}
            </AlertDialog.Trigger>
            {notes === "checking" && <span role="status">{__("accessibility.loading")}</span>}
            <AlertDialog.Portal className={stylesAlertModals.AlertDialogOverlay}>
                <AlertDialog.Content className={stylesAlertModals.AlertDialogContent}>
                    <AlertDialog.Title className={stylesAlertModals.AlertDialogTitle}>{__("dialog.deletePublication")}</AlertDialog.Title>
                    <AlertDialog.Description className={stylesAlertModals.AlertDialogDescription}>
                        {publicationView.documentTitle}{" "}
                        <span aria-live={announceUpdate ? "polite" : undefined} style={{ display: "block", color: "var(--color-error-text)" }}>
                            {notes === "refreshing" && __("accessibility.loading")}
                            {notes === "present" && __("dialog.deletePublicationWithNotes")}
                            {notes === "failed" && __("message.notifications.deleteFailed")}
                        </span>
                    </AlertDialog.Description>
                    <div className={stylesAlertModals.AlertDialogButtonContainer}>
                        <AlertDialog.Cancel asChild>
                            <button ref={cancel} className={stylesButtons.button_secondary_blue}>{__("dialog.cancel")}</button>
                        </AlertDialog.Cancel>
                        {notes === "failed" && <button type="button" className={stylesButtons.button_secondary_blue}
                            onClick={() => { void checkNotes(true); }}>
                            {__("catalog.opds.auth.retry")}
                        </button>}
                        <AlertDialog.Action asChild>
                            <button className={stylesButtons.button_primary_blue} disabled={!canDelete} onClick={removeAction} type="button">
                                <SVG ariaHidden svg={Trash} />
                                {__("dialog.yes")}
                            </button>
                        </AlertDialog.Action>
                    </div>
                </AlertDialog.Content>
            </AlertDialog.Portal>
        </AlertDialog.Root>
    );
}
