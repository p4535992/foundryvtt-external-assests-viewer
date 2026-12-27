# External Assets Viewer

> [!NOTE]
> Please [report any issues or feature requests here](https://github.com/p4535992/foundryvtt-external-assets-viewer/issues)!

External Assets Viewer loads private media from direct HTTPS links in Foundry VTT 14. A GM configures the sources once per world. Players use the original links without a separate login prompt. Unmatched URLs follow Foundry's normal loading path.

## Why we built this module

We built External Assets Viewer so GMs and creators can use maps, tokens, audio, and video from private storage without making those files public or uploading a second copy to Foundry.

For example, you can use a map from a private S3 bucket as a scene background. The GM's browser signs the request for that map, and the secret key stays in the GM's tab. Use read-only credentials scoped to the files you have permission to share with everyone at the table. See [Sharing and limits](#sharing-and-limits).

## Installation

The module works with any game system and has no required add-on dependencies. Its settings are available in English and Italian.

1. Extract the built `module.zip` into your Foundry user data directory under `Data/modules/`. The archive includes the module folder. Check that the manifest is at `Data/modules/external-assets-viewer/module.json`.
2. Restart Foundry, open a world and enable **External Assets Viewer** under **Manage Modules**.
3. As GM, open **Configure Settings → External Assets Viewer → Manage sources**.

## Connect a source

Choose a service, enter the project, host or file link and supply read-only credentials. Confirm the sharing notice and save. Repeat for additional sources. Use the key button to replace a credential and the trash button to remove a source.

For example, set **GitHub** to `team/maps` with a fine-grained token limited to that repository and **Contents: Read-only**. Paste `https://github.com/team/maps/blob/main/rooms/hall.webp` into a scene background field. The module retrieves the file through GitHub's Contents API.

| Service           | Source to configure                                                                 | Credential                                          |
| ----------------- | ----------------------------------------------------------------------------------- | --------------------------------------------------- |
| GitHub            | `owner/repository` or the project URL on github.com                                 | Read-only token                                     |
| GitLab            | `group/project` or the project URL on gitlab.com, including subgroups               | Project token with repository read access           |
| Google Drive      | One file link such as `https://drive.google.com/file/d/ID/view`                     | OAuth access token for that file                    |
| Dropbox           | One file link such as `https://www.dropbox.com/scl/fi/ID/map.webp`                  | OAuth token with shared-link and file read access   |
| Amazon S3         | Regional bucket host such as `maps.s3.eu-west-1.amazonaws.com` and signing region   | Access key ID, secret and optional session token    |
| MinIO             | Exact endpoint such as `minio.example.org:9000` and the deployment's signing region | Access key ID, secret and optional session token    |
| Cloudflare R2     | S3 API host such as `account-id.r2.cloudflarestorage.com`                           | R2 access key ID, secret and optional session token |
| HTTPS · Bearer    | Exact host such as `media.example.org`                                              | Read-only Bearer token                              |
| HTTPS · X-API-Key | Exact host such as `cdn.example.org`                                                | Read-only API key                                   |

Use GitHub blob, raw or Contents URLs and GitLab blob or raw URLs. For branch names containing slashes use GitHub's Contents URL with a `ref` parameter. A project rule takes precedence over a host rule. Generic host rules cover all paths on that exact host. Existing S3 links signed with `X-Amz-Signature` pass through unchanged.

## Provider strategies

The module selects the delivery method automatically. Keep the original HTTPS URL in the Foundry field. The GM who configured the source can fetch the file locally. Other clients ask that GM for access through a [Foundry user query](https://foundryvtt.com/api/v14/classes/foundry.documents.User.html#query). No extra server, asset proxy or upload to Foundry's Data folder is required.

| Provider              | Preferred delivery to players | How it works                                                                                                                                                                                                                        |
| --------------------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Amazon S3             | Signed Request                | The GM signs a GET for one object. The player downloads it directly.                                                                                                                                                                |
| MinIO                 | Signed Request                | Select **MinIO**. The editor suggests `us-east-1`. Change it to match the [site region](https://docs.min.io/aistor/reference/aistor-server/settings/site/) when needed.                                                             |
| Cloudflare R2         | Signed Request                | Select **Cloudflare R2**. The signing region is fixed to [`auto`](https://developers.cloudflare.com/r2/api/s3/api/).                                                                                                                |
| Private GitHub        | Temporary URL                 | The GM requests a fresh `download_url` from the [Contents API](https://docs.github.com/en/rest/repos/contents#get-repository-content). GM transfer is the fallback.                                                                 |
| Dropbox               | Temporary URL when supported  | The GM resolves the shared file and requests a [temporary link](https://dropbox-sdk-python.readthedocs.io/en/latest/api/dropbox.html#dropbox.dropbox.Dropbox.files_get_temporary_link). Otherwise the GM transfers the shared file. |
| Private GitLab        | GM Socket Transfer            | The GM reads the [raw repository file](https://docs.gitlab.com/api/repository_files/#retrieve-a-raw-file-from-a-repository).                                                                                                        |
| Google Drive          | GM Socket Transfer            | The GM downloads one [Drive file](https://developers.google.com/workspace/drive/api/guides/manage-downloads) with `alt=media`. Google Workspace document export is unsupported.                                                     |
| Generic HTTPS Bearer  | GM Socket Transfer            | The GM sends the Bearer token only to the configured host.                                                                                                                                                                          |
| Generic HTTPS API key | GM Socket Transfer            | The GM sends the `X-API-Key` header only to the configured host.                                                                                                                                                                    |

**Signed Request.** Amazon S3, MinIO and Cloudflare R2 have separate entries in the provider list. Existing `s3` sources keep working under **Amazon S3**. Use this option with an explicit signing region for other S3-compatible services too. Only one host rule may use a given host and port. For path-style MinIO or R2 links, include the bucket in the asset URL and enter only the host in settings. For example, use `account-id.r2.cloudflarestorage.com` with [region `auto`](https://developers.cloudflare.com/r2/api/s3/api/) and an asset path such as `/maps/rooms/hall.webp`. With [AWS session credentials](https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-create-signed-request.html), a signed request also needs the session token. In that case the GM executes the signed GET and transfers the file through Foundry to keep the token private.

**Temporary URL.** The player fetches the link into memory without provider credentials. GitHub links expire and are intended for one download. Dropbox links can remain usable for four hours. If the provider cannot issue a compatible link, the GM transfers the file. If the player's direct download fails, the module retries once through the GM. It never writes the temporary URL back to the world.

**GM Socket Transfer.** The GM downloads the file once into the in-memory cache. Each requesting player receives the bytes in chunks through Foundry. This uses the GM's upload bandwidth and the Foundry server connection. The transfer limit is 128 MiB per file. If the GM clears the cache or the file is evicted during a transfer, reopen the asset to start again.

## Sharing and limits

**All private sources use the same media rules.** The module reads Foundry's supported [image](https://foundryvtt.com/api/v14/variables/CONST.IMAGE_FILE_EXTENSIONS.html), [audio](https://foundryvtt.com/api/v14/variables/CONST.AUDIO_FILE_EXTENSIONS.html) and [video](https://foundryvtt.com/api/v14/variables/CONST.VIDEO_FILE_EXTENSIONS.html) formats. Both the GM and the player apply the rules.

- GitHub, GitLab, Dropbox, Amazon S3, MinIO and Cloudflare R2 require a supported filename extension before issuing a link, signing a request or transferring a file. The check ignores query parameters and fragments.
- Google Drive file IDs and extensionless generic HTTPS endpoints must return a recognized media `Content-Type` to the GM. A generic endpoint with a filename must also use a supported extension.
- Explicit unsupported response types are rejected. An opaque response such as `application/octet-stream` is accepted only with a supported filename. For direct links and signed GETs, the receiving browser checks the response after the provider has issued the grant.

**Share only sources intended for the whole table.** A player with query permission can request other media within a configured source, even if a particular scene or journal is hidden. Filenames and MIME headers cannot prove what a file contains. Limit the provider credential to read-only access to the shared repository, bucket, prefix or files. Use a dedicated media host for generic HTTPS. Keep passwords and API keys out of document URLs.

The world stores the source type, project, host or file identifier and the configuring GM's user ID. The GM-only menu keeps provider tokens and secret keys in the GM tab's session storage. Other scripts on the same origin can access that storage. Use a trusted Foundry installation over HTTPS. Keep the configuring GM connected and allow players the Foundry `QUERY_USER` permission. Closing the tab or token expiration requires re-entering the credential.

Players can inspect the original URL, temporary links, signed request headers including the S3 access key ID, and the media itself. They can save copies and may be able to reuse a grant until it expires. The GM rechecks the source and credential before returning a pending response. Removing a source or clearing the cache cannot revoke an issued link or erase copies. Revoke compromised credentials at the provider.

The provider must allow browser requests from your Foundry origin through CORS. For S3 allow GET and the signing headers `Authorization`, `x-amz-date`, `x-amz-content-sha256` and, when needed, `x-amz-security-token`. The GM also needs CORS access to the provider API for metadata and transfers. The module rejects redirects and omits cookies.

Supported paths include Pixi image and video textures, Foundry sounds and ordinary images in ApplicationV2 windows. Private media loads into memory, including audio. Prefer smaller files. Browser-native video embeds, CSS backgrounds and third-party loaders can bypass the module. Reopen an asset after changing credentials.

## Clear cached media

Each GM and player tab keeps a temporary cache of private media in memory. Concurrent requests for the same asset share one download. The cache keeps up to 256 entries and 128 MiB per client, evicting the least recently used entries first. Larger files can load through direct downloads without being retained.

As GM, choose **Configure Settings → External Assets Viewer → Manage sources → Clear cache for everyone**. The module clears your tab first, then asks connected clients to do the same. Replacing a credential also triggers a reset, even when the project and host stay the same. A warning indicates missing confirmations. Leaving the world or losing the connection also clears the local module cache.

Media already displayed or playing stays active. The command leaves Foundry’s own texture cache, credentials, source files and saved copies untouched. To refresh a texture that Foundry still has open, reload the world.

## Check the connection

Run this script macro in an active world to check the local module status and open its settings window.

```js
const api = game.modules.get("external-assets-viewer").api;
await api.whenReady;
console.log(api.getStatus());
await api.openSettings();
```

See the [API guide](wiki/api/api.md) for GM status queries and the [development guide](wiki/development.md) to build from source. Report problems on [GitHub Issues](https://github.com/p4535992/foundryvtt-external-assets-viewer/issues).

## Credits and license

Based on the [Foundry VTT module template](https://github.com/p4535992/foundryvtt-module-template) by p4535992 and the original template by Derek Fredrickson. See the [MIT license](LICENSE) and [third-party notices](THIRD_PARTY_NOTICES.md) for the bundled libWrapper shim, optional libWrapper module and Foundry VTT terms.
