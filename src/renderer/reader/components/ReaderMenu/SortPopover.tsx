// ==LICENSE-BEGIN==
// Copyright 2026 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import * as React from "react";
import { Button, Dialog, DialogTrigger, ListBox, Popover, type Selection } from "react-aria-components";
import * as SortIcon from "readium-desktop/renderer/assets/icons/sort-icon.svg";
import * as stylesDropDown from "readium-desktop/renderer/assets/styles/components/dropdown.scss";
import { OVERLAY_Z_INDEX, PopoverArrow } from "readium-desktop/renderer/common/components/overlayHelpers";
import { SelectItem } from "readium-desktop/renderer/common/components/Select";
import SVG from "readium-desktop/renderer/common/components/SVG";
import { useTranslator } from "readium-desktop/renderer/common/hooks/useTranslator";

interface SortPopoverProps {
    isOpen: boolean;
    onOpenChange: (open: boolean) => void;
    selectedKeys: Selection;
    onSelectionChange: (keys: Selection) => void;
    boundaryElement?: HTMLDivElement;
    buttonClass: string;
    popoverClass: string;
}

export function SortPopover({ isOpen, onOpenChange, selectedKeys, onSelectionChange, boundaryElement,
    buttonClass, popoverClass }: SortPopoverProps) {
    const [__] = useTranslator();
    const label = __("reader.annotations.sorting.sortingOptions");
    const descriptionId = React.useId();
    const choices = [
        { id: "progression", name: __("reader.annotations.sorting.progression") },
        { id: "lastCreated", name: __("reader.annotations.sorting.lastcreated") },
        { id: "lastModified", name: __("reader.annotations.sorting.lastmodified") },
    ];
    const current = choices.find(choice => selectedKeys !== "all" && selectedKeys.has(choice.id));
    return (
        <DialogTrigger isOpen={isOpen} onOpenChange={onOpenChange}>
            <Button className={buttonClass} aria-label={label} aria-describedby={descriptionId} aria-haspopup="dialog"
                render={(buttonProps) => <button {...buttonProps} title={label} />}>
                <SVG ariaHidden svg={SortIcon} />
                <span id={descriptionId} hidden>{current?.name}</span>
            </Button>
            <Popover placement="bottom end" offset={5} crossOffset={-10} containerPadding={0}
                className={popoverClass} boundaryElement={boundaryElement ?? undefined}
                style={{ zIndex: OVERLAY_Z_INDEX, maxHeight: Math.round(window.innerHeight / 2) }}>
                <Dialog aria-label={label}>
                    <PopoverArrow className={stylesDropDown.PopoverArrow} aria-hidden style={{ fill: "var(--color-gray-50)" }} />
                    <ListBox autoFocus escapeKeyBehavior="none" selectionMode="single" disallowEmptySelection
                        aria-label={label} selectedKeys={selectedKeys} onSelectionChange={onSelectionChange}>
                        {choices.map(({ id, name }) => (
                            <SelectItem key={id} id={id} style={{ marginBottom: "5px" }}>{name}</SelectItem>
                        ))}
                    </ListBox>
                </Dialog>
            </Popover>
        </DialogTrigger>
    );
}
