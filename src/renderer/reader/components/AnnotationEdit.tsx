// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import * as stylesAnnotations from "readium-desktop/renderer/assets/styles/components/annotations.scss";
import * as stylesButtons from "readium-desktop/renderer/assets/styles/components/buttons.scss";

import * as React from "react";
import { Button } from "react-aria-components";
import { useStore } from "react-redux";
import type { IAnnotationFields } from "readium-desktop/common/redux/states/renderer/annotation";
import { readerLocalActionAnnotations as annotations } from "../redux/actions";
import { IReaderRootState } from "readium-desktop/common/redux/states/renderer/readerRootState";
import { useSelector } from "readium-desktop/renderer/common/hooks/useSelector";
import { useTranslator } from "readium-desktop/renderer/common/hooks/useTranslator";

// import * as PenIcon from "readium-desktop/renderer/assets/icons/pen-icon.svg";
import classNames from "classnames";
import * as TextOutlineIcon from "readium-desktop/renderer/assets/icons/TextOutline-icon.svg";
import * as TextStrikeThroughtIcon from "readium-desktop/renderer/assets/icons/TextStrikethrough-icon.svg";
import * as CheckIcon from "readium-desktop/renderer/assets/icons/doubleCheck-icon.svg";
import * as SaveIcon from "readium-desktop/renderer/assets/icons/floppydisk-icon.svg";
import * as HighLightIcon from "readium-desktop/renderer/assets/icons/highlight-icon.svg";
import * as TagIcon from "readium-desktop/renderer/assets/icons/tag-icon.svg";
import * as UnderLineIcon from "readium-desktop/renderer/assets/icons/underline-icon.svg";
import SVG from "readium-desktop/renderer/common/components/SVG";
import { useDispatch } from "readium-desktop/renderer/common/hooks/useDispatch";
// import { Button, TextArea } from "react-aria-components";
import { IColor } from "@r2-navigator-js/electron/common/highlight";
import { MiniLocatorExtended } from "readium-desktop/common/redux/states/locatorInitialState";
import { noteColorCodeToColorTranslatorKeySet, noteDrawType, TDrawType } from "readium-desktop/common/redux/states/renderer/note";
import { hexToRgb, rgbToHex } from "readium-desktop/common/rgb";
import { ComboBox, ComboBoxItem } from "readium-desktop/renderer/common/components/ComboBox";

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

// import { readiumCSSDefaults } from "@r2-navigator-js/electron/common/readium-css-settings";

interface IProps {
    transactionId?: string;
    save?: (color: IColor, comment: string, drawType: TDrawType, tags: string[]) => void;
    cancel: () => void;
    dockedMode: boolean;
    uuid?: string;
    color: IColor;
    drawType: TDrawType,
    comment: string,
    tags: string[],
    locatorExtended?: MiniLocatorExtended,
    selectionText?: string,
}

export const AnnotationEdit: React.FC<IProps> = (props) => {

    const { transactionId, save, cancel, uuid, dockedMode, color, drawType, comment, tags, locatorExtended, selectionText } = props;

    const displayFromReaderMenu = !!uuid;
    const [__] = useTranslator();
    const dispatch = useDispatch();

    const store = useStore<IReaderRootState>();
    const textAreaRef = React.useRef<HTMLTextAreaElement>();
    // PDF and the existing-note editor keep local fields. A new EPUB draft
    // receives its fields from the reader reducer, keyed by transaction ID.
    const [localFields, setLocalFields] = React.useState({ color, drawType, tags, textualValue: comment });
    const fields = transactionId ? { color, drawType, tags, textualValue: comment } : localFields;
    const change = (patch: Partial<IAnnotationFields>) => {
        if (transactionId) {
            dispatch(annotations.draftChanged(transactionId, patch));
        } else {
            setLocalFields(previous => ({ ...previous, ...patch }));
        }
    };
    const colorSelected = rgbToHex(fields.color);
    const drawTypeSelected = fields.drawType;
    const previousColorSelected = React.useRef(colorSelected);
    const previousDrawTypeSelected = React.useRef(drawTypeSelected);
    const tag = fields.tags?.[0] || "";
    const setTag = (value: string) => change({ tags: value ? [value] : [] });
    const tagsIndexList = useSelector((state: IReaderRootState) => state.noteTagsIndex);
    const selectTagOption = tagsIndexList.map((v, i) => ({ id: i, name: v.tag }));

    const annotationMaxLength = 1500;
    const annotationLength = fields.textualValue.length;

    const drawIcon = [
        HighLightIcon,
        UnderLineIcon,
        TextStrikeThroughtIcon,
        TextOutlineIcon,
    ];
    const selectionPreview = selectionText || locatorExtended?.selectionInfo?.cleanText || "";

    React.useEffect(() => {
        const textAreaElement = document.getElementById(`${uuid}_edit`);
        const { unsubscribe } = subscribe(textAreaElement);

        return () => {
            unsubscribe();
        };
    }, [uuid]);

    const submit = () => {
        const textualValue = textAreaRef.current?.value.trim() || "";
        const submittedTags = tag ? [tag] : [];
        if (transactionId) {
            if (store.getState().annotation.draft?.transactionId !== transactionId) return;
            dispatch(annotations.saveRequested(transactionId, { ...fields, textualValue, tags: submittedTags }));
        } else {
            save?.(fields.color, textualValue, drawTypeSelected, submittedTags);
        }
        if (previousColorSelected.current !== colorSelected || previousDrawTypeSelected.current !== drawTypeSelected) {
            dispatch(readerActions.setConfig.build({
                annotation_defaultColor: fields.color, annotation_defaultDrawType: drawTypeSelected,
            }));
            previousColorSelected.current = colorSelected;
            previousDrawTypeSelected.current = drawTypeSelected;
        }
    };

    React.useEffect(() => {
        if (textAreaRef.current) {
            textAreaRef.current.style.height = "auto";
            textAreaRef.current.style.height = `${textAreaRef.current.scrollHeight + 3}px`;
            textAreaRef.current.focus();
            textAreaRef.current.setSelectionRange(textAreaRef.current.value.length, textAreaRef.current.value.length);
        }
    }, []); // empty => runs once on mount (undefined => runs on every render)

    const component = <form
        className={displayFromReaderMenu ? stylesAnnotations.annotation_edit_form : stylesAnnotations.annotation_form}
    >
        {displayFromReaderMenu ? <></> :
            <h4>{__("reader.annotations.addNote")}</h4>
        }
        <div
            className={classNames(displayFromReaderMenu ? "" : stylesAnnotations.annotations_line, dockedMode ? stylesAnnotations.docked_annotation_line : "")} style={{ backgroundColor: !displayFromReaderMenu ? "var(--color-gray-50" : "" }}>
            <p>{
                selectionPreview ?
                    (selectionPreview.length > (200 - 3) ?
                        `${selectionPreview.slice(0, 200)}...` :
                        selectionPreview)
                    : ""}</p>
            <label htmlFor={`${uuid}_edit`}>{__("accessibility.annotationNote")}</label>
            <textarea
                id={`${uuid}_edit`}
                name="addNote"
                wrap="hard"
                className={displayFromReaderMenu ? stylesAnnotations.annotation_edit_form_textarea : stylesAnnotations.annotation_form_textarea}
                defaultValue={comment}
                ref={textAreaRef}
                maxLength={annotationMaxLength}
                onChange={(event) => change({ textualValue: event.currentTarget.value })}
            />
            <span style={{fontSize: "10px", color: "var(--color-gray-400)", width: "420px", textAlign: "end"}}>{annotationLength}/{annotationMaxLength}</span>

        </div>
        <div className={stylesAnnotations.annotation_actions}>
            {/* <div className={stylesReader.annotation_form_textarea_container}> */}
            <div className={stylesAnnotations.annotation_actions_container}>
                <h4>{__("reader.annotations.Color")}</h4>
                <div className={stylesAnnotations.colorPicker}
                    role="radiogroup">
                    {Object.entries(noteColorCodeToColorTranslatorKeySet).map(([colorHex, translatorKey]) => (
                        <div key={`${uuid}_color-${colorHex}`}>
                            <input type="radio"  id={`${uuid}_color-${colorHex}`} name="colorpicker" value={colorHex}
                                onChange={() => change({ color: hexToRgb(colorHex) })}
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
            <div className={stylesAnnotations.annotation_actions_container}>
                <h4>{__("reader.annotations.highlight")}</h4>
                <div role="radiogroup" className={stylesAnnotations.stylePicker}>
                    {noteDrawType.map((type, i) => (
                        <div key={type}>
                            <input type="radio" id={`${uuid}_drawtype-${type}`} name="drawtype" value={type}
                                onChange={() => change({ drawType: type })}
                                checked={drawTypeSelected === type}
                                aria-label={`${__("reader.annotations.highlight")} ${type === "solid_background" ?
                                    __("reader.annotations.type.solid") : type === "outline" ?
                                        __("reader.annotations.type.outline") : type === "underline" ?
                                            __("reader.annotations.type.underline") : type === "strikethrough" ?
                                                __("reader.annotations.type.strikethrough") : __("reader.annotations.type.solid")}`}
                            />
                            <label aria-hidden={true} htmlFor={`${uuid}_drawtype-${type}`}
                                title={`${type === "solid_background" ?
                                    __("reader.annotations.type.solid") : type === "outline" ?
                                        __("reader.annotations.type.outline") : type === "underline" ?
                                            __("reader.annotations.type.underline") : type === "strikethrough" ?
                                                __("reader.annotations.type.strikethrough") : __("reader.annotations.type.solid")}`}
                                className={drawTypeSelected === type ? stylesAnnotations.drawType_active : ""}
                            ><SVG ariaHidden svg={drawIcon[i]} /></label>
                        </div>
                    ),
                    )}
                </div>
            </div>
            <div className={stylesAnnotations.annotation_actions_container} style={{ width: "95%" }}>
                <h4>{__("catalog.tag")}</h4>
                <ComboBox defaultItems={selectTagOption}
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


        {/* <label htmlFor="addNote">{__("reader.annotations.addNote")}</label> */}
        <div className={stylesAnnotations.annotation_form_textarea_buttons}>
            {displayFromReaderMenu
                ? <button className={stylesButtons.button_secondary_blue} aria-label={__("dialog.cancel")} onClick={cancel} type="button">{__("dialog.cancel")}</button>
                : <Button
                    slot={transactionId ? undefined : "close"}
                    className={stylesButtons.button_secondary_blue}
                    aria-label={__("dialog.cancel")}
                    onPress={cancel}
                >
                    {__("dialog.cancel")}
                </Button>
            }
            {displayFromReaderMenu
                ? <button type="submit"
                    className={stylesButtons.button_primary_blue}
                    aria-label={__("reader.annotations.saveNote")}
                    onClick={(event) => {
                        event.preventDefault();
                        submit();
                    }}
                >
                    <SVG ariaHidden svg={SaveIcon} />
                    {__("reader.annotations.saveNote")}
                </button>
                :
                <Button
                    slot={transactionId ? undefined : "close"}
                    type="button"
                    className={stylesButtons.button_primary_blue}
                    aria-label={__("reader.annotations.saveNote")}
                    onPress={submit}
                >
                    <SVG ariaHidden svg={SaveIcon} />
                    {__("reader.annotations.saveNote")}
                </Button>
            }
        </div>
        {/* </div> */}
    </form>;

    return component;
};
