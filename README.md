# External Assets Viewer

External Assets Viewer is in early development for Foundry VTT 14. This first build lets you check that the module starts, change diagnostic settings and query its status from a macro. Browsing and previewing external assets are still planned.

## Installation

The module works with any game system and has no required add-on dependencies. Its settings are available in English and Italian.

1. Extract the built `module.zip` into your Foundry user data directory under `Data/modules/`. The archive includes the module folder. Check that the manifest is at `Data/modules/external-assests-viewer/module.json`.
2. Restart Foundry, open a world and enable **External Assets Viewer** under **Manage Modules**.
3. In **Configure Settings → External Assets Viewer**, enable debug logging to see diagnostic messages in your browser console. This preference applies to your client.

## Check the connection

Run this script macro in an active world to check the local module status and open its settings window.

```js
const api = game.modules.get("external-assests-viewer").api;
await api.whenReady;
console.log(api.getStatus());
await api.openSettings();
```

See the [API guide](wiki/api/api.md) for GM status queries and the [development guide](wiki/development.md) to build from source. Report problems on [GitHub Issues](https://github.com/p4535992/foundryvtt-external-assests-viewer/issues).

## Credits and license

Based on the [Foundry VTT module template](https://github.com/p4535992/foundryvtt-module-template) by p4535992 and the original template by Derek Fredrickson. See the [MIT license](LICENSE) and [third-party notices](THIRD_PARTY_NOTICES.md) for the bundled libWrapper shim, optional libWrapper module and Foundry VTT terms.
