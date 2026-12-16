// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import { ipcRenderer } from "electron";
import { syncIpc } from "readium-desktop/common/ipc";
import { ActionWithSender, SenderType } from "readium-desktop/common/models/sync";
import { IRendererCommonRootState } from "readium-desktop/common/redux/states/rendererCommonRootState";
import { ActionSerializer } from "readium-desktop/common/services/serializer";
import { UnknownAction, Dispatch, MiddlewareAPI } from "redux";
import { IReaderRootState } from "readium-desktop/common/redux/states/renderer/readerRootState";
import { customizationActions, toastActions } from "readium-desktop/common/redux/actions";
import { ToastType } from "readium-desktop/common/models/toast";
import { getTranslator } from "readium-desktop/common/services/translator";

export function syncFactory(SYNCHRONIZABLE_ACTIONS: string[]) {

    return (store: MiddlewareAPI<Dispatch<UnknownAction>, IRendererCommonRootState>) =>
        (next: (action: unknown) => unknown) => // Dispatch<ActionWithSender>
            ((action: unknown) => { // ActionWithSender

                // Does this action must be sent to the main process
                if (SYNCHRONIZABLE_ACTIONS.indexOf((action as ActionWithSender).type) === -1) {
                    // Do not send
                    return next(action);
                }

                if ((action as ActionWithSender).sender && (action as ActionWithSender).sender.type === SenderType.Main) {
                    // Do not send in loop an action already sent by main process
                    return next(action);
                }

                if ((action as ActionWithSender).type === customizationActions.requestActivation.ID &&
                    store.getState().customization.lock.state !== "IDLE") {
                    return store.dispatch(toastActions.openRequest.build(ToastType.Info,
                        getTranslator().translate("message.notifications.profileBusy")));
                }

                // Send this action to the main process
                ipcRenderer.send(syncIpc.CHANNEL, {
                    type: syncIpc.EventType.RendererAction,
                    payload: {
                        action: ActionSerializer.serialize(action as ActionWithSender),
                    },
                    sender: {
                        type: SenderType.Renderer,
                        identifier: store.getState().win.identifier,
                        reader_pubId: (store.getState() as unknown as IReaderRootState)?.reader.info?.publicationIdentifier,
                    },
                } as syncIpc.EventPayload);

                return next(action);
            });

}
