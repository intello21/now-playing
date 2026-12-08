// dropArrays trims large, unused arrays from a JSON text before it reaches JSON.parse.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dropArrays, parseJson, MAX_PARSE_CHARS } from "../src/core/http.ts";
import { AppError } from "../src/core/types.ts";

test("dropArrays: removes the named arrays, nested too, and keeps the rest", () => {
  const doc = [{ Id: "s1", NowPlayingQueue: [{ Id: "a" }, { Id: "b" }],
    NowPlayingItem: { Name: "T", MediaStreams: [{ Codec: "flac", Title: "x]y" }], Artists: ["A"] } }];
  const out = JSON.parse(dropArrays(JSON.stringify(doc), ["NowPlayingQueue", "MediaStreams"]));
  assert.deepEqual(out, [{ Id: "s1", NowPlayingQueue: [], NowPlayingItem: { Name: "T", MediaStreams: [], Artists: ["A"] } }]);
});

test("dropArrays: brackets and quotes inside strings do not confuse it", () => {
  const body = '{"NowPlayingQueue" : [ "a]\\"[", {"x":"]]"} ], "Name":"q\\"[NowPlayingQueue]"}';
  assert.deepEqual(JSON.parse(dropArrays(body, ["NowPlayingQueue"])), { NowPlayingQueue: [], Name: 'q"[NowPlayingQueue]' });
});

test("dropArrays: a key used as a value or not holding an array is left alone", () => {
  const body = '{"Name":"NowPlayingQueue","NowPlayingQueue":null,"Other":[1]}';
  assert.equal(dropArrays(body, ["NowPlayingQueue"]), body);
});

test("dropArrays: truncated text is returned unchanged from the cut", () => {
  const body = '{"A":1,"NowPlayingQueue":[1,2';
  assert.equal(dropArrays(body, ["NowPlayingQueue"]), body);
});

test("parseJson: refuses bodies too big for the bar's heap", () => {
  assert.throws(() => parseJson(`"${"x".repeat(MAX_PARSE_CHARS)}"`), (e) => e instanceof AppError && e.message === "Server reply too big");
});
