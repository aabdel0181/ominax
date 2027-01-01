import { enabledEnvironmentIds } from "@t3tools/client-runtime/state/connections";
import { groupUpdates } from "@t3tools/client-runtime/state/grouped-updates";
import * as Atom from "effect/reactivity/Atom";

import { environmentCatalog } from "../connection/catalog";
import { hasCloudPublicConfig } from "../features/cloud/publicConfig";
import { launchFreshAtom } from "./launch-fresh";
import { environmentServerConfigsAtom, serverEnvironment } from "./server";
import { environmentSession } from "./session";
import { createThreadRowPermissionsAtom } from "./thread-row-permissions";
import { threadHandoffEnvironment } from "./threadHandoff";

const enabledEnvironmentIdsAtom = Atom.make((get) =>
  Array.from(enabledEnvironmentIds(get(environmentCatalog.catalogValueAtom))),
).pipe(Atom.withLabel("thread-row-permissions:environment-ids"));
const NO_GUEST_SHARE = Atom.make(false).pipe(
  Atom.withLabel("thread-row-permissions:no-guest-share"),
);

// Every machine's session loads as it connects, and each one redrew the whole list.
export const threadRowPermissionsAtom = groupUpdates(
  createThreadRowPermissionsAtom({
    launchFreshAtom,
    environmentIdsAtom: enabledEnvironmentIdsAtom,
    configsAtom: environmentServerConfigsAtom,
    sessionStateAtom: environmentSession.sessionStateAtom,
    // Guest links need T3 Connect, which OminaX builds without cloud config lack (D37).
    guestSharePermissionAtom: hasCloudPublicConfig()
      ? serverEnvironment.createGuestShare.permissionAtom
      : () => NO_GUEST_SHARE,
    moveThreadPermissionAtom: threadHandoffEnvironment.start.permissionAtom,
  }),
);
