// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import * as stylesPopoverDialog from "readium-desktop/renderer/assets/styles/components/popoverDialog.scss";
import * as stylesAnnotations from "readium-desktop/renderer/assets/styles/components/annotations.scss";
import * as stylesDropDown from "readium-desktop/renderer/assets/styles/components/dropdown.scss";
import * as stylesTags from "readium-desktop/renderer/assets/styles/components/tags.scss";
import * as stylesBookmarks from "readium-desktop/renderer/assets/styles/components/bookmarks.scss";
import * as stylesMarkdown from "readium-desktop/renderer/assets/styles/github-markdown.scss";
import * as React from "react";
import { OVERLAY_Z_INDEX, PopoverArrow } from "readium-desktop/renderer/common/components/overlayHelpers";
import { FocusScope } from "react-aria";
import { DialogTrigger, Pressable, Popover, Dialog as PopoverDialog, Button, VisuallyHidden } from "react-aria-components";
import FocusLock from "react-focus-lock";

import SVG from "readium-desktop/renderer/common/components/SVG";

import * as DeleteIcon from "readium-desktop/renderer/assets/icons/trash-icon.svg";
import * as EditIcon from "readium-desktop/renderer/assets/icons/pen-icon.svg";
import * as BookOpenIcon from "readium-desktop/renderer/assets/icons/bookOpen-icon.svg";
import * as CalendarIcon from "readium-desktop/renderer/assets/icons/calendar-icon.svg";
import * as AvatarIcon from "readium-desktop/renderer/assets/icons/avatar-icon.svg";

import { IReaderMenuProps } from "../options-values";

import { useSelector } from "readium-desktop/renderer/common/hooks/useSelector";
import { useTranslator } from "readium-desktop/renderer/common/hooks/useTranslator";
import { useDispatch } from "readium-desktop/renderer/common/hooks/useDispatch";
import { readerAnalyticsEvents } from "readium-desktop/common/analytics/reader";
import { readerActions } from "readium-desktop/common/redux/actions";
import { useReaderConfig } from "readium-desktop/renderer/common/hooks/useReaderConfig";
import { rgbToHex } from "readium-desktop/common/rgb";
import { IReaderRootState } from "readium-desktop/common/redux/states/renderer/readerRootState";
import { BookmarkEdit } from "../BookmarkEdit";
import { BookmarkLocatorInfo } from "../BookmarkLocatorInfo";
import { IColor } from "@r2-navigator-js/electron/common/highlight";
import { INoteState } from "readium-desktop/common/redux/states/renderer/note";

import DOMPurify from "dompurify";

import { clone } from "ramda";
import { marked } from "readium-desktop/renderer/common/marked/marked";
import { computeProgression } from "./ReaderMenu";
import { logEvent } from "readium-desktop/renderer/common/analytics";

export const BookmarkCard: React.FC<{ bookmark: INoteState, isEdited: boolean, triggerEdition: (v: boolean) => void, setTagFilter: (v: string) => void, setCreatorFilter: (v: string) => void } & Pick<IReaderMenuProps, "goToLocator">> = (props) => {

    const { goToLocator, setCreatorFilter, setTagFilter } = props;
    const r2Publication = useSelector((state: IReaderRootState) => state.reader.info.r2Publication);
    const dockingMode = useReaderConfig("readerDockingMode");
    const dockedMode = dockingMode !== "full";
    const { bookmark, isEdited, triggerEdition } = props;
    const { uuid, color, tags } = bookmark;
    const tag = Array.isArray(tags) ? tags[0] || "" : "";
    const dockedEditBookmark = isEdited && dockedMode;

    const [dangerousInnerHTML_BookmarkTextSanitized, setDangerousInnerHTML_BookmarkTextSanitized] = React.useState<string>();
    React.useEffect(() => {
        if (bookmark.textualValue) {
            const htmlPromise = Promise.resolve(marked.parse(bookmark.textualValue.replace(/^[\u200B\u200C\u200D\u200E\u200F\uFEFF]/, ""), { gfm: true }));
            htmlPromise.then((html) => {
                // https://github.com/cure53/DOMPurify/wiki/Default-TAGs-ATTRIBUTEs-allow-list-&-blocklist
                const htmlSanitized = DOMPurify.sanitize(html, { FORBID_TAGS: ["style"], FORBID_ATTR: ["style"] });
                // console.log(html, htmlSanitized);
                // NOTE that <a href="yyy">xxx</a> is fine, caught by webContents.on("will-navigate", ...) with event.preventDefault() and shell.openExternal(...) on normalized/escaped URL and filtered on HTTP(S)://
                // NOTE that the attribute target="_blank" (etc) is automatically removed by DOMPurify but would be caught by webContents.setWindowOpenHandler(...) with { action: "deny" }, although no shell.openExternal(...) in this case
                setDangerousInnerHTML_BookmarkTextSanitized(htmlSanitized);
            }).catch((err) => { console.log(err); });
        }
    }, [bookmark.textualValue]);

    const dispatch = useDispatch();
    const [__] = useTranslator();

    const pubId = useSelector((state: IReaderRootState) => state.reader.info.publicationIdentifier);
    // const noteTotalCount = useSelector((state: IReaderRootState) => state.reader.noteTotalCount.state);
    const save = React.useCallback((name: string, color: IColor, tag: string | undefined) => {
        dispatch(readerActions.note.addUpdate.build(
            pubId,
            {
                uuid: bookmark.uuid,
                locatorExtended: clone(bookmark.locatorExtended),
                drawType: bookmark.drawType,
                textualValue: name,
                color,
                tags: tag ? [tag] : undefined,
                modified: (new Date()).getTime(),
                group: "bookmark",
                created: bookmark.created,
                index: bookmark.index,
                creator: clone(bookmark.creator),
                readiumAnnotation: clone(bookmark.readiumAnnotation),
            },
            bookmark,
        ));
        triggerEdition(false);
        // dispatch(readerActions.bookmarkTotalCount.build(noteTotalCount + 1));
    }, [dispatch, bookmark, triggerEdition, pubId]);

    const date = new Date(bookmark.modified || bookmark.created);
    const dateStr = `${(`${date.getDate()}`.padStart(2, "0"))}/${(`${date.getMonth() + 1}`.padStart(2, "0"))}/${date.getFullYear()}`;

    const { percentRounded } = React.useMemo(() => {
        if (r2Publication.Spine && bookmark.locatorExtended?.locator) {
            const percent = computeProgression(r2Publication.Spine || [], bookmark.locatorExtended.locator);
            const percentRounded = Math.round(percent);
            return { style: { width: `${percent}%` }, percentRounded };
        }
        return { style: { width: "100%" }, percentRounded: 100 };
    }, [r2Publication, bookmark]);

    const bprogression = (percentRounded >= 0 ? `${percentRounded}% ` : "");

    const editButtonRef = React.useRef<HTMLButtonElement>();
    const wasEditing = React.useRef(false);
    React.useEffect(() => {
        if (wasEditing.current && !isEdited) {
            editButtonRef.current?.focus();
        }
        wasEditing.current = isEdited;
    }, [isEdited]);

    if (!uuid) {
        return <></>;
    }

    const creatorName = bookmark.creator?.name || "";

    return (<li
        className={stylesAnnotations.annotations_line}
        style={{ backgroundColor: dockedEditBookmark ? "var(--color-gray-50)" : "", borderLeft: dockedEditBookmark ? "none" : `4px solid ${rgbToHex(color)}` }}
        onKeyDown={isEdited ? (e) => {
            if (e.key === "Escape" && !e.defaultPrevented && !e.nativeEvent.isComposing) {
                e.preventDefault();
                e.stopPropagation();
                triggerEdition(false);
            }
        } : undefined}
    >
        {/* <SVG ariaHidden={true} svg={BookmarkIcon} /> */}
        <div className={stylesAnnotations.annotation_container}>
            {isEdited ?
                <></>
                : <button type="button" className={stylesAnnotations.annotation_name}
                    disabled={!bookmark.locatorExtended?.locator}
                    style={{ borderLeft: dockedEditBookmark && "2px solid var(--color-brand-primary)" }}
                    onClick={(e) => {
                        e.preventDefault();
                        const closeNavAnnotation = !dockedMode && !(e.shiftKey && e.altKey);
                        if (bookmark.locatorExtended) {
                            goToLocator(bookmark.locatorExtended.locator, closeNavAnnotation);
                        }
                    }}
                    id={uuid}
                >
                    <p style={{ userSelect: "text" }}>
                        {bookmark.locatorExtended?.locator && <VisuallyHidden>{__("reader.goToContent")} </VisuallyHidden>}
                        <BookmarkLocatorInfo fallback={__("reader.bookmarks.index", { index: bookmark.index })} locatorExtended={bookmark.locatorExtended} />
                    </p>
                </button>
            }
            {
                isEdited
                    ?
                    <FocusLock disabled={false} autoFocus={true}>
                        <BookmarkEdit
                            locatorExtended={bookmark.locatorExtended}
                            name={bookmark.textualValue}
                            uuid={bookmark.uuid}
                            color={bookmark.color}
                            tags={bookmark.tags}
                            save={save}
                            cancel={() => triggerEdition(false)}
                            dockedMode={dockedMode}
                        />
                    </FocusLock>
                    :
                    <>
                        {/* <HardWrapComment comment={bookmark.textualValue} /> */}
                        <div className={(stylesMarkdown as any)["markdown-body"]} dangerouslySetInnerHTML={{ __html: dangerousInnerHTML_BookmarkTextSanitized }} />
                        {tag ? <div className={stylesTags.tags_wrapper}>
                            <div className={stylesTags.tag}>
                                <button type="button" onClick={() => setTagFilter(tag)}>
                                    <VisuallyHidden>{__("catalog.tag")} </VisuallyHidden>{tag}
                                </button>
                            </div>
                        </div>
                            : <></>}
                    </>
            }
        </div>
        <div className={stylesAnnotations.annotation_edit}>
            <div>
                <div>
                    <SVG ariaHidden svg={CalendarIcon} />
                    <p style={{userSelect: "text"}}><VisuallyHidden>{__("reader.annotations.date")} </VisuallyHidden>{dateStr}</p>
                </div>
                <div>
                    <SVG ariaHidden svg={BookOpenIcon} />
                    <p style={{userSelect: "text"}}>{bprogression && <VisuallyHidden>{__("publication.progression.title")} </VisuallyHidden>}{bprogression}</p>
                </div>
                {creatorName
                    ?
                    <div>
                        <SVG ariaHidden svg={AvatarIcon} />
                        <button type="button" onClick={() => setCreatorFilter(creatorName)}>
                            <VisuallyHidden>{__("library.filter.filterBy")} </VisuallyHidden>{creatorName}
                        </button>
                    </div>
                    : <></>
                }
            </div>
            <div className={stylesBookmarks.bookmarks_actions_buttons}>
                <button
                    id={`${uuid}_edit_button`}
                    ref={editButtonRef}
                    aria-describedby={isEdited ? undefined : uuid}
                    title={__("reader.marks.edit")}
                    disabled={isEdited}
                    onClick={() => triggerEdition(true)}
                >
                    <SVG ariaHidden={true} svg={EditIcon} />
                </button>

                {isEdited ?
                <button title={__("reader.marks.delete")}
                className={stylesPopoverDialog.delete_item_edition}
                onClick={() => {
                    triggerEdition(false);
                    dispatch(readerActions.note.remove.build(bookmark));
                    logEvent(readerAnalyticsEvents.bookmarkToggle);
                    // alert("deleted");
                }}
                >
                    <SVG ariaHidden={true} svg={DeleteIcon} />
                    { !dockedMode ? __("reader.marks.delete") : undefined}
                </button> :
                <DialogTrigger>
                    <Pressable>
                        <button type="button" aria-haspopup="dialog" aria-describedby={uuid} title={__("reader.marks.delete")}>
                            <SVG ariaHidden={true} svg={DeleteIcon} />
                        </button>
                    </Pressable>
                    <Popover
                        placement="bottom"
                        offset={5}
                        crossOffset={-10}
                        className={stylesPopoverDialog.delete_item}
                        style={{ zIndex: OVERLAY_Z_INDEX }}
                    >
                        <PopoverDialog aria-label={__("reader.marks.delete")} aria-describedby={uuid}>
                            <FocusScope autoFocus>
                                <Button
                                    slot="close"
                                    onPress={() => {
                                        triggerEdition(false);
                                        dispatch(readerActions.note.remove.build(bookmark));
                                        logEvent(readerAnalyticsEvents.bookmarkToggle);
                                    }}
                                    render={(buttonProps) => <button {...buttonProps} title={__("reader.marks.delete")} />}
                                >
                                    <SVG ariaHidden={true} svg={DeleteIcon} />
                                    {__("reader.marks.delete")}
                                </Button>
                                <PopoverArrow className={stylesDropDown.PopoverArrow} aria-hidden />
                            </FocusScope>
                        </PopoverDialog>
                    </Popover>
                </DialogTrigger>
                }
            </div>
        </div>
        {/* <div className={stylesPopoverDialog.gauge}>
            <div className={stylesPopoverDialog.fill} style={style}></div>
        </div> */}
    </li>);
};
