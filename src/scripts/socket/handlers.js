/**
 * Register built-in native and positional query actions.
 * @module
 */

/** @import { ModuleStatus, QueryUser } from "../types.js" */

import { moduleApi } from "../api.js";
import { clearAssetCache } from "../asset-cache.js";
import { requestAsset } from "../origins.js";
import { moduleSocket } from "./module-socket.js";

/**
 * Read diagnostics for the client receiving this query.
 * @returns {ModuleStatus}
 */
function getStatus() {
  return moduleApi.getStatus();
}

/**
 * Allow active callers to request module status.
 * @param {QueryUser} user
 * @returns {boolean}
 */
function allowActiveUser(user) {
  return user.active;
}

/**
 * Register native and positional actions on this client during init.
 * @returns {void}
 */
export function registerSocketHandlers() {
  // The native transport's default authorization requires a verified GM sender.
  moduleSocket.register("clearAssetCache", clearAssetCache);
  moduleSocket.register("requestAsset", requestAsset, {
    authorize: (user) => user.active && user.can("QUERY_USER") && game.user.isGM,
  });
  moduleSocket.register("getStatus", getStatus, { authorize: allowActiveUser });
  moduleSocket.compat.register("getStatus", getStatus, { authorize: allowActiveUser });
}
