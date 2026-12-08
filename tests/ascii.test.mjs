// toAscii keeps the bar's fonts from meeting a glyph they lack (see src/core/ascii.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { toAscii } from "../src/core/ascii.ts";

const printable = (s) => /^[\x20-\x7e]*$/.test(s);

test("ascii: plain text is unchanged", () => {
  assert.equal(toAscii("Hello, World! 3:45 (live)"), "Hello, World! 3:45 (live)");
});

test("ascii: accents and ligatures are transliterated", () => {
  assert.equal(toAscii("Après la pluie, Mère et père"), "Apres la pluie, Mere et pere");
  assert.equal(toAscii("Œuvre ß Ångström Dvořák Łódź"), "OEuvre ss Angstrom Dvorak Lodz");
});

test("ascii: typographic punctuation becomes ASCII", () => {
  assert.equal(toAscii("Rock ’n’ Roll — “Live” … «x»"), "Rock 'n' Roll - \"Live\" ... \"x\"");
});

test("ascii: decomposed accents keep the base letter", () => {
  assert.equal(toAscii("Mère"), "Mere");
});

test("ascii: unknown characters, emoji and controls are safe", () => {
  assert.equal(toAscii("東京"), "??");
  assert.equal(toAscii("Love 😀 song"), "Love ? song");
  assert.equal(toAscii("a\tb\nc"), "a b c");
  for (const s of ["東京 😀 ½ €", " x ", "\ud83d"]) assert.ok(printable(toAscii(s)), s);
});
