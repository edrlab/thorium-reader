// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import * as stylesButtons from "readium-desktop/renderer/assets/styles/components/buttons.scss";
import * as stylesAnnotations from "readium-desktop/renderer/assets/styles/components/annotations.scss";
import * as stylesDropDown from "readium-desktop/renderer/assets/styles/components/dropdown.scss";
import * as React from "react";
import { OVERLAY_Z_INDEX, PopoverArrow } from "readium-desktop/renderer/common/components/overlayHelpers";
import { FocusScope } from "react-aria";
import type { ISVGProps } from "readium-desktop/renderer/common/components/SVG";

import SVG from "readium-desktop/renderer/common/components/SVG";

import * as MenuIcon from "readium-desktop/renderer/assets/icons/filter3-icon.svg";

import { Button, DialogTrigger, Popover, Dialog as PopoverDialog, TagGroup, TagList, Tag, Label, Selection, VisuallyHidden } from "react-aria-components";
import { useTranslator } from "readium-desktop/renderer/common/hooks/useTranslator";

interface FilterPopoverProps {
    triggerRef?: React.RefObject<HTMLButtonElement>;
    filterOpen: boolean;
    setFilterOpen: (open: boolean) => void;
    nbOfFilters: number;
    tagArrayFilter: Selection;
    setTagArrayFilter: (selection: Selection) => void;
    colorArrayFilter: Selection;
    setColorArrayFilter: (selection: Selection) => void;
    drawTypeArrayFilter?: Selection;
    setDrawTypeArrayFilter?: (selection: Selection) => void;
    creatorArrayFilter: Selection;
    setCreatorArrayFilter: (selection: Selection) => void;
    selectTagOption: { name: string }[];
    colorSet: { name: string, hex: string }[];
    selectDrawtypesOptions?: { name: string, textValue: string, svg: ISVGProps }[];
    selectCreatorOptions: { name: string }[];
    popoverBoundary?: HTMLDivElement | null;
}

// Activating a tag or creator on a card filters the list with the popover closed.
export function useCardFilters(
    resultCount: number, nbOfFilters: number, filterOpen: boolean,
    setTags: (selection: Selection) => void, setCreators: (selection: Selection) => void,
) {
    const [__] = useTranslator();
    const [status, setStatus] = React.useState<string>();
    const triggerRef = React.useRef<HTMLButtonElement>(null);
    const source = React.useRef<HTMLButtonElement>();
    const [label, setLabel] = React.useState<string>();
    const previousCount = React.useRef(resultCount);
    const createCardRef = React.useCallback(() => {
        let card: HTMLLIElement;
        return (node: HTMLLIElement) => {
            // React detaches the row ref before removing its DOM. Waiting until the
            // list's layout effect would first drop focus onto the document body.
            const button = source.current;
            if (!node && button && card?.contains(button) && button === document.activeElement) {
                triggerRef.current?.focus();
            }
            card = node;
        };
    }, []);
    React.useLayoutEffect(() => {
        source.current = undefined;
    });
    React.useLayoutEffect(() => {
        // Consume a card action once. A later note edit can change the count without applying a filter.
        if (filterOpen || !nbOfFilters || (!label && previousCount.current !== resultCount)) {
            setStatus(undefined);
        } else if (label) {
            setStatus(`${label}. ${__("reader.picker.search.founds", { count: resultCount })}`);
        }
        setLabel(undefined);
        previousCount.current = resultCount;
    }, [__, filterOpen, label, nbOfFilters, resultCount]);

    return {
        triggerRef,
        createCardRef,
        status: <VisuallyHidden><span role="status" aria-atomic="true">{status}</span></VisuallyHidden>,
        setTagFilter: (tag: string, button: HTMLButtonElement) => {
            source.current = button;
            setLabel(`${__("reader.annotations.filter.filterByTag")}: ${tag}`);
            setTags(new Set([tag]));
        },
        setCreatorFilter: (creator: string, button: HTMLButtonElement) => {
            source.current = button;
            setLabel(`${__("reader.annotations.filter.filterByCreator")}: ${creator}`);
            setCreators(new Set([creator]));
        },
    };
}

export type CardFilterProps = Pick<ReturnType<typeof useCardFilters>, "createCardRef" | "setTagFilter" | "setCreatorFilter">;

const FilterPopover = (props: FilterPopoverProps) => {

    const [__] = useTranslator();
    const label = __("reader.annotations.filter.filterOptions");
    const filterCount = `${label} (${props.nbOfFilters})`;
    return (
        <DialogTrigger isOpen={props.filterOpen} onOpenChange={(open) => props.setFilterOpen(open)}>
            <Button ref={props.triggerRef} aria-label={filterCount} className={stylesAnnotations.annotations_filter_trigger_button} aria-haspopup="dialog"
                render={(buttonProps) => <button {...buttonProps} title={filterCount} />}>
                <SVG ariaHidden svg={MenuIcon} />
                {props.nbOfFilters > 0 && (
                    <span aria-hidden className={stylesAnnotations.annotations_filter_nbOfFilters}>
                        {props.nbOfFilters}
                    </span>
                )}
            </Button>
            <Popover
                placement="bottom end"
                offset={5}
                crossOffset={-10}
                containerPadding={0}
                className={stylesAnnotations.annotations_filter_container}
                style={{ zIndex: OVERLAY_Z_INDEX, maxHeight: Math.round(window.innerHeight / 2) }}
                boundaryElement={props.popoverBoundary ?? undefined}
            >
                <PopoverDialog aria-label={label}>
                    <VisuallyHidden><span role="status" aria-atomic="true">{filterCount}</span></VisuallyHidden>
                    <FocusScope autoFocus>
                        <PopoverArrow
                            className={stylesDropDown.PopoverArrow}
                            aria-hidden
                            style={{ fill: "var(--color-gray-50)" }}
                        />

                        <TagGroup
                            selectionMode="multiple"
                            escapeKeyBehavior="none"
                            selectedKeys={props.tagArrayFilter}
                            onSelectionChange={props.setTagArrayFilter}
                            aria-label={__("reader.annotations.filter.filterByTag")}
                            style={{ marginBottom: "20px" }}
                        >
                            <details className={stylesAnnotations.annotations_filter_section} open id="annotationListTagDetails">
                                <summary
                                    className={stylesAnnotations.annotations_filter_tagGroup}
                                    style={{
                                        pointerEvents: !props.selectTagOption.length ? "none" : "auto",
                                    }}
                                    aria-disabled={!props.selectTagOption.length}
                                    tabIndex={!props.selectTagOption.length ? -1 : 0}
                                >
                                    <Label style={{ fontSize: "13px" }}>
                                        {__("reader.annotations.filter.filterByTag")}
                                    </Label>
                                </summary>
                                <div className={stylesAnnotations.annotations_filter_actions}>
                                    <button
                                        type="button"
                                        aria-label={`${__("reader.annotations.filter.all")}: ${__("reader.annotations.filter.filterByTag")}`}
                                        disabled={!props.selectTagOption.length}
                                        style={{ width: "fit-content", minWidth: "unset" }}
                                        className={
                                            props.tagArrayFilter === "all"
                                                ? stylesButtons.button_primary_blue
                                                : stylesButtons.button_secondary_blue
                                        }
                                        onClick={() => {
                                            props.setTagArrayFilter("all");
                                        }}
                                    >
                                        {__("reader.annotations.filter.all")}
                                    </button>
                                    <button
                                        type="button"
                                        aria-label={`${__("reader.annotations.filter.none")}: ${__("reader.annotations.filter.filterByTag")}`}
                                        disabled={!props.selectTagOption.length}
                                        style={{ width: "fit-content", minWidth: "unset" }}
                                        className={stylesButtons.button_secondary_blue}
                                        onClick={() => {
                                            props.setTagArrayFilter(new Set([]));
                                        }}
                                    >
                                        {__("reader.annotations.filter.none")}
                                    </button>
                                </div>
                                {props.selectTagOption.length ? (
                                    <TagList
                                        items={props.selectTagOption}
                                        className={stylesAnnotations.annotations_filter_taglist}
                                        style={{ margin: !props.selectTagOption.length ? "0" : "20px 0" }}
                                    >
                                        {(item) => (
                                            <Tag
                                                className={stylesAnnotations.annotations_filter_tag}
                                                id={item.name}
                                                textValue={item.name}
                                            >
                                                {item.name}
                                            </Tag>
                                        )}
                                    </TagList>
                                ) : (
                                    <></>
                                )}
                            </details>
                        </TagGroup>
                        <TagGroup
                            selectionMode="multiple"
                            escapeKeyBehavior="none"
                            selectedKeys={props.colorArrayFilter}
                            onSelectionChange={props.setColorArrayFilter}
                            aria-label={__("reader.annotations.filter.filterByColor")}
                            style={{ marginBottom: "20px" }}
                        >
                            <details className={stylesAnnotations.annotations_filter_section} open id="annotationListColorDetails">
                                <summary className={stylesAnnotations.annotations_filter_tagGroup}>
                                    <Label style={{ fontSize: "13px" }}>
                                        {__("reader.annotations.filter.filterByColor")}
                                    </Label>
                                </summary>
                                <div className={stylesAnnotations.annotations_filter_actions}>
                                    <button
                                        type="button"
                                        aria-label={`${__("reader.annotations.filter.all")}: ${__("reader.annotations.filter.filterByColor")}`}
                                        style={{ width: "fit-content", minWidth: "unset" }}
                                        className={
                                            props.colorArrayFilter === "all"
                                                ? stylesButtons.button_primary_blue
                                                : stylesButtons.button_secondary_blue
                                        }
                                        onClick={() => {
                                            props.setColorArrayFilter("all");
                                        }}
                                    >
                                        {__("reader.annotations.filter.all")}
                                    </button>
                                    <button
                                        type="button"
                                        aria-label={`${__("reader.annotations.filter.none")}: ${__("reader.annotations.filter.filterByColor")}`}
                                        style={{ width: "fit-content", minWidth: "unset" }}
                                        className={stylesButtons.button_secondary_blue}
                                        onClick={() => {
                                            props.setColorArrayFilter(new Set([]));
                                        }}
                                    >
                                        {__("reader.annotations.filter.none")}
                                    </button>
                                </div>
                                <TagList items={props.colorSet} className={stylesAnnotations.annotations_filter_taglist}>
                                    {(item) => (
                                        <Tag
                                            className={stylesAnnotations.annotations_filter_color}
                                            id={item.hex}
                                            textValue={item.name}
                                        >
                                            <span aria-hidden style={{ backgroundColor: item.hex }} />
                                            {item.name}
                                        </Tag>
                                    )}
                                </TagList>
                            </details>
                        </TagGroup>
                        {props.selectDrawtypesOptions && props.setDrawTypeArrayFilter ? (
                            <TagGroup
                                selectionMode="multiple"
                                escapeKeyBehavior="none"
                                selectedKeys={props.drawTypeArrayFilter}
                                onSelectionChange={props.setDrawTypeArrayFilter}
                                aria-label={__("reader.annotations.filter.filterByDrawtype")}
                                style={{ marginBottom: "20px" }}
                            >
                                <details className={stylesAnnotations.annotations_filter_section} open id="annotationListDrawDetails">
                                    <summary className={stylesAnnotations.annotations_filter_tagGroup}>
                                        <Label style={{ fontSize: "13px" }}>
                                            {__("reader.annotations.filter.filterByDrawtype")}
                                        </Label>
                                    </summary>
                                    <div className={stylesAnnotations.annotations_filter_actions}>
                                        <button
                                            type="button"
                                            aria-label={`${__("reader.annotations.filter.all")}: ${__("reader.annotations.filter.filterByDrawtype")}`}
                                            style={{ width: "fit-content", minWidth: "unset" }}
                                            className={
                                                props.drawTypeArrayFilter === "all"
                                                    ? stylesButtons.button_primary_blue
                                                    : stylesButtons.button_secondary_blue
                                            }
                                            onClick={() => {
                                                props.setDrawTypeArrayFilter("all");
                                            }}
                                        >
                                            {__("reader.annotations.filter.all")}
                                        </button>
                                        <button
                                            type="button"
                                            aria-label={`${__("reader.annotations.filter.none")}: ${__("reader.annotations.filter.filterByDrawtype")}`}
                                            style={{ width: "fit-content", minWidth: "unset" }}
                                            className={stylesButtons.button_secondary_blue}
                                            onClick={() => {
                                                props.setDrawTypeArrayFilter(new Set([]));
                                            }}
                                        >
                                            {__("reader.annotations.filter.none")}
                                        </button>
                                    </div>
                                    <TagList
                                        items={props.selectDrawtypesOptions}
                                        className={stylesAnnotations.annotations_filter_taglist}
                                    >
                                        {(item) => (
                                            <Tag
                                                id={item.name}
                                                className={stylesAnnotations.annotations_filter_drawtype}
                                                textValue={item.textValue}
                                            >
                                                <SVG ariaHidden svg={item.svg} />
                                                <VisuallyHidden>{item.textValue}</VisuallyHidden>
                                            </Tag>
                                        )}
                                    </TagList>
                                </details>
                            </TagGroup>
                        ) : (
                            <></>
                        )}
                        <TagGroup
                            selectionMode="multiple"
                            escapeKeyBehavior="none"
                            selectedKeys={props.creatorArrayFilter}
                            onSelectionChange={props.setCreatorArrayFilter}
                            aria-label={__("reader.annotations.filter.filterByCreator")}
                            style={{ marginBottom: "20px" }}
                        >
                            <details className={stylesAnnotations.annotations_filter_section} id="annotationListCreator" open={!!props.selectCreatorOptions.length}>
                                <summary
                                    className={stylesAnnotations.annotations_filter_tagGroup}
                                    style={{
                                        pointerEvents: !props.selectCreatorOptions.length ? "none" : "auto",
                                    }}
                                    aria-disabled={!props.selectCreatorOptions.length}
                                    tabIndex={!props.selectCreatorOptions.length ? -1 : 0}
                                >
                                    <Label style={{ fontSize: "13px" }}>
                                        {__("reader.annotations.filter.filterByCreator")}
                                    </Label>
                                </summary>
                                <div className={stylesAnnotations.annotations_filter_actions}>
                                    <button
                                        type="button"
                                        aria-label={`${__("reader.annotations.filter.all")}: ${__("reader.annotations.filter.filterByCreator")}`}
                                        disabled={!props.selectCreatorOptions.length}
                                        style={{ width: "fit-content", minWidth: "unset" }}
                                        className={
                                            props.creatorArrayFilter === "all"
                                                ? stylesButtons.button_primary_blue
                                                : stylesButtons.button_secondary_blue
                                        }
                                        onClick={() => {
                                            props.setCreatorArrayFilter("all");
                                        }}
                                    >
                                        {__("reader.annotations.filter.all")}
                                    </button>
                                    <button
                                        type="button"
                                        aria-label={`${__("reader.annotations.filter.none")}: ${__("reader.annotations.filter.filterByCreator")}`}
                                        disabled={!props.selectCreatorOptions.length}
                                        style={{ width: "fit-content", minWidth: "unset" }}
                                        className={stylesButtons.button_secondary_blue}
                                        onClick={() => {
                                            props.setCreatorArrayFilter(new Set([]));
                                        }}
                                    >
                                        {__("reader.annotations.filter.none")}
                                    </button>
                                </div>
                                <TagList
                                    items={props.selectCreatorOptions}
                                    className={stylesAnnotations.annotations_filter_taglist}
                                    style={{ margin: !props.selectCreatorOptions.length ? "0" : "20px 0" }}
                                >
                                    {(item) => (
                                        <Tag
                                            className={stylesAnnotations.annotations_filter_tag}
                                            id={item.name}
                                            textValue={item.name}
                                        >
                                            {item.name}
                                        </Tag>
                                    )}
                                </TagList>
                            </details>
                        </TagGroup>
                    </FocusScope>
                </PopoverDialog>
            </Popover>
        </DialogTrigger>
    );
};

export default FilterPopover;
