// ==LICENSE-BEGIN==
// Copyright 2026 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import * as React from "react";
import { FocusScope, mergeProps, Overlay, useModalOverlay, useObjectRef } from "react-aria";
import { Button, Dialog, DialogProps, DialogTrigger, DialogTriggerProps, Focusable, Modal, ModalOverlay, OverlayTriggerStateContext, Pressable, TooltipTrigger } from "react-aria-components";
import { useOverlayTriggerState } from "react-stately";
import { TKeyboardShortcut } from "readium-desktop/common/keyboard";
import { OVERLAY_Z_INDEX } from "./overlayHelpers";
import { TOOLTIP_HOVER_DELAY, ToolTippy } from "./Tooltippy";

export interface RootProps extends DialogTriggerProps {
    modal?: boolean;
    docked?: boolean;
    alert?: boolean;
    triggerless?: boolean;
}

interface DialogContextValue {
    modal: boolean;
    docked: boolean;
    alert: boolean;
    titleId: string;
    descriptionId: string;
    panelId?: string;
    overlayProps?: Omit<DialogTriggerProps, "children">;
}
const Context = React.createContext<DialogContextValue>({ modal: true, docked: false, alert: false, titleId: "", descriptionId: "" });

/** Shared dialog composition for library and reader renderers, backed by RAC. */
export function Root({ modal = true, docked = !modal, alert = false, triggerless = false, ...props }: RootProps) {
    const titleId = React.useId();
    const descriptionId = React.useId();
    const panelId = React.useId();
    const dockedState = useOverlayTriggerState(props);
    const { children, ...overlayProps } = props;
    return <Context.Provider value={{ modal, docked, alert, titleId, descriptionId, panelId, overlayProps: triggerless ? overlayProps : undefined }}>
        {docked ? <OverlayTriggerStateContext.Provider value={dockedState}>{children}</OverlayTriggerStateContext.Provider>
            : triggerless ? children : <DialogTrigger {...props} />}
    </Context.Provider>;
}

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { asChild?: boolean } & {
    label?: string;
    tooltipkeyboardShortcuts?: TKeyboardShortcut[];
    tooltipkeyboardShortcutsNames?: string[];
    tooltipkeyboardShortcutsDescriptions?: string[]; };

function buttonChild({ asChild, children, tooltipkeyboardShortcuts: _tooltipkeyboardsShortcuts, tooltipkeyboardShortcutsNames: _tooltipkeyboardShortcutsNames, tooltipkeyboardShortcutsDescriptions: _tooltipkeyboardShortcutsDescriptions, ...props }: ButtonProps) {
    if (asChild) {
        const child = React.Children.only(children) as React.ReactElement<React.ButtonHTMLAttributes<HTMLButtonElement>>;
        return React.cloneElement(child, mergeProps(child.props, props));
    }
    return <button type="button" {...props}>{children}</button>;
}

/** Use RAC's button semantics for native controls, including inside inert background dialogs. */
function DialogButton({ onPress, ...props }: ButtonProps & { onPress?: () => void }) {
    const child = buttonChild(props);
    if (child.type !== "button") {
        return <Pressable onPress={onPress}>{child}</Pressable>;
    }
    const childRef = (child as React.ReactElement & { ref?: React.Ref<HTMLButtonElement> }).ref;
    // React Aria handles Enter and Space itself, including dispatching the click callback.
    const { onClick, autoFocus, ...nativeProps } = child.props;
    return <Button ref={childRef} type={child.props.type} isDisabled={child.props.disabled}
        autoFocus={autoFocus} onPress={onPress} onClick={onClick}
        render={(buttonProps) => React.cloneElement(child, mergeProps(nativeProps, buttonProps))}>
        {child.props.children}
    </Button>;
}

export function Trigger({ label, tooltipkeyboardShortcuts, tooltipkeyboardShortcutsNames, tooltipkeyboardShortcutsDescriptions, ...props }: ButtonProps) {
    const { docked, modal, panelId } = React.useContext(Context);
    const state = React.useContext(OverlayTriggerStateContext);
    if (docked) {
        // Docked panels use native button activation for mouse, Enter and Space.
        const c = buttonChild(mergeProps(props, {
            onClick: () => state?.toggle(),
            "aria-expanded": state?.isOpen,
            "aria-haspopup": modal ? "dialog" : undefined,
            "aria-controls": state?.isOpen ? panelId : undefined,
        }));
        if (!tooltipkeyboardShortcuts?.length) {
            return c;
        }
        return (
        <TooltipTrigger delay={TOOLTIP_HOVER_DELAY} closeDelay={0} trigger="hover">
        <Focusable>
        {c}
        </Focusable>
        <ToolTippy
            immediate={tooltipkeyboardShortcuts?.length === 1}
            placement="bottom"
            label={ label }
            tooltipkeyboardShortcuts={tooltipkeyboardShortcuts}
            tooltipkeyboardShortcutsNames={tooltipkeyboardShortcutsNames}
            tooltipkeyboardShortcutsDescriptions={tooltipkeyboardShortcutsDescriptions} />
        </TooltipTrigger>
        );
    }
    const c = <DialogButton {...props} />;
    if (!tooltipkeyboardShortcuts?.length) {
        return c;
    }
    return (
    <TooltipTrigger delay={TOOLTIP_HOVER_DELAY} closeDelay={0} trigger="hover">
    {c}
    <ToolTippy
        immediate={tooltipkeyboardShortcuts?.length === 1}
        placement="bottom"
        label={ label }
        tooltipkeyboardShortcuts={tooltipkeyboardShortcuts}
        tooltipkeyboardShortcutsNames={tooltipkeyboardShortcutsNames}
        tooltipkeyboardShortcutsDescriptions={tooltipkeyboardShortcutsDescriptions} />
    </TooltipTrigger>
    );
}
Trigger.displayName = "DialogTrigger";

export function Close(props: ButtonProps) {
    const state = React.useContext(OverlayTriggerStateContext);
    return <DialogButton {...props} onPress={() => state?.close()} />;
}

interface PortalProps extends React.PropsWithChildren {
    className?: string;
    dockedTriggerRef?: React.RefObject<HTMLButtonElement>;
}

export function Portal({ children, className, dockedTriggerRef }: PortalProps) {
    const { docked, modal, alert, overlayProps } = React.useContext(Context);
    const state = React.useContext(OverlayTriggerStateContext);
    // Keep the focus scope and any open editors mounted as a dock becomes modal.
    if (docked) {
        return state?.isOpen ? <Overlay disableFocusManagement>
            <FocusScope contain={modal}
                // Docking from the full dialog removes the previously focused button.
                restoreFocus={({ defaultTarget }) => defaultTarget ?? dockedTriggerRef?.current ?? true}>
                {children}
            </FocusScope>
        </Overlay> : undefined;
    }
    return <ModalOverlay
        {...overlayProps}
        isDismissable={!alert}
        className={className ?? "thorium-dialog-overlay"}
        style={{ position: "fixed", inset: 0, zIndex: OVERLAY_Z_INDEX }}
    >
        <Modal style={{ display: "contents" }}>{children}</Modal>
    </ModalOverlay>;
}

export const Content = React.forwardRef<HTMLElement, DialogProps>((props, ref) => {
    const { alert, titleId, descriptionId } = React.useContext(Context);
    return <Dialog {...props} ref={ref} role={alert ? "alertdialog" : "dialog"}
        aria-labelledby={props["aria-labelledby"] ?? titleId}
        aria-describedby={props["aria-describedby"] ?? (alert ? descriptionId : undefined)} />;
});
Content.displayName = "DialogContent";

/** A dock covers the reader at compact sizes, but remains the same panel across resizes. */
export const DockedContent = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>((props, ref) => {
    const { modal, panelId, titleId } = React.useContext(Context);
    const state = React.useContext(OverlayTriggerStateContext);
    const panel = useObjectRef(ref);
    const [modalActive, setModalActive] = React.useState(false);
    const { modalProps, underlayProps } = useModalOverlay(
        { isDismissable: true }, { ...state, isOpen: modal && modalActive && state.isOpen }, panel,
    );
    React.useLayoutEffect(() => {
        const element = panel.current;
        if (!modal || !element) {
            setModalActive(false);
            return undefined;
        }
        const activate = () => {
            setModalActive(true);
            if (!element.contains(element.ownerDocument.activeElement)) {
                element.focus({ preventScroll: true });
            }
        };

        // A portalled popover can already own the modal layer when the window shrinks.
        // Let it release the dock and restore focus before hiding anything outside the dock.
        const hidden = "[inert], [aria-hidden=true]";
        const blocker = element.closest(hidden);
        if (!blocker) {
            activate();
            return undefined;
        }
        let frame: number | undefined;
        const observer = new MutationObserver(() => {
            if (!element.closest(hidden)) {
                observer.disconnect();
                frame = requestAnimationFrame(activate);
            }
        });
        observer.observe(blocker, { attributes: true, attributeFilter: ["inert", "aria-hidden"] });
        return () => {
            observer.disconnect();
            if (frame !== undefined) {
                cancelAnimationFrame(frame);
            }
        };
    }, [modal, panel]);

    return <div {...underlayProps}
        className={modal ? "thorium-dialog-overlay" : undefined}
        style={modal ? { position: "fixed", inset: 0, zIndex: OVERLAY_Z_INDEX } : { display: "contents" }}>
        <div {...mergeProps(props, modal && modalActive ? modalProps : {})} ref={panel} id={panelId}
            role={modal ? "dialog" : "region"} aria-modal={modal || undefined} tabIndex={props.tabIndex ?? -1}
            aria-labelledby={props["aria-labelledby"] ?? titleId} />
    </div>;
});
DockedContent.displayName = "DialogDockedContent";

type TextProps = React.HTMLAttributes<HTMLElement> & { asChild?: boolean };

export function Title({ asChild, children, ...props }: TextProps) {
    const { titleId } = React.useContext(Context);
    return asChild
        ? React.cloneElement(React.Children.only(children) as React.ReactElement, { ...props, id: titleId })
        : <h2 {...props} id={titleId}>{children}</h2>;
}

export function Description({ asChild, children, ...props }: TextProps) {
    const { descriptionId } = React.useContext(Context);
    return asChild
        ? React.cloneElement(React.Children.only(children) as React.ReactElement, { ...props, id: descriptionId })
        : <p {...props} id={descriptionId}>{children}</p>;
}

/** Put initial focus on the safe action in confirmation dialogs. */
export function Cancel(props: ButtonProps) {
    const state = React.useContext(OverlayTriggerStateContext);
    return <DialogButton {...props} autoFocus onPress={() => state?.close()} />;
}

export const Action = Close;
