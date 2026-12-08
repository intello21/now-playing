// The bar's fonts only have ASCII glyphs. Drawing a character they lack is not just a blank
// square: a scrolling text with a missing glyph (measured with U+00E8 "e grave" on the back display, large
// font) hangs the display service and reboots the whole bar 15-20 s later. Track titles come
// from the server and often have accents, so every displayed string goes through toAscii().

const MAP: Record<string, string> = {
  "\u00c0": "A", "\u00c1": "A", "\u00c2": "A", "\u00c3": "A", "\u00c4": "A", "\u00c5": "A", "\u0100": "A", "\u0102": "A", "\u0104": "A", "\u00c6": "AE",
  "\u00e0": "a", "\u00e1": "a", "\u00e2": "a", "\u00e3": "a", "\u00e4": "a", "\u00e5": "a", "\u0101": "a", "\u0103": "a", "\u0105": "a", "\u00e6": "ae",
  "\u00c7": "C", "\u0106": "C", "\u010c": "C", "\u00e7": "c", "\u0107": "c", "\u010d": "c",
  "\u010e": "D", "\u0110": "D", "\u00d0": "D", "\u010f": "d", "\u0111": "d", "\u00f0": "d",
  "\u00c8": "E", "\u00c9": "E", "\u00ca": "E", "\u00cb": "E", "\u0112": "E", "\u0116": "E", "\u0118": "E", "\u011a": "E",
  "\u00e8": "e", "\u00e9": "e", "\u00ea": "e", "\u00eb": "e", "\u0113": "e", "\u0117": "e", "\u0119": "e", "\u011b": "e",
  "\u011e": "G", "\u011f": "g",
  "\u00cc": "I", "\u00cd": "I", "\u00ce": "I", "\u00cf": "I", "\u012a": "I", "\u0130": "I", "\u00ec": "i", "\u00ed": "i", "\u00ee": "i", "\u00ef": "i", "\u012b": "i", "\u0131": "i",
  "\u0141": "L", "\u0142": "l",
  "\u00d1": "N", "\u0143": "N", "\u0147": "N", "\u00f1": "n", "\u0144": "n", "\u0148": "n",
  "\u00d2": "O", "\u00d3": "O", "\u00d4": "O", "\u00d5": "O", "\u00d6": "O", "\u00d8": "O", "\u014c": "O", "\u0150": "O", "\u0152": "OE",
  "\u00f2": "o", "\u00f3": "o", "\u00f4": "o", "\u00f5": "o", "\u00f6": "o", "\u00f8": "o", "\u014d": "o", "\u0151": "o", "\u0153": "oe",
  "\u0158": "R", "\u0159": "r",
  "\u015a": "S", "\u0160": "S", "\u015e": "S", "\u015b": "s", "\u0161": "s", "\u015f": "s", "\u00df": "ss",
  "\u0164": "T", "\u0162": "T", "\u0165": "t", "\u0163": "t", "\u00de": "Th", "\u00fe": "th",
  "\u00d9": "U", "\u00da": "U", "\u00db": "U", "\u00dc": "U", "\u016a": "U", "\u016e": "U", "\u0170": "U",
  "\u00f9": "u", "\u00fa": "u", "\u00fb": "u", "\u00fc": "u", "\u016b": "u", "\u016f": "u", "\u0171": "u",
  "\u00dd": "Y", "\u0178": "Y", "\u00fd": "y", "\u00ff": "y",
  "\u0179": "Z", "\u017b": "Z", "\u017d": "Z", "\u017a": "z", "\u017c": "z", "\u017e": "z",
  "\u2018": "'", "\u2019": "'", "\u201a": "'", "\u2032": "'", "\u201c": "\"", "\u201d": "\"", "\u201e": "\"", "\u2033": "\"", "\u00ab": "\"", "\u00bb": "\"",
  "\u2039": "'", "\u203a": "'", "\u2013": "-", "\u2014": "-", "\u2015": "-", "\u2010": "-", "\u2011": "-", "\u2212": "-",
  "\u2026": "...", "\u2022": "*", "\u00b7": ".", "\u00d7": "x", "\u00f7": "/", "\u00b0": "o",
  "\u00a0": " ", "\u2007": " ", "\u2009": " ", "\u202f": " ", "\u200b": "",
  "\u00a9": "(c)", "\u00ae": "(R)", "\u2122": "TM", "\u20ac": "EUR", "\u00a3": "GBP", "\u00a5": "JPY",
  "\u00a1": "!", "\u00bf": "?", "\u00bd": "1/2", "\u00bc": "1/4", "\u00be": "3/4", "\u00b2": "2", "\u00b3": "3", "\u00b9": "1",
};

/** Returns s with only printable ASCII: known letters lose their accents, the rest becomes "?". */
export function toAscii(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code >= 0x20 && code < 0x7f) {
      out += s[i];
      continue;
    }
    if (code < 0x20 || code === 0x7f) {
      out += " "; // tabs, newlines and other control characters
      continue;
    }
    // A surrogate pair (emoji, rare CJK) is one character: replace it once.
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < s.length) {
      const next = s.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) i += 1;
      out += "?";
      continue;
    }
    // Combining accents (a decomposed "e" + U+0300) are dropped, the base letter stays.
    if (code >= 0x0300 && code <= 0x036f) continue;
    const mapped = MAP[s[i]];
    out += mapped === undefined ? "?" : mapped;
  }
  return out;
}
