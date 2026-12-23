// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import * as stylesDropDown from "readium-desktop/renderer/assets/styles/components/dropdown.scss";

import * as React from "react";
import { OVERLAY_Z_INDEX, PopoverArrow } from "readium-desktop/renderer/common/components/overlayHelpers";
import { FocusScope } from "react-aria";
import { DialogTrigger, Pressable, Popover, Dialog as PopoverDialog } from "react-aria-components";
import classNames from "classnames";

interface IBaseProps {
    button: React.ReactElement;
    label: string;
    noCollisionPadding?: boolean;
}

const Menu = (props: React.PropsWithChildren<IBaseProps>) => {

    const [triggerOpen, setTriggerOpen] = React.useState(false);
    const popover = React.useRef<HTMLDivElement>(null);
    const menu = React.useRef<HTMLDivElement>(null);
    const frame = React.useRef<number>();
    const revealCommand = React.useCallback(() => {
        cancelAnimationFrame(frame.current);
        frame.current = requestAnimationFrame(() => {
            // Focus can have moved to another command or a nested dialog.
            const active = document.activeElement;
            if (menu.current?.contains(active)) {
                active.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
            }
        });
    }, []);

    React.useLayoutEffect(() => {
        if (!triggerOpen || !popover.current || !menu.current) return undefined;
        // React Aria can resize the scrollable popover after its first command receives focus.
        const observer = new ResizeObserver(revealCommand);
        observer.observe(popover.current);
        observer.observe(menu.current);
        return () => {
            observer.disconnect();
            cancelAnimationFrame(frame.current);
        };
    }, [triggerOpen, revealCommand]);

    return (
        <DialogTrigger onOpenChange={setTriggerOpen}>
            <Pressable>
                <button type="button" aria-label={props.label} aria-haspopup="dialog"
                    className={classNames(stylesDropDown.dropdown_trigger, triggerOpen ? "popover_open" : "")}>
                    {props.button}
                </button>
            </Pressable>
            <Popover
                ref={popover}
                // Cancel can receive focus before a nested confirmation's focus scope mounts.
                shouldCloseOnInteractOutside={(element) => !element.closest("[role=\"alertdialog\"]")}
                placement="bottom end"
                offset={10}
                crossOffset={0}
                containerPadding={props.noCollisionPadding ? 0 : 12}
                className={stylesDropDown.PopoverContent}
                style={{ zIndex: OVERLAY_Z_INDEX, overflow: "auto", overscrollBehavior: "contain", maxWidth: "calc(100dvw - 24px)" }}
            >
                <PopoverDialog aria-label={props.label}>
                    <FocusScope autoFocus>
                        <div ref={menu} className={stylesDropDown.dropdown_menu} data-publication-menu="" onFocus={revealCommand}>
                            {props.children}
                        </div>
                        <PopoverArrow className={stylesDropDown.PopoverArrow} aria-hidden />
                    </FocusScope>
                </PopoverDialog>
            </Popover>
        </DialogTrigger>
    );
};

export default (Menu);
