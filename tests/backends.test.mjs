// PC-side tests of the network layer against a local mock server.
// Run with Node 24:  npm test
// The mock follows the response shapes documented for Jellyfin and the Subsonic API.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash } from "node:crypto";

import { md5 } from "../src/core/md5.ts";
import { JellyfinBackend } from "../src/backends/jellyfin.ts";
import { SubsonicBackend } from "../src/backends/subsonic.ts";
import { DemoBackend } from "../src/backends/demo.ts";
import { AppError } from "../src/core/types.ts";

const KEY = "jf-key";
const ND_KEY = "nds_key";
const PASSWORD = "s3cr€t";
const calls = [];
let sessions = [];
let nowPlaying = [];
let playQueue = null;
let base = "";
let server;

function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(body === undefined ? "" : JSON.stringify(body));
}

function subsonic(res, payload) {
  send(res, 200, { "subsonic-response": { status: "ok", version: "1.16.1", type: "navidrome", ...payload } });
}

function subsonicError(res, code, message) {
  send(res, 200, { "subsonic-response": { status: "failed", version: "1.16.1", error: { code, message } } });
}

before(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    calls.push({ method: req.method, path: url.pathname, query: url.searchParams, auth: req.headers.authorization });

    if (url.pathname.startsWith("/rest/")) {
      const q = url.searchParams;
      if (q.get("f") !== "json" || !q.get("c") || !q.get("v")) return subsonicError(res, 10, "missing");
      if (q.get("apiKey")) {
        if (q.get("u") || q.get("t") || q.get("p")) return subsonicError(res, 43, "multiple");
        if (q.get("apiKey") !== ND_KEY) return subsonicError(res, 44, "invalid key");
      } else {
        const expected = createHash("md5").update(PASSWORD + q.get("s"), "utf8").digest("hex");
        if (q.get("u") !== "ana" || q.get("t") !== expected || (q.get("s") ?? "").length < 6) {
          return subsonicError(res, 40, "wrong");
        }
      }
      const endpoint = url.pathname.slice(6);
      if (endpoint === "ping") return subsonic(res, {});
      if (endpoint === "getNowPlaying") return subsonic(res, { nowPlaying: { entry: nowPlaying } });
      if (endpoint === "getPlayQueue") return playQueue ? subsonic(res, { playQueue }) : subsonic(res, {});
      return send(res, 404, {});
    }

    const auth = req.headers.authorization ?? "";
    if (!auth.startsWith("MediaBrowser ") || !/DeviceId="[^"]+"/.test(auth)) return send(res, 400, {});
    if (url.pathname === "/Users/AuthenticateByName" && req.method === "POST") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const { Username, Pw } = JSON.parse(body);
        if (Username === "ana" && Pw === PASSWORD) send(res, 200, { AccessToken: KEY, User: { Id: "u1" } });
        else send(res, 401, {});
      });
      return;
    }
    if (!auth.includes(`Token="${KEY}"`)) return send(res, 401, {});
    if (url.pathname === "/System/Info") return send(res, 200, { ServerName: "home-media", Version: "10.11.0" });
    if (url.pathname === "/Sessions" && req.method === "GET") return send(res, 200, sessions);
    const m = /^\/Sessions\/([^/]+)\/(Playing|Command)\/(\w+)$/.exec(url.pathname);
    if (m && req.method === "POST") return send(res, 204);
    return send(res, 404, {});
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

const cfg = (over) => ({ backend: "jellyfin", url: base, token: "", username: "", password: "", poll: 3, accent: "", ...over });
const fetchFn = (url, init) => fetch(url, init);

test("md5 matches node:crypto, including UTF-8", () => {
  for (const s of ["", "a", "abc", "sesame", PASSWORD + "c19b2d", "x".repeat(200), "émoji 🎵"]) {
    assert.equal(md5(s), createHash("md5").update(s, "utf8").digest("hex"), s);
  }
});

test("jellyfin: API key, picks the playing audio session, maps ticks", async () => {
  sessions = [
    { Id: "tv", UserName: "bob", DeviceName: "TV", NowPlayingItem: { Id: "m1", Name: "A Film", Type: "Movie", RunTimeTicks: 72e9 },
      PlayState: { PositionTicks: 1e9, IsPaused: false } },
    { Id: "s1", UserName: "ana", DeviceName: "Kitchen", SupportedCommands: ["VolumeUp", "VolumeDown"],
      NowPlayingItem: { Id: "t1", Name: "Song", Artists: ["X", "Y"], Album: "LP", Type: "Audio", RunTimeTicks: 2_400_000_000 },
      PlayState: { PositionTicks: 600_000_000, IsPaused: true, VolumeLevel: 42 } },
    { Id: "idle", UserName: "ana" },
  ];
  const b = new JellyfinBackend(cfg({ token: KEY, url: `${base}/` }), fetchFn, "busybar-test");
  assert.equal(await b.connect(), "home-media");
  const t = await b.nowPlaying();
  assert.deepEqual(t, { id: "t1", title: "Song", artist: "X, Y", album: "LP", duration: 240, position: 60,
    paused: true, volume: 42, device: "Kitchen", user: "ana" });
  assert.ok(calls.some((c) => c.path === "/Sessions" && c.query.get("activeWithinSeconds")));
  assert.ok(calls.every((c) => !c.query.get("api_key")), "deprecated api_key parameter must not be used");
});

test("jellyfin: commands go to the right endpoints and respect SupportedCommands", async () => {
  sessions = [{ Id: "s 1", UserName: "ana", SupportedCommands: ["VolumeUp"],
    NowPlayingItem: { Id: "t1", Name: "Song", Type: "Audio" }, PlayState: {} }];
  const b = new JellyfinBackend(cfg({ token: KEY }), fetchFn, "busybar-test");
  await b.connect();
  await b.nowPlaying();
  assert.equal(b.canControl("playpause"), true);
  assert.equal(b.canControl("volup"), true);
  assert.equal(b.canControl("voldown"), false);
  calls.length = 0;
  await b.control("playpause");
  await b.control("next");
  await b.control("volup");
  assert.deepEqual(calls.map((c) => `${c.method} ${c.path}`), [
    "POST /Sessions/s%201/Playing/PlayPause", "POST /Sessions/s%201/Playing/NextTrack", "POST /Sessions/s%201/Command/VolumeUp",
  ]);
});

test("jellyfin: username filter, nothing playing, login fallback", async () => {
  sessions = [{ Id: "s1", UserName: "bob", NowPlayingItem: { Id: "t", Name: "x", Type: "Audio" }, PlayState: {} }];
  const b = new JellyfinBackend(cfg({ username: "ana", password: PASSWORD }), fetchFn, "busybar-test");
  assert.equal(await b.connect(), "home-media");
  assert.equal(await b.nowPlaying(), null);
  assert.equal(b.canControl("playpause"), false);
});

test("jellyfin: bad key is fatal, unreachable is not", async () => {
  await assert.rejects(new JellyfinBackend(cfg({ token: "nope" }), fetchFn, "d").connect(),
    (e) => e instanceof AppError && e.fatal && e.message === "Check API key");
  await assert.rejects(new JellyfinBackend(cfg({ token: KEY, url: "http://127.0.0.1:1" }), fetchFn, "d").connect(),
    (e) => e instanceof AppError && !e.fatal && e.message === "Server unreachable");
  await assert.rejects(new JellyfinBackend(cfg({ url: "" }), fetchFn, "d").connect(),
    (e) => e instanceof AppError && e.fatal);
});

test("subsonic: apiKey auth, playbackReport position", async () => {
  nowPlaying = [
    { id: "old", title: "Old", username: "bob", minutesAgo: 9 },
    { id: "n1", title: "Tune", artist: "Band", album: "Rec", duration: 200, username: "ana", minutesAgo: 0,
      playerName: "Feishin", state: "paused", positionMs: 15000 },
  ];
  const b = new SubsonicBackend(cfg({ backend: "subsonic", token: ND_KEY }), fetchFn);
  assert.equal(await b.connect(), "Navidrome");
  const t = await b.nowPlaying();
  assert.deepEqual(t, { id: "n1", title: "Tune", artist: "Band", album: "Rec", duration: 200, position: 15,
    paused: true, volume: null, device: "Feishin", user: "ana" });
  assert.equal(b.canControl("playpause"), false);
});

test("subsonic: token auth with md5, play queue position fallback", async () => {
  nowPlaying = [{ id: "n2", title: "Other", username: "ana", minutesAgo: 1, duration: 100 }];
  playQueue = { current: "n2", position: 42000, username: "ana" };
  const b = new SubsonicBackend(cfg({ backend: "subsonic", username: "ana", password: PASSWORD }), fetchFn);
  await b.connect();
  const t = await b.nowPlaying();
  assert.equal(t.position, 42);
  playQueue = { current: "something-else", position: 1000 };
  assert.equal((await b.nowPlaying()).position, null);
});

test("subsonic: wrong credentials and wrong URL are fatal", async () => {
  await assert.rejects(new SubsonicBackend(cfg({ backend: "subsonic", username: "ana", password: "bad" }), fetchFn).connect(),
    (e) => e.fatal && e.message === "Wrong user/password");
  await assert.rejects(new SubsonicBackend(cfg({ backend: "subsonic", token: "bad" }), fetchFn).connect(),
    (e) => e.fatal && e.message === "Invalid API key");
  await assert.rejects(new SubsonicBackend(cfg({ backend: "subsonic", token: ND_KEY, url: `${base}/nope` }), fetchFn).connect(),
    (e) => e.fatal);
});

test("demo: commands change the state", async () => {
  const d = new DemoBackend();
  const a = await d.nowPlaying();
  await d.control("next");
  assert.notEqual((await d.nowPlaying()).id, a.id);
  await d.control("playpause");
  assert.equal((await d.nowPlaying()).paused, true);
  await d.control("volup");
  assert.equal((await d.nowPlaying()).volume, 65);
});
