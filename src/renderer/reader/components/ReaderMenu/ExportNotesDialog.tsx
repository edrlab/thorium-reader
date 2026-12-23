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
    const [pending, setPending] = React.useState<Task>();
    const [failed, setFailed] = React.useState(false);

    React.useEffect(() => () => {
        if (pending?.isRunning()) {
            pending.cancel();
        }
    }, [pending]);

    return (
        <DialogTrigger onOpenChange={() => {
            setPending(undefined);
            setFailed(false);
        }}>
            <Button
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
                                    setFailed(false);
                                    const onFailure = () => {
                                        setPending(undefined);
                                        setFailed(true);
                                    };
                                    try {
                                        const task = getSaga().run(exportAnnotationSet, notes, publicationView, title, format);
                                        setPending(task);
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
                                <p id={descriptionId}>{__("reader.annotations.annotationsExport.description")}</p>
                                <div className={stylesInputs.form_group}>
                                    <label htmlFor={titleId}>{__("reader.annotations.annotationsExport.title")}</label>
                                    <input id={titleId} type="text" name="annotationsTitle" defaultValue={defaultTitle} />
                                </div>
                                <div className={stylesInputs.form_group}>
                                    <label htmlFor={formatId}>{__("catalog.format")}</label>
                                    <select id={formatId} name="file_type" defaultValue="annotation">
                                        <option value="annotation">{__("reader.marks.annotationsReadium")}</option>
                                        <option value="html">HTML</option>
                                    </select>
                                </div>
                                {failed && <p role="alert">{__("message.download.errors.failed")}</p>}
                                <Button slot="close" type="button" className={stylesButtons.button_secondary_blue}>
                                    {__("dialog.cancel")}
                                </Button>
                                <button type="submit" aria-disabled={!!pending || !notes.length} className={stylesButtons.button_primary_blue}>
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
