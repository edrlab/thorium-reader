// ==LICENSE-BEGIN==
// Copyright 2026 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import * as React from "react";
import { Button } from "react-aria-components";
import type { IAnnotationEditorState } from "readium-desktop/common/redux/states/renderer/annotation";
import type { IReaderRootState } from "readium-desktop/common/redux/states/renderer/readerRootState";
import * as styles from "readium-desktop/renderer/assets/styles/components/annotations.scss";
import * as buttons from "readium-desktop/renderer/assets/styles/components/buttons.scss";
import { useDispatch } from "readium-desktop/renderer/common/hooks/useDispatch";
import { useSelector } from "readium-desktop/renderer/common/hooks/useSelector";
import { useTranslator } from "readium-desktop/renderer/common/hooks/useTranslator";
import { readerLocalActionAnnotations as annotations } from "../redux/actions";

function FailedAnnotation({ draft, attemptId, reason }: IAnnotationEditorState["failedSaves"][string]) {
    const [__] = useTranslator();
    const dispatch = useDispatch();
    const descriptionId = React.useId();
    const alert = React.useRef<HTMLDivElement>(null);
    const { transactionId, quote, fields } = draft;

    React.useLayoutEffect(() => {
        const element = alert.current;
        return () => {
            if (element.contains(document.activeElement)) {
                const editor = element.closest("[role=dialog]")?.querySelector<HTMLTextAreaElement>("textarea[name=addNote]");
                (editor ?? document.getElementById("annotationButton") ?? document.getElementById("main-content"))?.focus();
            }
        };
    }, []);

    return (
        <div ref={alert} role="alert">
            <strong>{reason === "unconfirmed" ? __("reader.annotations.recovery.unconfirmed") :
                reason === "conflict" ? __("reader.annotations.recovery.conflict") :
                    __("reader.annotations.recovery.failed")}</strong>
            <div id={descriptionId}>
                <q dir="auto">{quote.length > 200 ? `${quote.slice(0, 200)}…` : quote}</q>
                {fields.textualValue && <div dir="auto">{fields.textualValue}</div>}
            </div>
            <div className={styles.annotation_form_textarea_buttons}>
                <Button className={buttons.button_primary_blue} aria-describedby={descriptionId}
                    onPress={() => dispatch(annotations.retryRequested(transactionId, attemptId))}>
                    {__("reader.annotations.recovery.retry")}
                </Button>
                <Button className={buttons.button_secondary_blue} aria-describedby={descriptionId}
                    onPress={() => dispatch(annotations.discarded(transactionId, attemptId))}>
                    {__("reader.annotations.recovery.discard")}
                </Button>
            </div>
        </div>
    );
}

export function AnnotationRecovery({ inEditor = false, zenMode = false }: { inEditor?: boolean; zenMode?: boolean }) {
    // The editor is modal. Keep recovery actions in its focus scope while it is open.
    const failed = useSelector((state: IReaderRootState) => {
        const editorOpen = !zenMode && !!state.annotation.draft;
        return editorOpen === inEditor ? state.annotation.failedSaves : undefined;
    });
    const saves = Object.values(failed ?? {});
    if (!saves.length) return null;
    return (
        <div className={inEditor ? styles.annotation_recovery : styles.annotation_recovery_overlay}>
            {saves.map(save => <FailedAnnotation key={save.attemptId} {...save} />)}
        </div>
    );
}
