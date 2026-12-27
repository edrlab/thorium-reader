import * as React from "react";

// React Aria normally restores focus on the next frame. A rapid reopen can
// otherwise capture the document body as the trigger for the next dismissal.
export function useDialogFocusReturn(open: boolean) {
    const trigger = React.useRef<HTMLButtonElement>(null);
    const wasOpen = React.useRef(false);
    React.useLayoutEffect(() => {
        const button = trigger.current;
        if (wasOpen.current && !open && button?.isConnected &&
            button.ownerDocument.activeElement === button.ownerDocument.body) {
            button.focus({ preventScroll: true });
        }
        wasOpen.current = open;
    }, [open]);
    return trigger;
}
