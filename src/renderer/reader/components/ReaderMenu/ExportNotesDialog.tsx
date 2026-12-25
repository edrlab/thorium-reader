// ==LICENSE-BEGIN==
// Copyright 2026 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import * as React from "react";
import { FocusScope } from "react-aria";
import { Button, Dialog, DialogTrigger, Popover } from "react-aria-components";
import type { Task } from "redux-saga";
import { convertMultiLangStringToString } from "readium-desktop/common/language-string";
import type { INoteState } from "readium-desktop/common/redux/states/renderer/note";
import type { IReaderRootState } from "readium-desktop/common/redux/states/renderer/readerRootState";
import type { PublicationView } from "readium-desktop/common/views/publication";
import * as SaveIcon from "readium-desktop/renderer/assets/icons/export-icon.svg";
import * as stylesAnnotations from "readium-desktop/renderer/assets/styles/components/annotations.scss";
import * as stylesBookmarks from "readium-desktop/renderer/assets/styles/components/bookmarks.scss";
import * as stylesButtons from "readium-desktop/renderer/assets/styles/components/buttons.scss";
import * as stylesDropDown from "readium-desktop/renderer/assets/styles/components/dropdown.scss";
import * as stylesInputs from "readium-desktop/renderer/assets/styles/components/inputs.scss";
import { OVERLAY_Z_INDEX, PopoverArrow } from "readium-desktop/renderer/common/components/overlayHelpers";
import SVG from "readium-desktop/renderer/common/components/SVG";
import { useSelector } from "readium-desktop/renderer/common/hooks/useSelector";
import { useDialogFocusReturn } from "readium-desktop/renderer/common/hooks/useDialogFocusReturn";
import { useTranslator } from "readium-desktop/renderer/common/hooks/useTranslator";
import { exportAnnotationSet } from "readium-desktop/renderer/common/redux/sagas/readiumAnnotation/export";
import { getSaga } from "../../createStore";

interface IProps {
    group: "annotation" | "bookmark";
    notes: INoteState[];
    publicationView: PublicationView;
    popoverBoundary: HTMLDivElement;
}

export const ExportNotesDialog: React.FC<IProps> = ({ group, notes, publicationView, popoverBoundary }) => {
    const [__] = useTranslator();
    const locale = useSelector((state: IReaderRootState) => state.i18n.locale);
    const bookmarks = group === "bookmark";
    const label = `${__("catalog.exportAnnotation")} (${bookmarks ? __("reader.marks.bookmarks") : __("reader.marks.annotations")})`;
    const defaultTitle = convertMultiLangStringToString(publicationView.publicationTitle, locale) ||
        (bookmarks ? "thorium-notes_bookmarks" : "thorium-notes_annotations");
    const descriptionId = React.useId();
    const titleId = React.useId();
    const formatId = React.useId();
    const [pending, setPending] = React.useState<{ task: Task, title: string }>();
    const [failures, setFailures] = React.useState(0);
    const [open, setOpen] = React.useState(false);
    const trigger = useDialogFocusReturn(open);

    React.useEffect(() => () => {
        if (pending?.task.isRunning()) {
            pending.task.cancel();
        }
    }, [pending]);

    return (
        <DialogTrigger isOpen={open} onOpenChange={(next) => {
            setOpen(next);
            setPending(undefined);
            setFailures(0);
        }}>
            <Button
                ref={trigger}
                isDisabled={!notes.length}
                aria-haspopup="dialog"
                aria-label={label}
                className={bookmarks ? stylesBookmarks.bookmarks_filter_trigger_button : stylesAnnotations.annotations_filter_trigger_button}
                render={(props) => <button {...props} title={label} />}
            >
                <SVG svg={SaveIcon} ariaHidden />
            </Button>
            <Popover
                placement="bottom end"
                offset={5}
                crossOffset={-10}
                containerPadding={0}
                className={bookmarks ? stylesBookmarks.bookmarks_sorting_container : stylesAnnotations.annotations_sorting_container}
                style={{ zIndex: OVERLAY_Z_INDEX, padding: "15px 0", overflowY: "auto" }}
                boundaryElement={popoverBoundary ?? undefined}
            >
                <PopoverArrow className={stylesDropDown.PopoverArrow} style={{ fill: "var(--color-gray-50)" }} />
                <Dialog aria-label={label} aria-describedby={descriptionId}>
                    {({ close }) => (
                        <FocusScope autoFocus>
                            <form
                                className={bookmarks ? stylesBookmarks.bookmarksTitle_form_container : stylesAnnotations.annotationsTitle_form_container}
                                onSubmit={(event) => {
                                    event.preventDefault();
                                    if (pending || !notes.length) {
                                        return;
                                    }
                                    const data = new FormData(event.currentTarget);
                                    const title = data.get("annotationsTitle")?.toString().trim() || defaultTitle;
                                    const format = data.get("file_type") === "html" ? "html" : "annotation";
                                    const onFailure = () => {
                                        setPending(undefined);
                                        setFailures(count => count + 1);
                                    };
                                    try {
                                        const task = getSaga().run(exportAnnotationSet, notes, publicationView, title, format);
                                        setPending({ task, title });
                                        task.toPromise().then((result) => {
                                            if (task.isCancelled()) return;
                                            if (result === "interrupted") {
                                                onFailure();
                                            } else {
                                                close();
                                            }
                                        }).catch(onFailure);
                                    } catch {
                                        onFailure();
                                    }
                                }}
                            >
                                <p id={descriptionId} style={{ overflowWrap: "anywhere" }}>
                                    {!pending && __("reader.annotations.annotationsExport.description")}
                                    <span role="status">{pending && __("message.download.startedWithTitle", { title: pending.title })}</span>
                                </p>
                                <div className={stylesInputs.form_group}>
                                    <label htmlFor={titleId}>{__("reader.annotations.annotationsExport.title")}</label>
                                    <input id={titleId} type="text" name="annotationsTitle" defaultValue={defaultTitle} readOnly={!!pending} />
                                </div>
                                <div className={stylesInputs.form_group}>
                                    <label htmlFor={formatId}>{__("catalog.format")}</label>
                                    <select id={formatId} name="file_type" defaultValue="annotation" disabled={!!pending}>
                                        <option value="annotation">{__("reader.marks.annotationsReadium")}</option>
                                        <option value="html">HTML</option>
                                    </select>
                                </div>
                                {!pending && failures > 0 && <p key={failures} role="alert">{__("message.download.errors.failed")}</p>}
                                <Button slot="close" type="button" className={stylesButtons.button_secondary_blue}>
                                    {__("dialog.cancel")}
                                </Button>
                                <button type="submit" aria-disabled={!!pending || !notes.length} aria-busy={!!pending} className={stylesButtons.button_primary_blue}>
                                    <SVG svg={SaveIcon} ariaHidden />
                                    {__("reader.annotations.export")}
                                </button>
                            </form>
                        </FocusScope>
                    )}
                </Dialog>
            </Popover>
        </DialogTrigger>
    );
};
