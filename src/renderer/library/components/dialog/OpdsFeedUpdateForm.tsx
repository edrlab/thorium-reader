// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import * as stylesInputs from "readium-desktop/renderer/assets/styles/components/inputs.scss";
import * as stylesModals from "readium-desktop/renderer/assets/styles/components/modals.scss";
import * as stylesButtons from "readium-desktop/renderer/assets/styles/components/buttons.scss";
import * as stylesCatalogs from "readium-desktop/renderer/assets/styles/components/catalogs.scss";

import * as React from "react";
import * as Dialog from "readium-desktop/renderer/common/components/Dialog";
import * as QuitIcon from "readium-desktop/renderer/assets/icons/baseline-close-24px.svg";
import * as StarIcon from "readium-desktop/renderer/assets/icons/star-icon.svg";
import SVG from "readium-desktop/renderer/common/components/SVG";
import {
    TranslatorProps, withTranslator,
} from "readium-desktop/renderer/common/components/hoc/translator";
import { apiAction } from "readium-desktop/renderer/library/apiAction";
import { IOpdsFeedView } from "readium-desktop/common/views/opds";
import classNames from "classnames";
import { IRendererCommonRootState } from "readium-desktop/common/redux/states/rendererCommonRootState";
import { connect } from "react-redux";
import {
    OPDS_FEED_DEFAULT_COLOR,
    type TOpdsFeedColor,
} from "readium-desktop/common/models/opds";
import { OpdsFeedColorPicker } from "./OpdsFeedColorPicker";

// eslint-disable-next-line @typescript-eslint/no-empty-interface
interface IBaseProps extends TranslatorProps {
}
// IProps may typically extend:
// RouteComponentProps
// ReturnType<typeof mapStateToProps>
// ReturnType<typeof mapDispatchToProps>
// eslint-disable-next-line @typescript-eslint/no-empty-interface
interface IProps extends IBaseProps {
    feed: IOpdsFeedView;
    trigger: React.ReactNode;
}

interface IState {
    title: string | undefined;
    url: string | undefined;
    favorite: boolean | undefined;
    color: TOpdsFeedColor;
    icon: string | undefined;
}

class OpdsFeedUpdateForm extends React.Component<IProps, IState> {
    public state = this.feedValues();

    private feedValues(): IState {
        const { title, url, favorite, color, icon } = this.props.feed;
        return { title, url, favorite, color: color || OPDS_FEED_DEFAULT_COLOR, icon };
    }

    public render(): React.ReactElement<{}> {

        const { __ } = this.props;
        const { title, url, favorite, color } = this.state;
        
        return <Dialog.Root onOpenChange={(open) => {
            if (open) this.setState(this.feedValues());
        }}>
            <Dialog.Trigger asChild>
                {this.props.trigger}
            </Dialog.Trigger>
            <Dialog.Portal className={stylesModals.modal_dialog_overlay}>
                <Dialog.Content className={stylesModals.modal_dialog} aria-describedby={undefined}>
                    <div className={stylesModals.modal_dialog_header}>
                        <Dialog.Title>
                            {__("opds.updateForm.title")}
                        </Dialog.Title>
                        <div>
                            <Dialog.Close asChild>
                                <button data-css-override="" className={stylesButtons.button_transparency_icon} aria-label={__("accessibility.closeDialog")}>
                                    <SVG ariaHidden={true} svg={QuitIcon} />
                                </button>
                            </Dialog.Close>
                        </div>
                    </div>
                    <form className={stylesModals.modal_dialog_body}>
                        <div>
                            <div className={classNames(stylesInputs.form_group, stylesInputs.form_group_catalog)}>
                                <label htmlFor="title">{__("opds.updateForm.name")}</label>
                                <input
                                    className="R2_CSS_CLASS__FORCE_NO_FOCUS_OUTLINE"
                                    id="title"
                                    value={title}
                                    onChange={(e) => this.setState({
                                        title: e.target.value,
                                        // url: this.state.url || this.props.feed.url,
                                    })}
                                    type="text"
                                    aria-label={__("opds.updateForm.name")}
                                    required
                                />
                            </div>
                            <div className={classNames(stylesInputs.form_group, stylesInputs.form_group_catalog)}>
                                <label htmlFor="url">{__("opds.updateForm.url")}</label>
                                <input
                                    className="R2_CSS_CLASS__FORCE_NO_FOCUS_OUTLINE"
                                    id="url"
                                    value={url}
                                    onChange={(e) => this.setState({
                                        // name: this.state.name || this.props.feed.title,
                                        url: e.target.value,
                                    })}
                                    type="text"
                                    aria-label={__("opds.updateForm.url")}
                                    required
                                />
                            </div>
                            <button type="button" onClick={() => this.setState({favorite : !favorite})} className={stylesButtons.button_nav_primary} style={{marginTop: "20px"}}>
                                <SVG svg={StarIcon} ariaHidden className={favorite ? stylesCatalogs.catalog_favorite_icon_true : stylesCatalogs.catalog_favorite_icon_false} />
                                {favorite ? <p>{__("catalog.removeFromFavorites")}</p> :  <p>{__("catalog.AddToFavorites")}</p>}
                            </button>
                            <OpdsFeedColorPicker
                                value={color}
                                onChange={(value) => this.setState({ color: value })}
                            />
                        </div>
                        <div className={stylesModals.modal_dialog_footer}>
                            <Dialog.Close asChild>
                                <button className={stylesButtons.button_secondary_blue}>{__("dialog.cancel")}</button>
                            </Dialog.Close>
                            <Dialog.Close asChild>
                                <button type="submit" disabled={!title || !url} className={stylesButtons.button_primary_blue} onClick={() => this.update()}>{__("opds.updateForm.updateButton")}</button>
                            </Dialog.Close>
                        </div>
                    </form>
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>;
    }

    private update = () => {
        const title = this.state.title;
        const url = this.state.url;
        const favorite = this.state.favorite;
        const color = this.state.color;
        const icon = this.state.icon;
        if (!title || !url) {
            return;
        }
        apiAction("opds/updateFeed", this.props.feed.identifier, {
            title,
            url,
            authenticationUrl: this.props.feed.authenticationUrl,
            favorite,
            color,
            icon,
        }).catch((err) => {
            console.error("Error to fetch api opds/updateFeed", err);
        });
    };

}

const mapStateToProps = (state: IRendererCommonRootState) => ({
    locale: state.i18n.locale, // refresh
});

export default connect(mapStateToProps)(withTranslator(OpdsFeedUpdateForm));
