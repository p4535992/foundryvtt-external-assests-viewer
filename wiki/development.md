# Developing External Assets Viewer

The project uses the [JavaScript and Vite template](https://github.com/p4535992/foundryvtt-module-template/tree/1292b7d9f6fead06de96a2bff86fb58a23d70830). The Foundry ID is **`external-assests-viewer`**. Keep this exact spelling in module paths, settings, translation roots and API calls. The display name is **External Assets Viewer**.

## Local setup

Use Node.js 24.24.0 and npm 11.21.3 as specified in `.nvmrc` and `package.json`.

```sh
npm ci
npm run check
```

The install step configures the template's pre-commit formatting hook in a local clone if no other hook path is configured. To skip install scripts, use `npm ci --ignore-scripts`.

The checks cover linting, formatting, translations, generated types, API documentation, tests, a production build and distribution validation. For a build alone, run `npm run build`. Vite produces `dist/external-assests-viewer/`.

## Run in Foundry VTT 14

Copy the built directory into `Data/modules/` or link it for development.

1. Copy `foundryconfig.example.json` to `foundryconfig.json`. Set `dataPath` to the absolute path of Foundry's **Data** directory. Set `versions.14.entry` if you use the Node launcher.
2. Run `npm run dev` followed by `npm run link`. For incremental builds, use `npm run watch` and reload the world after changes.
3. Start Foundry normally or use `npm run foundry -- --version 14` with the configured launcher.
4. Enable **External Assets Viewer** in a test world. Run the [status macro](api/api.md), toggle debug logging and reload the browser to check that the setting persists.

## Adding a media provider

The [AssetProvider class](../src/scripts/providers/asset-provider.js) defines the common contract. The [provider registry](../src/scripts/providers/registry.js) supplies both the GM menu and the URL resolver. Each provider has a stable settings ID and a stateless implementation. Keep credentials local to a single operation.

1. Implement `normalize` for the settings field and `resolve` for direct HTTPS links. Return a decoded filename separately from the API endpoint. Only GM transfers may use a null filename for an opaque file ID.
2. Implement the authentication headers and credential fields the provider needs. The default delivery method is GM transfer. For temporary links extend `TemporaryLinkProvider`. Amazon S3, MinIO and Cloudflare R2 each extend `S3CompatibleProvider` to share signing and session-token handling.
3. Register the provider and add its example to both language files. Keep format checks in [media-formats.js](../src/scripts/providers/media-formats.js) and source ownership, cache management and socket transfers in [origins.js](../src/scripts/origins.js).
4. Test supported and unsupported filenames, untrusted MIME types, GM-only credentials and the player delivery method in `tests/runtime.test.js`.

## Source and packaging

The manifest in `src/module.json`, the npm package and `src/scripts/constants.js` share a version. The entry point `src/module.js` binds Foundry's `init`, `setup` and `ready` hooks. The settings application uses `src/templates/module-settings.hbs`, `src/styles/module.scss` and the translations in `src/lang/`.

To prepare a local ZIP and verify it, use a version with a dated entry in [CHANGELOG.md](../CHANGELOG.md).

```sh
npm run release:package -- --tag 14.0.0 --repository p4535992/foundryvtt-external-assests-viewer
npm run verify:package -- --artifacts artifacts --tag 14.0.0 --repository p4535992/foundryvtt-external-assests-viewer
```

The commands write and verify `artifacts/module.zip` and `artifacts/module.json` locally. Publishing is a separate manual workflow. The manifest's GitHub install links become available after publication.

Use `npm run upstream:check` to compare the template files tracked in `upstream.json` with the upstream repository. The command only reports changes.
