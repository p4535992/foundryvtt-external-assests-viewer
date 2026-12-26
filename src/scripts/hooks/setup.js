/**
 * Install wrappers and initialize client diagnostics.
 * @module
 */

import { initializeSettings } from "../settings.js";
import { registerOriginsMenu } from "../applications/origins.js";
import { registerCacheCleanup } from "../asset-cache.js";
import { registerMediaLoaders } from "../media.js";
import { moduleSocket } from "../socket/module-socket.js";
import { registerConfiguredWrappers } from "../wrappers.js";

/**
 * Register configured wrappers and initialize client diagnostics.
 * @returns {Promise<void>}
 */
export function onSetup() {
  initializeSettings();
  registerOriginsMenu();
  registerCacheCleanup();
  // Foundry requests playlist and scene assets before the ready hook.
  moduleSocket.activate();
  registerMediaLoaders();
  registerConfiguredWrappers();
}
