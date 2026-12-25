// ==LICENSE-BEGIN==
// Copyright 2026 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import * as React from "react";
import { Button, Dialog, DialogTrigger, Popover } from "react-aria-components";
import * as DeleteIcon from "readium-desktop/renderer/assets/icons/trash-icon.svg";
import * as stylesDropDown from "readium-desktop/renderer/assets/styles/components/dropdown.scss";
import * as stylesPopoverDialog from "readium-desktop/renderer/assets/styles/components/popoverDialog.scss";
import { OVERLAY_Z_INDEX, PopoverArrow } from "readium-desktop/renderer/common/components/overlayHelpers";
import SVG from "readium-desktop/renderer/common/components/SVG";
import { useTranslator } from "readium-desktop/renderer/common/hooks/useTranslator";

export const DeleteNoteDialog: React.FC<{ noteId: string; onDelete: () => void }> = ({ noteId, onDelete }) => {
    const [__] = useTranslator();
    const label = __("reader.marks.delete");
    const trigger = React.useRef<HTMLButtonElement>();

    const confirm = () => {
        const row = trigger.current?.closest("li");
        const panel = row?.closest<HTMLElement>("[role=tabpanel], [role=region]");
        const adjacent = row?.nextElementSibling ?? row?.previousElementSibling;
        onDelete();
        // The trigger no longer exists when the popover restores focus.
        requestAnimationFrame(() => {
            if (!panel?.isConnected || panel.contains(document.activeElement)) {
                return;
            }
            const next = adjacent?.isConnected && adjacent.querySelector<HTMLButtonElement>("button:enabled");
            (next || panel.querySelector<HTMLButtonElement>("button:enabled") || panel).focus();
        });
    };

    return (
        <DialogTrigger>
            <Button ref={trigger} aria-haspopup="dialog" aria-label={label} aria-describedby={noteId}
                render={props => <button {...props} title={label} />}>
                <SVG ariaHidden svg={DeleteIcon} />
            </Button>
            <Popover placement="bottom" offset={5} crossOffset={-10}
                className={stylesPopoverDialog.delete_item} style={{ zIndex: OVERLAY_Z_INDEX }}>
                <Dialog aria-label={label} aria-describedby={noteId}>
                    <Button slot="close" autoFocus>{__("dialog.cancel")}</Button>
                    <Button slot="close" onPress={confirm}>
                        <SVG ariaHidden svg={DeleteIcon} />
                        {label}
                    </Button>
                </Dialog>
                <PopoverArrow className={stylesDropDown.PopoverArrow} aria-hidden />
            </Popover>
        </DialogTrigger>
    );
};
