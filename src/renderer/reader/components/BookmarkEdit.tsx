// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import classNames from "classnames";
import * as stylesBookmarks from "readium-desktop/renderer/assets/styles/components/bookmarks.scss";
import * as stylesButtons from "readium-desktop/renderer/assets/styles/components/buttons.scss";

import * as React from "react";
import { Button } from "react-aria-components";
import { useTranslator } from "readium-desktop/renderer/common/hooks/useTranslator";

import * as CheckIcon from "readium-desktop/renderer/assets/icons/doubleCheck-icon.svg";
import * as SaveIcon from "readium-desktop/renderer/assets/icons/floppydisk-icon.svg";
import * as TagIcon from "readium-desktop/renderer/assets/icons/tag-icon.svg";
import SVG from "readium-desktop/renderer/common/components/SVG";
// import { Button, TextArea } from "react-aria-components";
import { IColor } from "@r2-navigator-js/electron/common/highlight";
import { MiniLocatorExtended } from "readium-desktop/common/redux/states/locatorInitialState";
import { noteColorCodeToColorTranslatorKeySet } from "readium-desktop/common/redux/states/renderer/note";
import { IReaderRootState } from "readium-desktop/common/redux/states/renderer/readerRootState";
import { hexToRgb, rgbToHex } from "readium-desktop/common/rgb";
import { ComboBox, ComboBoxItem } from "readium-desktop/renderer/common/components/ComboBox";
import { useDispatch } from "readium-desktop/renderer/common/hooks/useDispatch";
import { useSelector } from "readium-desktop/renderer/common/hooks/useSelector";
import { BookmarkLocatorInfo } from "./BookmarkLocatorInfo";

// TypeScript GO:
// The current file is a CommonJS module whose imports will produce 'require' calls;
// however, the referenced file is an ECMAScript module and cannot be imported with 'require'.
// Consider writing a dynamic 'import("...")' call instead.
// To convert this file to an ECMAScript module, change its file extension to '.mts',
// or add the field `"type": "module"` to 'package.json'.
// @__ts-expect-error TS1479 (with TypeScript tsc ==> TS2578: Unused '@ts-expect-error' directive)
// e__slint-disable-next-line @typescript-eslint/ban-ts-comment
// @__ts-ignore TS1479
import { subscribe } from "@github/paste-markdown";
import { readerActions } from "readium-desktop/common/redux/actions";

interface IProps {
    save: (name: string, color: IColor, tag: string | undefined) => void,
    cancel?: () => void;
    dockedMode?: boolean;
    locatorExtended: MiniLocatorExtended;
    uuid?: string;
    name: string | undefined;
    color: IColor;
    tags: string[] | undefined;
}


export const BookmarkEdit: React.FC<IProps> = (props) => {

    const { cancel, uuid, /*dockedMode,*/ save, locatorExtended, color, tags, name } = props;

    const displayFromReaderMenu = !!uuid;
    const [__] = useTranslator();
    const dispatch = useDispatch();
    const colorLabelId = React.useId();

    const textAreaRef = React.useRef<HTMLTextAreaElement>();
    const bookmarkMaxLength = 1500;
    const [textAreaValue, setTextAreaValue] = React.useState(name || "");

    const [colorSelected, setColor] = React.useState(() => rgbToHex(color));
    const previousColorSelected = React.useRef<string>(colorSelected);

    const [tag, setTag] = React.useState<string>((tags || [])[0] || "");
    const tagsIndexList = useSelector((state: IReaderRootState) => state.noteTagsIndex);
    const selectTagOption = tagsIndexList.map((v, i) => ({ id: i, name: v.tag }));

    const saveConfig = React.useCallback(() => {

        if (previousColorSelected.current !== colorSelected) {
            dispatch(readerActions.setConfig.build({ annotation_defaultColor: hexToRgb(colorSelected) }));
        }
        previousColorSelected.current = colorSelected;
    }, [dispatch, colorSelected]);

    React.useEffect(() => {
        if (textAreaRef.current) {
            textAreaRef.current.style.height = "auto";
            textAreaRef.current.style.height = `${textAreaRef.current.scrollHeight + 3}px`;
            textAreaRef.current.focus();
            textAreaRef.current.setSelectionRange(textAreaRef.current.value.length, textAreaRef.current.value.length);
        }
    }, []); // empty => runs once on mount (undefined => runs on every render)

    React.useEffect(() => {
        const textAreaElement = document.getElementById(`${uuid}_edit`);
        subscribe(textAreaElement);
    }, [uuid]);

    return <form className={classNames(stylesBookmarks.bookmark_form, displayFromReaderMenu ? undefined : stylesBookmarks.bookmark_form_pop)}>
        <div style={{ backgroundColor: "var(--color-gray-50" }}>

            {/* <p>{bookmark.locatorExtended.selectionInfo?.cleanText ?
            (bookmark.locatorExtended.selectionInfo.cleanText.length > (200 - 3) ?
            `${bookmark.locatorExtended.selectionInfo.cleanText.slice(0, 200)}...` : bookmark.locatorExtended.selectionInfo.cleanText) : ""}</p> */}
            <p><BookmarkLocatorInfo fallback="" locatorExtended={locatorExtended}/></p>
            <div>
                <label htmlFor={`${uuid}_edit`}>{__("accessibility.bookmarkNote")}</label>
                <textarea
                    id={`${uuid}_edit`}
                    value={textAreaValue}
                    name="editBookmark"
                    wrap="hard"
                    className={stylesBookmarks.bookmark_form_textarea}
                    maxLength={bookmarkMaxLength}
                    onChange={(a) => setTextAreaValue(a.currentTarget.value)}
                    ref={textAreaRef}
                />
                <div style={{ display: "flex" }}><span style={{ fontSize: "10px", color: "var(--color-gray-400)", marginLeft: "auto" }}>{textAreaValue.length}/{bookmarkMaxLength}</span></div>
            </div>
            <div className={stylesBookmarks.bookmarks_actions_container} style={{ marginTop: "-15px" }}>
                <h4 id={colorLabelId}>{__("reader.annotations.Color")}</h4>
                <div className={stylesBookmarks.colorPicker}
                    role="radiogroup" aria-labelledby={colorLabelId}>
                    {Object.entries(noteColorCodeToColorTranslatorKeySet).map(([colorHex, translatorKey]) => (
                        <div key={`${uuid}_color-${colorHex}`}>
                            <input type="radio" id={`${uuid}_color-${colorHex}`} name="colorpicker" value={colorHex}
                                onChange={() => setColor(colorHex)}
                                checked={colorSelected === colorHex}
                                aria-label={
                                    // @ts-expect-error TS 2345 (TRANSLATE DYNAMIC KEY)
                                    __(translatorKey) as string
                                }
                            />
                            <label aria-hidden={true} title={
                                // @ts-expect-error TS 2345 (TRANSLATE DYNAMIC KEY)
                                __(translatorKey) as string
                            } htmlFor={`${uuid}_color-${colorHex}`}
                                style={{ backgroundColor: colorHex, border: colorSelected === colorHex ? "1px solid var(--color-gray-900)" : "" }}
                            >
                                {colorSelected === colorHex ? <SVG ariaHidden svg={CheckIcon} /> : <></>}
                            </label>
                        </div>
                    ),
                    )}
                </div>
            </div>
            <div className={stylesBookmarks.bookmarks_actions_container} style={{ width: "95%" }}>
                <h4>{__("catalog.tag")}</h4>
                <ComboBox
                    defaultItems={selectTagOption}
                    placeholder={__("catalog.addTags")}
                    defaultInputValue={tag}
                    defaultSelectedKey={selectTagOption.findIndex(({name}) => name === tag)}
                    selectedKey={selectTagOption.findIndex(({name}) => name === tag)}
                    onSelectionChange={
                        (key: React.Key) => {


                            if (key === null) {

                                // nothing
                            } else {
                                const found = selectTagOption.find((v) => v.id === key);
                                if (found)
                                    setTag(found.name);
                            }
                        }}
                    svg={TagIcon}
                    allowsCustomValue
                    onInputChange={(v) => setTag(v)}
                    inputValue={tag}
                    aria-label={__("catalog.tag")}
                >
                    {item => <ComboBoxItem>{item.name}</ComboBoxItem>}
                </ComboBox>
            </div>
        </div>
        <div className={stylesBookmarks.bookmark_form_textarea_buttons}>
            {displayFromReaderMenu
                ? <button className={stylesButtons.button_secondary_blue} aria-label={__("dialog.cancel")} onClick={cancel} type="button">{__("dialog.cancel")}</button>
                : <Button
                    slot="close"
                    className={stylesButtons.button_secondary_blue}
                    aria-label={__("dialog.cancel")}
                    onPress={cancel}
                >
                    {__("dialog.cancel")}
                </Button>
            }
            <button type="submit"
                className={stylesButtons.button_primary_blue}
                aria-label={__("reader.marks.saveMark")}
                onClick={(e) => {
                    e.preventDefault();
                    const textareaNormalize = textAreaValue.trim(); // also see trimNormaliseWhitespaceAndCollapse()
                    // if (textareaNormalize) {
                    save(textareaNormalize, hexToRgb(colorSelected), tag);
                    saveConfig();
                    // }
                }}
            >
                <SVG ariaHidden svg={SaveIcon} />
                {__("reader.marks.saveMark")}
            </button>
        </div>
    </form>;
};
