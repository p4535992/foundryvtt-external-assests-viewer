/**
 * Manage private media sources from Foundry's module settings.
 * @module
 */

import { MODULE_ID, MODULE_PATH, translationKey } from "../constants.js";
import { listOrigins, normalizeProject, PROVIDERS, saveOrigin } from "../origins.js";
import { getProvider } from "../providers/registry.js";
import { clearWorldCache } from "../asset-cache.js";

/** Register the management menu only for GMs once the world user is available. */
export function registerOriginsMenu() {
  if (!game.user?.isGM) return;
  const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
  const label = (key) => game.i18n.localize(translationKey("Origins." + key));

  /** Edit repository names and session credentials separately. */
  class OriginsApplication extends HandlebarsApplicationMixin(ApplicationV2) {
    static DEFAULT_OPTIONS = {
      id: MODULE_ID + "-origins",
      classes: [MODULE_ID],
      tag: "form",
      window: { title: translationKey("Origins.Title"), icon: "fa-solid fa-folder-tree", resizable: true },
      position: { width: 560, height: "auto" },
      form: { handler: OriginsApplication.submit, closeOnSubmit: false },
      actions: {
        editOrigin: OriginsApplication.editOrigin,
        removeOrigin: OriginsApplication.removeOrigin,
        clearCache: OriginsApplication.clearCache,
      },
    };

    static PARTS = { content: { template: MODULE_PATH + "/templates/origins.hbs" } };

    /** Prepare only display data and localization strings. */
    async _prepareContext(options) {
      if (!game.user?.isGM) throw new Error("GM only.");
      const context = await super._prepareContext(options);
      return {
        ...context,
        providers: Object.entries(PROVIDERS).map(([id, name]) => ({ id, name })),
        origins: listOrigins().map((origin) => ({ ...origin, status: label(origin.connected ? "Active" : "Missing") })),
        labels: Object.fromEntries(
          [
            "Hint",
            "Provider",
            "Save",
            "Edit",
            "Remove",
            "Empty",
            "Region",
            "SessionToken",
            "Consent",
            "ClearCache",
            "CacheHint",
          ].map((key) => [key, label(key)]),
        ),
      };
    }

    /** Clear connected clients without submitting or resetting the source editor. */
    static async clearCache(event, target) {
      if (!game.user?.isGM || target.disabled) return;
      target.disabled = true;
      try {
        const missing = await clearWorldCache();
        if (missing) ui.notifications.warn(game.i18n.format(translationKey("Origins.CachePartial"), { missing }));
        else ui.notifications.info(label("CacheCleared"));
      } catch {
        ui.notifications.warn(label("CacheLocalOnly"));
      } finally {
        target.disabled = false;
      }
    }

    /** Show the expected project or file link format for the selected service. */
    _onRender(context, options) {
      super._onRender(context, options);
      const { provider, project } = this.element.elements;
      const update = () => {
        const adapter = getProvider(provider.value);
        const s3 = adapter.delivery === "signed";
        const host = adapter.scope === "host";
        const region = this.element.elements.region;
        region.value = adapter.defaultRegion ?? "";
        region.readOnly = Boolean(adapter.fixedRegion);
        const fields = this.element.querySelector("[data-s3]");
        fields.hidden = fields.disabled = !s3;
        this.element.querySelector("[data-source-label]").textContent = label(host ? "Host" : "Project");
        this.element.querySelector("[data-token-label]").textContent = s3 ? "Secret Access Key" : label("Token");
        this.element.querySelector("[data-consent]").checked = false;
        const temporary = adapter.delivery === "temporary";
        this.element.querySelector("[data-warning]").textContent = label(
          s3 ? "S3Privacy" : temporary ? "LinkPrivacy" : "Privacy",
        );
        project.placeholder = label("Examples." + provider.value);
        this.element.querySelector("[data-token]").value = "";
        this.element.querySelector("[data-session-token]").value = "";
        this.element.elements.accessKeyId.value = "";
      };
      provider.addEventListener("change", update);
      update();
    }

    /** Add or replace one token without echoing it to the template, logs or world. */
    static async submit(event, form) {
      if (!game.user?.isGM) return;
      const provider = form.elements.provider.value;
      const project = normalizeProject(provider, form.elements.project.value);
      const field = form.querySelector("[data-token]");
      if (!form.querySelector("[data-consent]").checked) return ui.notifications.warn(label("Consent"));
      if (!project) return ui.notifications.warn(label("InvalidProject"));
      if (!field.value.trim()) return ui.notifications.warn(label("Missing"));
      try {
        const missing = await saveOrigin(provider, project, field.value.trim(), {
          accessKeyId: form.elements.accessKeyId.value.trim(),
          region: form.elements.region.value.trim(),
          sessionToken: form.querySelector("[data-session-token]").value.trim(),
        });
        field.value = "";
        form.querySelector("[data-session-token]").value = "";
        await this.render({ force: true });
        ui.notifications.info(label("Saved"));
        if (missing === null) ui.notifications.warn(label("CacheLocalOnly"));
        else if (missing) ui.notifications.warn(game.i18n.format(translationKey("Origins.CachePartial"), { missing }));
      } catch {
        ui.notifications.error(label("SaveError"));
      }
    }

    /** Select a source for token replacement, always starting with a blank password field. */
    static editOrigin(event, target) {
      const { provider, project } = target.closest("[data-project]").dataset;
      this.element.elements.provider.value = provider;
      this.element.elements.provider.dispatchEvent(new Event("change"));
      this.element.elements.project.value = project;
      this.element.querySelector("[data-token]").focus();
    }

    /** Remove both the source and its session credential. */
    static async removeOrigin(event, target) {
      const { provider, project } = target.closest("[data-project]").dataset;
      try {
        await saveOrigin(provider, project, null);
        await this.render({ force: true });
      } catch {
        ui.notifications.error(label("SaveError"));
      }
    }
  }

  game.settings.registerMenu(MODULE_ID, "manageOrigins", {
    name: translationKey("Origins.Title"),
    label: translationKey("Origins.Manage"),
    hint: translationKey("Origins.MenuHint"),
    icon: "fa-solid fa-folder-tree",
    restricted: true,
    type: OriginsApplication,
  });
}
