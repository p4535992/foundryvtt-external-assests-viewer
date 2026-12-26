/**
 * Exercise settings, hooks and client readiness.
 * @module
 */

import { HandlebarsHelpers } from "../src/scripts/handlebars-helpers.js";
import { AsyncLocalStorage } from "node:async_hooks";
import assert from "node:assert/strict";
import test from "node:test";
import { ModuleApi, moduleApi } from "../src/scripts/api.js";
import { onInit } from "../src/scripts/hooks/init.js";
import { onSetup } from "../src/scripts/hooks/setup.js";
import { onReady } from "../src/scripts/hooks/ready.js";
import { MODULE_ID, MODULE_PATH, MODULE_TITLE, translationKey } from "../src/scripts/constants.js";
import { moduleSocket } from "../src/scripts/socket/module-socket.js";
import { getLibWrapper, LibWrapperFallback } from "../src/scripts/lib/libwrapper-shim.js";
import { configureLogging, reportError } from "../src/scripts/logger.js";
import {
  assetDownload,
  requestAsset,
  listOrigins,
  normalizeProject,
  resolveSource,
  saveOrigin,
} from "../src/scripts/origins.js";
import { registerOriginsMenu } from "../src/scripts/applications/origins.js";
import { AssetProvider } from "../src/scripts/providers/asset-provider.js";
import { getProvider, PROVIDERS } from "../src/scripts/providers/registry.js";
import { registerMediaLoaders, loadSound } from "../src/scripts/media.js";
import { registerSocketHandlers } from "../src/scripts/socket/handlers.js";
import {
  AssetCache,
  cachedMedia,
  clearAssetCache,
  clearWorldCache,
  registerCacheCleanup,
} from "../src/scripts/asset-cache.js";

test("the media cache shares downloads and evicts the least recently used files by size and count", async () => {
  const cache = new AssetCache(6, 2);
  const loads = [];
  const get = (key) =>
    cache.get(key, async () => {
      loads.push(key);
      return new Blob([key]);
    });
  const [a, b] = await Promise.all([get("a"), get("a")]);
  assert.equal(a, b);
  await get("bb");
  await get("a");
  await get("c");
  await get("bb");
  assert.deepEqual(loads, ["a", "bb", "c", "bb"]);
  await get("12345");
  await get("bb");
  await get("1234567");
  await get("1234567");
  await get("bb");
  assert.deepEqual(loads.slice(4), ["12345", "bb", "1234567", "1234567"]);
});

test("clearing during a download leaves existing callers intact and never restores stale data", async () => {
  const cache = new AssetCache();
  const slow = Promise.withResolvers();
  const first = cache.get("map", () => slow.promise);
  cache.clear();
  const fresh = new Blob(["new"]);
  assert.equal(await cache.get("map", async () => fresh), fresh);
  slow.resolve(new Blob(["old"]));
  assert.equal(await (await first).text(), "old");
  assert.equal(await cache.get("map", assert.fail), fresh);
  await assert.rejects(
    cache.get("retry", async () => {
      throw new Error("offline");
    }),
    /offline/,
  );
  assert.equal(await cache.get("retry", async () => fresh), fresh);
});

function createApiController(openApplication) {
  const api = new ModuleApi({ openApplication, socket: null });
  return {
    api,
    markReady: () => api._markReady(),
    fail: (error) => api._failInitialization(error),
  };
}

test("direct links resolve only to supported provider APIs and exact hosts", () => {
  assert.equal(normalizeProject("github", "https://github.com/Team/Maps.git"), "team/maps");
  assert.equal(normalizeProject("github", "https://github.com.example.com/team/maps"), null);
  assert.equal(normalizeProject("bearer", "https://cdn.example.org/path"), null);
  assert.equal(normalizeProject("apiKey", "https://login@cdn.example.org"), null);
  assert.equal(normalizeProject("s3", "*.s3.example.org"), null);
  assert.equal(normalizeProject("bearer", "HTTPS://CDN.example.org:443"), "cdn.example.org");
  for (const raw of [
    "https://github.com/team/maps/blob/main/",
    "https://raw.githubusercontent.com/team/maps/refs/heads/main/",
  ]) {
    const request = resolveSource(raw + "rooms/big%20hall.webp?raw=1");
    assert.equal(request.endpoint, "https://api.github.com/repos/team/maps/contents/rooms/big%20hall.webp?ref=main");
    assert.equal(request.headers.Accept, "application/vnd.github.raw+json");
  }
  assert.equal(
    resolveSource("https://api.github.com/repos/team/maps/contents/item.webp?ref=foo%2Fbar").endpoint,
    "https://api.github.com/repos/team/maps/contents/item.webp?ref=foo%2Fbar",
  );
  assert.equal(
    resolveSource("https://gitlab.com/group/sub/maps/-/raw/main/rooms/hall.webp").endpoint,
    "https://gitlab.com/api/v4/projects/group%2Fsub%2Fmaps/repository/files/rooms%2Fhall.webp/raw?ref=main",
  );
  assert.equal(
    resolveSource("https://drive.google.com/file/d/file_id/view").endpoint,
    "https://www.googleapis.com/drive/v3/files/file_id?alt=media",
  );
  const dropbox = resolveSource("https://www.dropbox.com/scl/fi/abc-123/img.png?rlkey=example&dl=0");
  assert.equal(dropbox.method, "POST");
  assert.equal(
    JSON.parse(dropbox.headers["Dropbox-API-Arg"]).url,
    "https://www.dropbox.com/scl/fi/abc-123/img.png?rlkey=example",
  );
  for (const url of [
    "https://github.com.other.test/a/b/blob/main/c.png",
    "http://github.com/a/b/blob/main/c.png",
    "https://a@github.com/a/b/blob/main/c.png",
    "https://github.com/a/b/blob/main/path%2Fname",
    "https://github.com/a/b/blob/main/%ff",
  ]) {
    assert.equal(resolveSource(url), null);
  }
});

function mediaResponse(data = "mock media", type = "image/png") {
  return new Response(data, { headers: { "Content-Type": type } });
}

function mediaEnvironment(t, respond = () => mediaResponse()) {
  const acting = new AsyncLocalStorage();
  const storage = new Map();
  const menus = new Map();
  const requests = [];
  const replies = [];
  let sources = [];
  let parser;
  const gm = { id: "gm", active: true, isGM: true, can: () => true };
  const player = { id: "player", active: true, isGM: false, can: (key) => key === "QUERY_USER" };
  let local = player;
  const environment = {
    CONFIG: { queries: {} },
    CONST: {
      IMAGE_FILE_EXTENSIONS: { png: "image/png", webp: "image/webp" },
      VIDEO_FILE_EXTENSIONS: { webm: "video/webm", mp4: "video/mp4" },
      AUDIO_FILE_EXTENSIONS: { ogg: "audio/ogg", wav: "audio/wav" },
    },
    Hooks: { on() {} },
    PIXI: {
      ExtensionType: { LoadParser: "loader" },
      extensions: {
        add(value) {
          parser = value;
        },
      },
    },
    sessionStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    },
    foundry: { applications: { api: { ApplicationV2: class {}, HandlebarsApplicationMixin: (base) => base } } },
    game: {
      world: { id: "world" },
      get user() {
        return acting.getStore() ?? local;
      },
      set user(user) {
        local = user;
      },
      users: new Map([
        [gm.id, gm],
        [player.id, player],
      ]),
      settings: {
        get: () => sources,
        async set(ns, key, value) {
          assert.equal(ns, MODULE_ID);
          assert.equal(key, "origins");
          sources = value;
        },
        registerMenu(ns, key, data) {
          menus.set(key, data);
        },
      },
    },
    fetch: async (url, options) => {
      requests.push({ url, options, user: game.user.id });
      return respond(url, options);
    },
  };
  const { game, CONFIG } = environment;
  t.after(clearAssetCache);
  for (const [key, value] of Object.entries(environment)) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    });
  }
  t.after(() => moduleSocket.dispose());
  registerSocketHandlers();
  moduleSocket.activate();
  assert.equal(CONFIG.queries[MODULE_ID + ".authorizeAsset"], undefined);
  gm.query = async (name, payload) => {
    assert.equal(name, MODULE_ID + ".requestAsset");
    const reply = await acting.run(gm, () => CONFIG.queries[name](payload, { user: player }));
    replies.push(reply);
    return JSON.parse(JSON.stringify(reply));
  };
  return { environment, game, CONFIG, storage, gm, player, menus, requests, replies, getParser: () => parser };
}

test("a removed source cannot issue a late link or start a fallback with the old token", async (t) => {
  const pending = Promise.withResolvers();
  const { game, gm, requests } = mediaEnvironment(t, () => pending.promise);
  game.user = gm;
  const src = "https://github.com/team/maps/blob/main/room.png";
  await saveOrigin("github", "team/maps", "original");
  const transfer = requestAsset({ src });
  await saveOrigin("github", "team/maps", null);
  pending.resolve(
    Response.json({
      type: "file",
      download_url: "https://raw.githubusercontent.com/team/maps/main/room.png?token=short",
    }),
  );
  await assert.rejects(transfer, /Source changed/);
  assert.equal(requests.length, 1);
});

test("replacing credentials invalidates the GM blob and requests a cache reset even when routing is unchanged", async (t) => {
  const { environment, game, gm, player, requests } = mediaEnvironment(t);
  game.user = gm;
  const src = "https://cdn.example.org/map.png";
  const clear = [];
  game.users.filter = (filter) => [...game.users.values()].filter(filter);
  environment.foundry.documents = {
    User: {
      queryMany: async (users, name) => {
        clear.push(name);
        return new Map([[player, { status: "fulfilled", value: true }]]);
      },
    },
  };
  await saveOrigin("bearer", "cdn.example.org", "old-token");
  await requestAsset({ src });
  await saveOrigin("bearer", "cdn.example.org", "new-token");
  await requestAsset({ src });
  assert.deepEqual(clear, [MODULE_ID + ".clearAssetCache"]);
  assert.equal(requests.length, 2);
  assert.equal(requests[1].options.headers.Authorization, "Bearer new-token");
});

test("a player cannot request non-media repository files through a direct socket query", async (t) => {
  const { game, gm, player, requests } = mediaEnvironment(t);
  game.user = gm;
  await saveOrigin("github", "team/maps", "private");
  await saveOrigin("gitlab", "team/maps", "private");
  game.user = player;
  for (const src of [
    "https://github.com/team/maps/blob/main/.env",
    "https://api.github.com/repos/team/maps/contents/settings.json?ref=map.png",
    "https://gitlab.com/team/maps/-/blob/main/script.js?download=map.webp",
  ])
    await assert.rejects(gm.query(MODULE_ID + ".requestAsset", { src, relay: true }), /Unsupported repository/);
  assert.equal(requests.length, 0);
});

test("the registry provides one stateless implementation per service including three distinct S3 choices", () => {
  const ids = ["github", "gitlab", "drive", "dropbox", "s3", "minio", "r2", "bearer", "apiKey"];
  assert.deepEqual(Object.keys(PROVIDERS), ids);
  const providers = ids.map(getProvider);
  assert.equal(new Set(providers.map((p) => p.constructor)).size, ids.length);
  assert.ok(providers.every((p) => p instanceof AssetProvider && Object.isFrozen(p)));
  assert.equal(getProvider("__proto__"), undefined);
  assert.equal(normalizeProject("unknown", "cdn.example.org"), null);
  assert.equal(normalizeProject("minio", "https://MINIO.example.org:9000"), "minio.example.org:9000");
  assert.equal(normalizeProject("r2", "https://secret@account.r2.cloudflarestorage.com"), null);
});

test("Amazon S3, MinIO and Cloudflare R2 sign with separate host and region settings", async (t) => {
  const { game, gm, player, requests, replies } = mediaEnvironment(t);
  const cases = [
    ["s3", "bucket.s3.eu-west-1.amazonaws.com", "eu-west-1", "eu-west-1"],
    ["minio", "minio.example.org:9000", undefined, "us-east-1"],
    ["minio", "custom.example.org", "eu-west-2", "eu-west-2"],
    ["r2", "account.r2.cloudflarestorage.com", "us-east-1", "auto"],
  ];
  for (const [provider, host, region, expected] of cases) {
    game.user = gm;
    await saveOrigin(provider, host, "private-secret", { accessKeyId: "EXAMPLE", region });
    const src = "https://" + host + "/bucket/room.png";
    game.user = player;
    await assetDownload(src)();
    const reply = replies.at(-1);
    assert.equal(reply.kind, "signed");
    assert.deepEqual(Object.keys(reply.headers).sort(), ["authorization", "x-amz-content-sha256", "x-amz-date"]);
    assert.match(reply.headers["x-amz-date"], /^\d{8}T\d{6}Z$/);
    assert.match(reply.headers["x-amz-content-sha256"], /^[a-f0-9]{64}$/);
    assert.match(
      reply.headers.authorization,
      /SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[a-f0-9]{64}$/,
    );
    assert.ok(reply.headers.authorization.includes("/" + expected + "/s3/aws4_request"));
    assert.equal(requests.at(-1).url, src);
    assert.equal(requests.at(-1).user, player.id);
  }
  game.user = gm;
  await assert.rejects(
    saveOrigin("r2", "minio.example.org:9000", "secret", { accessKeyId: "EXAMPLE" }),
    /Duplicate host/,
  );
  await assert.rejects(saveOrigin("s3", "other.example.org", "secret", { accessKeyId: "EXAMPLE" }), /Invalid S3/);
  assert.doesNotMatch(JSON.stringify(replies), /private-secret/);
});

test("S3 signs and downloads the same encoded object key, keeping empty path segments", async (t) => {
  const { game, gm, player, requests, replies } = mediaEnvironment(t);
  game.user = gm;
  const host = "minio.example.org:9000";
  await saveOrigin("minio", host, "local-secret", { accessKeyId: "EXAMPLE" });
  const src = "https://" + host + "/maps//Città%20alta/a+(b)!%2520.png?cache=1#test";
  const endpoint = "https://" + host + "/maps//Citt%C3%A0%20alta/a%2B%28b%29%21%2520.png";
  game.user = player;
  await assetDownload(src)();
  assert.equal(requests[0].url, endpoint);
  assert.deepEqual(requests[0].options.headers, replies[0].headers);
  assert.equal(replies[0].kind, "signed");
  assert.equal(assetDownload("https://" + host + "/maps%2Fprivate/a.png"), null);
  assert.equal(assetDownload("https://" + host + "/bad%escape/a.png"), null);
});

test("the GM and socket reject non-media filenames before downloading, signing or requesting a link", async (t) => {
  const { game, gm, player, requests } = mediaEnvironment(t);
  for (const [provider, project, src] of [
    ["github", "team/maps", "https://github.com/team/maps/blob/main/config.json"],
    ["gitlab", "team/maps", "https://gitlab.com/team/maps/-/blob/main/config.json"],
    ["dropbox", "key", "https://www.dropbox.com/scl/fi/key/config%2Ejson?name=map.png"],
    ["s3", "bucket.example.org", "https://bucket.example.org/config.json?name=map.png"],
    ["s3", "storage.example.org", "https://storage.example.org/bucket/file"],
    ["minio", "minio.example.org:9000", "https://minio.example.org:9000/bucket/file.mp4%2Ezip"],
    ["r2", "account.r2.cloudflarestorage.com", "https://account.r2.cloudflarestorage.com/bucket/config.ini"],
    ["apiKey", "api.example.org", "https://api.example.org/.env#map.png"],
    ["bearer", "assets.example.org", "https://assets.example.org/map.png.exe"],
  ]) {
    game.user = gm;
    await saveOrigin(provider, project, "secret", { region: "auto", accessKeyId: "EXAMPLE" });
    await assert.rejects(assetDownload(src)(), /Unsupported/, provider);
    game.user = player;
    for (const relay of [false, true])
      await assert.rejects(gm.query(MODULE_ID + ".requestAsset", { src, relay }), /Unsupported/, provider);
  }
  assert.deepEqual(requests, []);
});

test("file IDs and extensionless HTTPS require a Foundry MIME type before any bytes reach a player", async (t) => {
  let type = "application/octet-stream";
  const { game, gm, player, replies } = mediaEnvironment(t, () => mediaResponse("payload", type));
  game.user = gm;
  await saveOrigin("drive", "abc", "secret");
  await saveOrigin("bearer", "example.org", "secret");
  await saveOrigin("apiKey", "files.example.org", "secret");
  for (const src of [
    "https://drive.google.com/file/d/abc/view",
    "https://example.org/download?id=123",
    "https://files.example.org/media/123",
  ]) {
    for (type of [
      "application/octet-stream",
      "image/unknown",
      "video/x-invalid",
      "audio/unsupported",
      "application/json",
      "",
    ]) {
      game.user = gm;
      await assert.rejects(assetDownload(src)(), /Unsupported media/);
      game.user = player;
      await assert.rejects(assetDownload(src)(), /Unsupported media/);
    }
    type = "image/png; charset=binary";
    assert.equal(await (await assetDownload(src)()).text(), "payload");
  }
  assert.equal(replies.length, 3);
  assert.ok(replies.every((reply) => reply.kind === "chunk"));
});

test("opaque bytes require a known extension and explicit unsupported MIME types fail for signed downloads too", async (t) => {
  let type = "image/heif";
  const { game, gm, player } = mediaEnvironment(t, () => mediaResponse("asset", type));
  game.user = gm;
  await saveOrigin("s3", "bucket.example.org", "secret", { region: "auto", accessKeyId: "EXAMPLE" });
  game.user = player;
  const download = assetDownload("https://bucket.example.org/map%2EWEBP");
  await assert.rejects(download(), /Unsupported media/);
  type = "application/octet-stream";
  assert.equal((await download()).type, "image/webp");
});

test("GM manages multiple sources, players fetch direct media and S3 never returns its secret", async (t) => {
  const { environment, game, CONFIG, storage, gm, player, menus, requests, replies, getParser } = mediaEnvironment(t);
  registerOriginsMenu();
  assert.equal(menus.size, 0);
  await assert.rejects(saveOrigin("github", "team/maps", "unused"), /GM only|Invalid source/);
  game.user = gm;
  registerOriginsMenu();
  assert.equal(menus.get("manageOrigins").restricted, true);
  await saveOrigin("github", "team/maps", "old");
  await saveOrigin("github", "team/maps", "git-example");
  await saveOrigin("apiKey", "cdn.example.org", "api-example");
  await saveOrigin("s3", "bucket.s3.eu-west-1.amazonaws.com", "aws-example", {
    region: "eu-west-1",
    accessKeyId: "EXAMPLE",
  });
  const sources = game.settings.get();
  assert.equal(sources.length, 3);
  assert.equal(storage.size, 3);
  for (const entry of sources) assert.deepEqual(Object.keys(entry).sort(), ["owner", "project", "provider"]);
  assert.equal(JSON.stringify(listOrigins()).includes("git-example"), false);
  const src = "https://github.com/team/maps/blob/main/file.png";
  const s3 = "https://bucket.s3.eu-west-1.amazonaws.com/map.png";
  const signed = await requestAsset({ src: s3 });
  assert.equal(signed.kind, "signed");
  assert.match(signed.headers.authorization, /AWS4-HMAC-SHA256/);
  assert.equal(JSON.stringify(signed).includes("aws-example"), false);
  for (const url of [
    "icons/foo.webp",
    "https://github.com/team/other/blob/main/map.png",
    "https://cdn.example.org.attacker.test/file.png",
    "https://cdn.example.org:81/file.png",
    s3 + "?X-Amz-Signature=signed",
  ])
    assert.equal(assetDownload(url), null);
  await assert.rejects(requestAsset({ src: "https://other.example.org/item" }), /Unknown source/);
  game.user = player;
  assert.deepEqual(listOrigins(), []);
  registerMediaLoaders();
  const parser = getParser();
  assert.equal(parser.test(src), true);
  assert.equal(parser.test("icons/icon.svg"), false);
  await assetDownload(s3)();
  const direct = requests.shift();
  assert.equal(direct.user, player.id);
  assert.equal(direct.url, s3);
  assert.match(direct.options.headers.authorization, /AWS4-HMAC-SHA256/);
  assert.equal(JSON.stringify(replies).includes("aws-example"), false);
  const bytes = await assetDownload(src)();
  assert.equal(await bytes.text(), "mock media");
  assert.equal(requests[0].url, "https://api.github.com/repos/team/maps/contents/file.png?ref=main");
  assert.equal(requests[0].options.headers.Authorization, "Bearer git-example");
  assert.equal(requests[1].options.headers.Accept, "application/vnd.github.raw+json");
  assert.equal(requests[0].options.redirect, "error");
  assert.equal(requests[0].options.credentials, "omit");
  await assetDownload("https://cdn.example.org/test.wav")();
  assert.equal(requests[2].options.headers["X-API-Key"], "api-example");
  assert.ok(requests.every((request) => request.user === gm.id));
  assert.doesNotMatch(JSON.stringify(replies), /git-example|api-example/);
  assert.equal(await loadSound.call({ src: "assets/track.ogg" }, () => "native"), "native");
  const sound = {
    src: "https://cdn.example.org/test.wav",
    context: { decodeAudioData: (data) => ({ text: new TextDecoder().decode(data), length: 10, numberOfChannels: 1 }) },
  };
  await loadSound.call(sound);
  assert.equal(sound.buffer.text, "mock media");
  const clear = CONFIG.queries[MODULE_ID + ".clearAssetCache"];
  await assert.rejects(clearWorldCache(), /GM only/);
  await assert.rejects(clear({ isGM: true }, { user: player }), /not authorized/);
  await loadSound.call(sound);
  assert.equal(requests.length, 3);
  const playing = sound.buffer;
  assert.equal(await clear({}, { user: gm }), true);
  assert.equal(sound.buffer, playing);
  await loadSound.call(sound);
  assert.notEqual(sound.buffer, playing);
  assert.equal(requests.length, 4);

  const socketEvents = new Map();
  game.socket = { on: (name, callback) => socketEvents.set(name, callback) };
  registerCacheCleanup();
  socketEvents.get("disconnect")();
  await loadSound.call(sound);
  assert.equal(requests.length, 5);
  player.can = () => false;
  await assert.rejects(assetDownload(src)(), /QUERY_USER/);
  gm.active = false;
  await assert.rejects(assetDownload(src)(), /online/);
  gm.active = true;
  game.user = gm;
  const makeBlob = async () => new Blob(["asset"]);
  const local = await cachedMedia("blob", src, makeBlob);
  game.users.filter = (filter) => [...game.users.values()].filter(filter);
  environment.foundry.documents = {
    User: {
      queryMany: async (users, name) => {
        assert.deepEqual(users, [player]);
        assert.equal(name, MODULE_ID + ".clearAssetCache");
        return new Map([[player, { status: "rejected", reason: "offline" }]]);
      },
    },
  };
  assert.equal(await clearWorldCache(), 1);
  assert.notEqual(await cachedMedia("blob", src, makeBlob), local);
  player.active = false;
  assert.equal(await clearWorldCache(), 0);
  await saveOrigin("github", "team/maps", null);
  assert.equal(assetDownload(src), null);
  assert.equal(storage.size, 2);
});

test("GitHub and Dropbox give the player only the temporary link and the GM can load locally", async (t) => {
  const gitUrl = "https://raw.githubusercontent.com/team/maps/main/hall.png?token=short";
  const dropUrl = "https://dl.dropboxusercontent.com/apitl/1/short";
  const { game, gm, player, requests, replies } = mediaEnvironment(t, (url, options) => {
    if (url.startsWith("https://api.github.com") && options.headers.Accept.endsWith("object+json"))
      return Response.json({ type: "file", download_url: gitUrl });
    if (url.endsWith("get_shared_link_metadata")) return Response.json({ ".tag": "file", id: "id:one" });
    if (url.endsWith("get_temporary_link")) return Response.json({ link: dropUrl, metadata: { id: "id:one" } });
    return mediaResponse();
  });
  game.user = gm;
  await saveOrigin("github", "team/maps", "git-private");
  await saveOrigin("dropbox", "abc", "drop-private");
  const github = "https://github.com/team/maps/blob/main/hall.png";
  const dropbox = "https://www.dropbox.com/scl/fi/abc/map.png?rlkey=example";
  assert.equal(await (await assetDownload(github)()).text(), "mock media");
  assert.equal(requests.shift().options.headers.Accept, "application/vnd.github.raw+json");
  assert.deepEqual(replies, []);
  game.user = player;
  for (const src of [github, dropbox]) assert.equal(await (await assetDownload(src)()).text(), "mock media");
  assert.deepEqual(replies, [
    { kind: "temporary", url: gitUrl },
    { kind: "temporary", url: dropUrl },
  ]);
  const local = requests.filter((request) => request.user === player.id);
  assert.deepEqual(
    local.map((request) => request.url),
    [gitUrl, dropUrl],
  );
  assert.ok(local.every(({ options }) => Object.keys(options.headers).length === 0 && options.cache === "no-store"));
  assert.equal(requests[0].options.headers.Authorization, "Bearer git-private");
  assert.equal(requests[2].options.headers.Authorization, "Bearer drop-private");
  assert.deepEqual(JSON.parse(requests[2].options.body), { url: dropbox });
  assert.deepEqual(JSON.parse(requests[3].options.body), { path: "id:one" });
});

test("an expired GitHub URL or an incompatible Dropbox link falls back to one GM download", async (t) => {
  const gitUrl = "https://raw.githubusercontent.com/team/maps/main/hall.png?token=expired";
  const { game, gm, player, requests, replies } = mediaEnvironment(t, (url, options) => {
    if (url === gitUrl) return new Response(null, { status: 403 });
    if (options.headers.Accept?.endsWith("object+json")) return Response.json({ type: "file", download_url: gitUrl });
    if (url.endsWith("get_shared_link_metadata")) return Response.json({ ".tag": "file" });
    return mediaResponse();
  });
  game.user = gm;
  await saveOrigin("github", "team/maps", "git-private");
  await saveOrigin("dropbox", "abc", "drop-private");
  game.user = player;
  for (const src of ["https://github.com/team/maps/blob/main/hall.png", "https://www.dropbox.com/s/abc/map.png"])
    assert.equal(await (await assetDownload(src)()).text(), "mock media");
  assert.deepEqual(
    replies.map((reply) => reply.kind),
    ["temporary", "chunk", "chunk"],
  );
  assert.doesNotMatch(JSON.stringify(replies), /git-private|drop-private/);
  assert.deepEqual(
    requests.map((request) => request.user),
    ["gm", "player", "gm", "gm", "gm"],
  );
  assert.equal(requests[2].options.headers.Accept, "application/vnd.github.raw+json");
  assert.equal(requests[4].url, "https://content.dropboxapi.com/2/sharing/get_shared_link_file");
  assert.equal(requests[4].options.method, "POST");
});

test("only the GM sends tokens for GitLab, Drive, generic HTTPS and S3 sessions", async (t) => {
  const { game, gm, player, requests, replies } = mediaEnvironment(t);
  game.user = gm;
  await saveOrigin("gitlab", "group/maps", "private-gitlab");
  await saveOrigin("drive", "file_id", "private-drive");
  await saveOrigin("bearer", "cdn.example.org", "private-cdn");
  await saveOrigin("s3", "storage.example.org", "private-secret", {
    accessKeyId: "EXAMPLE",
    region: "auto",
    sessionToken: "private-session",
  });
  game.user = player;
  for (const url of [
    "https://gitlab.com/group/maps/-/blob/main/hall.png",
    "https://drive.google.com/file/d/file_id/view",
    "https://cdn.example.org/file.webp",
    "https://storage.example.org/my-bucket/map.png",
  ])
    assert.equal(await (await assetDownload(url)()).text(), "mock media");
  assert.equal(requests.length, 4);
  assert.ok(requests.every(({ user }) => user === gm.id));
  assert.ok(replies.every(({ kind }) => kind === "chunk"));
  assert.doesNotMatch(JSON.stringify(replies), /private-|Authorization|x-amz-/i);
  assert.equal(requests[0].options.headers.Authorization, "Bearer private-gitlab");
  assert.equal(requests[1].options.headers.Authorization, "Bearer private-drive");
  assert.equal(requests[2].options.headers.Authorization, "Bearer private-cdn");
  assert.match(requests[3].options.headers.authorization, /auto\/s3\/aws4_request/);
  assert.equal(requests[3].options.headers["x-amz-security-token"], "private-session");
});

test("large transfers reuse the GM cache and reject stale, forged or unauthorized continuations", async (t) => {
  const original = Uint8Array.from({ length: 420_001 }, (_, index) => index % 251);
  const { game, gm, player, requests, replies, CONFIG } = mediaEnvironment(t, () =>
    mediaResponse(original, "audio/ogg"),
  );
  const src = "https://cdn.example.org/long.ogg";
  game.user = gm;
  await saveOrigin("apiKey", "cdn.example.org", "private-api-key");
  game.user = player;
  const media = await assetDownload(src)();
  assert.equal(media.type, "audio/ogg");
  assert.deepEqual(new Uint8Array(await media.arrayBuffer()), original);
  assert.ok(replies.length > 3);
  assert.ok(replies.every(({ data }) => data.length <= 128 * 1024));
  assert.equal((await assetDownload(src)()).size, original.length);
  assert.equal(requests.length, 1);
  game.user = gm;
  const { id, offset } = replies[1];
  await assert.rejects(requestAsset({ src, id: "forged", offset }), /expired/);
  await assert.rejects(requestAsset({ src, id, offset: -1 }), /offset/);
  clearAssetCache();
  await assert.rejects(requestAsset({ src, id, offset }), /unavailable/);
  assert.equal(requests.length, 1);
  await requestAsset({ src });
  await assert.rejects(requestAsset({ src, id, offset }), /expired/);
  player.can = () => false;
  const receive = CONFIG.queries[MODULE_ID + ".requestAsset"];
  await assert.rejects(receive({ src, user: gm.id }, { user: player }), /not authorized/);
  await saveOrigin("apiKey", "cdn.example.org", null);
  await assert.rejects(requestAsset({ src, id, offset }), /Unknown source/);
});

test("untrusted temporary links and provider error bodies are never sent to players", async (t) => {
  const { game, gm, player, requests, replies } = mediaEnvironment(t, (url, options) =>
    options.headers.Accept?.endsWith("object+json")
      ? Response.json({
          type: "file",
          download_url: "https://raw.githubusercontent.com.other.test/team/maps/main/file.png",
        })
      : Response.json({ error: "sensitive provider details" }),
  );
  game.user = gm;
  await saveOrigin("github", "team/maps", "private");
  game.user = player;
  await assert.rejects(assetDownload("https://github.com/team/maps/blob/main/file.png")(), /Unsupported media/);
  assert.deepEqual(replies, []);
  assert.ok(requests.every(({ user }) => user === gm.id));
});

test("the GM refuses oversized transfers and rejects stale or missing source credentials", async (t) => {
  const { game, gm, player, storage, requests, replies } = mediaEnvironment(
    t,
    () => new Response(null, { headers: { "Content-Type": "video/mp4", "Content-Length": "134217729" } }),
  );
  const src = "https://cdn.example.org/movie.mp4";
  game.user = gm;
  await saveOrigin("bearer", "cdn.example.org", "private-token");
  game.user = player;
  await assert.rejects(assetDownload(src)(), /unavailable for GM transfer/);
  storage.clear();
  await assert.rejects(assetDownload(src)(), /reconnect/);
  game.user = gm;
  game.settings.get()[0].owner = "another-gm";
  await assert.rejects(requestAsset({ src }), /Unknown source/);
  assert.equal(requests.length, 1);
  assert.deepEqual(replies, []);
});

test("temporary links for a different file or containing the GM token are discarded", async (t) => {
  const links = [
    "https://raw.githubusercontent.com/team/maps/main/file.png?token=private-token",
    "https://raw.githubusercontent.com/team/maps/main/other/file.png?token=short",
  ];
  const { game, gm, player, requests, replies } = mediaEnvironment(t, (url, options) =>
    options.headers.Accept?.endsWith("object+json")
      ? Response.json({ type: "file", download_url: links.shift() })
      : mediaResponse(),
  );
  game.user = gm;
  await saveOrigin("github", "team/maps", "private-token");
  game.user = player;
  const download = assetDownload("https://github.com/team/maps/blob/main/file.png");
  await download();
  await download();
  assert.deepEqual(
    replies.map((reply) => reply.kind),
    ["chunk", "chunk"],
  );
  assert.ok(requests.every(({ user }) => user === gm.id));
  assert.equal(links.length, 0);
});

test("lifecycle exposes the public API and active socket after services are ready", async (t) => {
  const previousGame = globalThis.game;
  const previousConfig = globalThis.CONFIG;
  const previousFoundry = globalThis.foundry;
  const previousHooks = globalThis.Hooks;
  let phase = "init";
  const registered = [];
  const reads = [];
  const loadedTemplates = [];
  const emitted = [];
  const source = { socket: true, version: "14.0.0" };
  const installedModule = { ...source, toObject: () => ({ ...source }), toJSON: () => ({ ...source }) };
  const user = { id: "current-user", active: true, isGM: false, can: () => true };
  globalThis.game = {
    modules: new Map([[moduleApi.id, installedModule]]),
    user,
    users: new Map([[user.id, user]]),
    settings: {
      registerMenu(namespace, key) {
        assert.equal(phase, "init");
        assert.equal(namespace, MODULE_ID);
        assert.equal(key, "resetDefaults");
      },
      register(namespace, key, options) {
        assert.equal(phase, "init");
        if (key === "origins") {
          assert.equal(options.scope, "world");
          assert.equal(options.config, false);
          assert.deepEqual(options.default, []);
        }
        registered.push({ namespace, key });
      },
      get(namespace, key) {
        if (phase === "init") throw new Error("Settings storage is unavailable during init.");
        reads.push({ namespace, key, phase });
        return false;
      },
    },
  };
  globalThis.CONFIG = { queries: {} };
  globalThis.foundry = {
    applications: {
      api: { DialogV2: class {} },
      handlebars: { loadTemplates: async (templates) => loadedTemplates.push(...templates) },
    },
  };
  const renderHooks = new Map();
  globalThis.Hooks = {
    on: (name, handler) => renderHooks.set(name, handler),
    callAll: (...args) => emitted.push(args),
  };
  t.after(() => {
    moduleSocket.dispose();
    if (previousGame === undefined) delete globalThis.game;
    else globalThis.game = previousGame;
    if (previousConfig === undefined) delete globalThis.CONFIG;
    else globalThis.CONFIG = previousConfig;
    if (previousFoundry === undefined) delete globalThis.foundry;
    else globalThis.foundry = previousFoundry;
    if (previousHooks === undefined) delete globalThis.Hooks;
    else globalThis.Hooks = previousHooks;
    configureLogging({ debug: false });
  });

  onInit();
  assert.equal(installedModule.api, moduleApi);
  assert.ok(installedModule.api instanceof ModuleApi);
  assert.deepEqual(registered, [
    { namespace: MODULE_ID, key: "origins" },
    { namespace: MODULE_ID, key: "debug" },
  ]);
  assert.equal(typeof renderHooks.get("renderSettingsConfig"), "function");
  assert.deepEqual(reads, []);
  assert.equal(moduleApi.ready, false);
  assert.equal(moduleApi.socket.active, false);
  assert.equal(installedModule.socket, true);
  assert.equal(typeof globalThis.CONFIG.queries[`${MODULE_ID}.getStatus`], "function");

  phase = "setup";
  onSetup();
  assert.deepEqual(reads, [{ namespace: moduleApi.id, key: "debug", phase: "setup" }]);

  phase = "ready";
  await onReady();
  assert.equal(await moduleApi.whenReady, moduleApi);
  assert.equal(installedModule.socket, moduleApi.socket);
  assert.equal(installedModule.socket.active, true);
  assert.equal(installedModule.socket.compat, moduleApi.socket.compat);
  assert.equal(installedModule.socket.compat.active, true);
  assert.equal(installedModule.toObject(true).socket, true);
  assert.deepEqual(loadedTemplates, [`${MODULE_PATH}/templates/module-settings.hbs`]);
  assert.deepEqual(emitted, [[`${MODULE_ID}.ready`, moduleApi]]);
  const status = await globalThis.CONFIG.queries[`${MODULE_ID}.getStatus`]({}, { user });
  assert.deepEqual(status, {
    id: MODULE_ID,
    title: MODULE_TITLE,
    version: "14.0.0",
    ready: true,
    status: "ready",
    socketActive: true,
    socketProvider: "foundry",
  });
  assert.deepEqual(await globalThis.CONFIG.queries[`${MODULE_ID}.compat-getStatus`]({ args: [] }, { user }), {
    result: [status],
  });
});

test("the public API waits for initialization and coalesces simultaneous opens", async () => {
  let openCount = 0;
  let completeOpen;
  let signalStarted;
  const started = new Promise((resolve) => {
    signalStarted = resolve;
  });
  const application = { id: "settings" };
  const controller = createApiController(() => {
    openCount += 1;
    signalStarted();
    return new Promise((resolve) => {
      completeOpen = resolve;
    });
  });

  const first = controller.api.open();
  const second = controller.api.openSettings();
  await Promise.resolve();
  assert.equal(openCount, 0);
  assert.equal(controller.api.ready, false);

  controller.markReady();
  controller.markReady();
  assert.equal(await controller.api.whenReady, controller.api);
  await started;
  assert.equal(openCount, 1);
  completeOpen(application);
  assert.deepEqual(await Promise.all([first, second]), [application, application]);
  assert.equal(controller.api.status, "ready");
});

test("error reporting preserves a startup failure even if UI services are unavailable", (t) => {
  const previousGame = globalThis.game;
  const previousUi = globalThis.ui;
  const previousError = console.error;
  const previousWarn = console.warn;
  const logged = [];
  globalThis.game = {
    i18n: {
      format() {
        throw new Error("Localization is unavailable.");
      },
    },
  };
  globalThis.ui = {
    notifications: {
      error() {
        throw new Error("Notifications are unavailable.");
      },
    },
  };
  console.error = (...values) => {
    logged.push(values);
  };
  console.warn = () => {};
  t.after(() => {
    if (previousGame === undefined) delete globalThis.game;
    else globalThis.game = previousGame;
    if (previousUi === undefined) delete globalThis.ui;
    else globalThis.ui = previousUi;
    console.error = previousError;
    console.warn = previousWarn;
  });

  const original = new Error("Registration failed.");
  assert.doesNotThrow(() => reportError("Initialization", original));
  assert.equal(logged[0].at(-1), original);
});

test("an initialization failure rejects waiting callers and cannot become ready", async () => {
  let opened = false;
  const controller = createApiController(() => {
    opened = true;
  });
  const expected = new Error("Template loading failed");
  const waitingOpen = assert.rejects(controller.api.open(), (error) => error === expected);
  const waitingReady = assert.rejects(controller.api.whenReady, (error) => error === expected);

  controller.fail(expected);
  controller.markReady();
  await Promise.all([waitingOpen, waitingReady]);
  assert.equal(controller.api.status, "failed");
  assert.equal(controller.api.error, expected);
  assert.equal(opened, false);
});

test("a window-opening failure can be retried without corrupting readiness", async () => {
  let attempts = 0;
  const application = { id: "recovered" };
  const controller = createApiController(() => {
    attempts += 1;
    if (attempts === 1) throw new Error("Rendering failed");
    return application;
  });
  controller.markReady();

  await assert.rejects(controller.api.open(), /Rendering failed/);
  assert.equal(await controller.api.open(), application);
  assert.equal(attempts, 2);
  assert.equal(controller.api.ready, true);
});

test("the public API reports the installed package version", (t) => {
  const previous = globalThis.game;
  const controller = createApiController(() => {});
  globalThis.game = {
    modules: new Map([[controller.api.id, { version: "2.3.4" }]]),
  };
  t.after(() => {
    if (previous === undefined) delete globalThis.game;
    else globalThis.game = previous;
  });
  assert.equal(controller.api.version, "2.3.4");
});

test("the settings application manages the real client debug setting", async (t) => {
  const previousGame = globalThis.game;
  const previousFoundry = globalThis.foundry;
  let debug = false;
  const writes = [];
  const renders = [];
  class ApplicationV2 {
    async _prepareContext() {
      return { inherited: true };
    }
    async render(options) {
      renders.push(options);
      return this;
    }
  }
  globalThis.foundry = {
    applications: { api: { ApplicationV2, HandlebarsApplicationMixin: (Base) => class extends Base {} } },
  };
  globalThis.game = {
    modules: new Map([[MODULE_ID, { version: "14.0.0", bugs: "https://github.com/example/renamed-module/issues" }]]),
    settings: {
      get(namespace, key) {
        assert.equal(namespace, MODULE_ID);
        assert.equal(key, "debug");
        return debug;
      },
      async set(namespace, key, value) {
        writes.push({ namespace, key, value });
        debug = value;
        return value;
      },
    },
  };
  t.after(() => {
    if (previousGame === undefined) delete globalThis.game;
    else globalThis.game = previousGame;
    if (previousFoundry === undefined) delete globalThis.foundry;
    else globalThis.foundry = previousFoundry;
  });

  const { ModuleSettingsApplication } = await import("../src/scripts/applications/module-settings.js");
  const application = new ModuleSettingsApplication();
  const context = await application._prepareContext({});
  assert.equal(context.inherited, true);
  assert.equal(context.moduleTitle, MODULE_TITLE);
  assert.equal(context.enabled, false);
  assert.equal(context.issueTrackerUrl, "https://github.com/example/renamed-module/issues");
  assert.equal(context.labels.reportIssue, translationKey("Settings.ReportIssue"));
  assert.equal(context.labels.toggle, translationKey("Application.EnableDebug"));
  assert.equal(ModuleSettingsApplication.DEFAULT_OPTIONS.id, `${MODULE_ID}-settings`);
  assert.equal(ModuleSettingsApplication.PARTS.content.template, `${MODULE_PATH}/templates/module-settings.hbs`);

  let prevented = false;
  const button = { disabled: false };
  await ModuleSettingsApplication.toggleDebug.call(application, { preventDefault: () => (prevented = true) }, button);
  assert.equal(prevented, true);
  assert.equal(button.disabled, false);
  assert.deepEqual(writes, [{ namespace: MODULE_ID, key: "debug", value: true }]);
  assert.deepEqual(renders, [{ force: false }]);
  const refreshed = await application._prepareContext({});
  for (const bugs of [undefined, "invalid", "javascript:void(0)"]) {
    globalThis.game.modules.get(MODULE_ID).bugs = bugs;
    assert.equal((await application._prepareContext({})).issueTrackerUrl, null);
  }
  assert.equal(refreshed.enabled, true);
  assert.equal(refreshed.labels.toggle, translationKey("Application.DisableDebug"));
});

test("the fallback preserves method context, arguments, return values, and an inherited method", (t) => {
  const prototype = {
    multiply(value) {
      return this.factor * value;
    },
  };
  const target = Object.assign(Object.create(prototype), { factor: 3 });
  globalThis.__moduleTemplateTest = target;
  t.after(() => {
    delete globalThis.__moduleTemplateTest;
  });

  LibWrapperFallback.register(
    "test",
    "__moduleTemplateTest.multiply",
    function (wrapped, value) {
      assert.equal(this, target);
      return wrapped(value + 1) + 2;
    },
    "WRAPPER",
  );

  assert.equal(target.multiply(2), 11);
  assert.equal(prototype.multiply.call({ factor: 2 }, 2), 4);
});

test("the fallback handles a quoted getter and setter without altering the other accessor", (t) => {
  const target = {
    value: 2,
    get ["sample.value"]() {
      return this.value;
    },
    set ["sample.value"](value) {
      this.value = value;
    },
  };
  globalThis.__moduleTemplateTest = target;
  t.after(() => {
    delete globalThis.__moduleTemplateTest;
  });

  LibWrapperFallback.register(
    "test",
    "__moduleTemplateTest['sample.value']",
    function (wrapped) {
      return wrapped() * 2;
    },
    "WRAPPER",
  );
  LibWrapperFallback.register(
    "test",
    '__moduleTemplateTest["sample.value"]#set',
    function (wrapped, value) {
      return wrapped(value + 1);
    },
    "WRAPPER",
  );

  target["sample.value"] = 4;
  assert.equal(target.value, 5);
  assert.equal(target["sample.value"], 10);
  assert.throws(() => LibWrapperFallback.register("test", "__moduleTemplateTest.missing", () => {}), /missing/);
});

test("real libWrapper is preferred without creating a fallback registration", (t) => {
  const previous = globalThis.libWrapper;
  const real = { is_fallback: false, register() {} };
  globalThis.libWrapper = real;
  t.after(() => {
    if (previous === undefined) delete globalThis.libWrapper;
    else globalThis.libWrapper = previous;
  });

  assert.equal(getLibWrapper(), real);
  delete globalThis.libWrapper;
  assert.equal(getLibWrapper(), LibWrapperFallback);
});

test("template helpers use the module namespace and preserve existing registrations", (t) => {
  const original = globalThis.Handlebars;
  t.after(() => {
    if (original === undefined) delete globalThis.Handlebars;
    else globalThis.Handlebars = original;
  });
  const core = (text) => text;
  const registry = { localize: core };
  globalThis.Handlebars = { helpers: registry, registerHelper: (helpers) => Object.assign(registry, helpers) };
  HandlebarsHelpers.register();
  assert.deepEqual(registry, { localize: core });

  class CustomHelpers extends HandlebarsHelpers {
    static helpers = { localize: (text) => text.toUpperCase() };
  }
  CustomHelpers.register();
  CustomHelpers.register();
  const key = `${MODULE_ID}-localize`;
  assert.equal(registry[key]("hello"), "HELLO");
  assert.equal(registry.localize, core);

  class ConflictingHelpers extends HandlebarsHelpers {
    static helpers = { fresh: core, localize: core };
  }
  assert.throws(() => ConflictingHelpers.register(), /already registered/);
  assert.equal(registry[key], CustomHelpers.helpers.localize);
  assert.equal(Object.hasOwn(registry, `${MODULE_ID}-fresh`), false);
});
