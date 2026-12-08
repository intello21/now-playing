// Turns the app state into display elements for both screens. Pure: no requests here.
// main.ts sends only the elements whose content changed, so a scrolling title is not restarted
// by the once-a-second progress update.
import type { RectangleElement, TextElement } from "@busy-app/busy-lib";
import { toAscii } from "./core/ascii.ts";
import type { Track } from "./core/types.ts";

export type Element = TextElement | RectangleElement;

export type Screen =
  | { kind: "setup" }
  | { kind: "connecting"; label: string }
  | { kind: "error"; label: string; message: string; detail: string; fatal: boolean; retryIn: number }
  | { kind: "idle"; label: string; server: string }
  | { kind: "playing"; label: string; server: string; track: Track; position: number | null };

export interface View {
  screen: Screen;
  /** Short feedback replacing the artist line for a moment ("Vol 45", "Paused"). */
  toast: string;
  accent: string;
}

const W = 72;
const BACK_W = 148; // the firmware keeps a status column on the right of the back display
const HIDDEN = "#00000000";
const WHITE = "#FFFFFFFF";
const DIM = "#FFFFFF99";
const BAR_BG = "#FFFFFF26";
const GREY = "#909090FF";
const SCROLL = { scroll_rate: 1500, scroll_start_delay: 1500, scroll_repeat_delay: 2500 };

export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = h ? (m < 10 ? `0${m}` : `${m}`) : `${m}`;
  return `${h ? `${h}:` : ""}${mm}:${sec < 10 ? "0" : ""}${sec}`;
}

function text(id: string, raw: string, opts: Partial<TextElement> & Pick<TextElement, "x" | "y" | "font">): TextElement {
  // Server text often has accents the fonts lack; a missing glyph in scrolling text reboots the bar.
  const value = toAscii(raw);
  return {
    id, type: "text", text: value, align: "mid_left", display: "front", color: WHITE, ...opts,
    ...(value ? {} : { color: HIDDEN }),
  } as TextElement;
}

function rect(id: string, x: number, y: number, width: number, height: number, color: string,
  display: "front" | "back"): RectangleElement {
  const visible = width > 0 && color !== HIDDEN;
  return {
    id, type: "rectangle", x, y, width: Math.max(1, Math.round(width)), height, display,
    fill: "solid", fill_colors: [visible ? color : HIDDEN], border_width: 0,
  };
}

interface Lines {
  title: string;
  sub: string;
  subColor: string;
  head: string;
  backTitle: string;
  line2: string;
  line3: string;
  progress: number | null; // 0..1
  left: string;
  right: string;
  middle: string;
  paused: boolean;
}

function lines(view: View): Lines {
  const s = view.screen;
  const base: Lines = {
    title: "", sub: "", subColor: DIM, head: "NOW PLAYING", backTitle: "", line2: "", line3: "",
    progress: null, left: "", right: "", middle: "", paused: false,
  };
  switch (s.kind) {
    case "setup":
      return {
        ...base, title: "Now Playing", sub: "Set server in settings - OK: demo",
        backTitle: "No server set", line2: "Open the BUSY Bar web interface,",
        line3: "Apps > Now Playing > Settings", middle: "OK: try the demo",
      };
    case "connecting":
      return { ...base, title: s.label, sub: "Connecting...", head: s.label.toUpperCase(), backTitle: "Connecting..." };
    case "error": {
      const hint = s.fatal ? "Check settings - OK: demo" : `Retry in ${s.retryIn}s`;
      return {
        ...base, title: s.message, sub: hint, subColor: view.accent, head: s.label.toUpperCase(),
        backTitle: s.message, line2: s.fatal ? "Check the app settings" : "Is the server running?",
        line3: s.detail || (s.fatal ? "in the BUSY Bar web interface" : "Prefer plain http:// on your LAN"),
        middle: s.fatal ? "OK: try the demo" : `retry in ${s.retryIn}s`,
      };
    }
    case "idle":
      return {
        ...base, title: s.server, sub: "Nothing playing", head: s.label.toUpperCase(),
        backTitle: "Nothing playing", line2: s.server,
      };
    case "playing": {
      const t = s.track;
      const where = [t.device, t.user].filter(Boolean).join(" - ");
      const progress = s.position !== null && t.duration > 0 ? Math.min(1, s.position / t.duration) : null;
      return {
        ...base,
        title: t.title,
        sub: t.artist || t.album,
        head: `${s.label.toUpperCase()}${where ? `  ${where}` : ""}`,
        backTitle: t.title,
        line2: t.artist,
        line3: t.album,
        progress,
        left: s.position !== null ? clock(s.position) : "",
        right: t.duration > 0 ? clock(t.duration) : "",
        middle: t.paused ? "PAUSED" : t.volume !== null ? `vol ${t.volume}` : "",
        paused: t.paused,
      };
    }
  }
}

export function elements(view: View): Element[] {
  const l = lines(view);
  const sub = view.toast || l.sub;
  const subColor = view.toast ? view.accent : l.subColor;
  const titleWidth = l.paused ? W - 6 : W;
  const accent = view.accent;

  return [
    // Front: title (small, rows 1-7), artist (tiny, rows 9-13), progress (rows 14-15).
    text("f_title", l.title, { x: 0, y: 4, font: "small", width: titleWidth, ...SCROLL }),
    text("f_sub", sub, { x: 0, y: 11, font: "tiny", width: W, color: subColor, ...SCROLL }),
    rect("f_bar_bg", 0, 14, W, 2, l.progress === null ? HIDDEN : BAR_BG, "front"),
    rect("f_bar", 0, 14, (l.progress ?? 0) * W, 2, l.progress === null ? HIDDEN : accent, "front"),
    rect("f_p1", W - 5, 1, 2, 6, l.paused ? accent : HIDDEN, "front"),
    rect("f_p2", W - 2, 1, 2, 6, l.paused ? accent : HIDDEN, "front"),

    // Back: header, title, artist, album, progress and times.
    text("b_head", l.head, { x: 2, y: 4, font: "tiny", width: BACK_W - 2, color: GREY, display: "back", ...SCROLL }),
    text("b_title", l.backTitle, { x: 2, y: 20, font: "large", width: BACK_W - 2, display: "back", ...SCROLL }),
    text("b_line2", view.toast || l.line2, { x: 2, y: 36, font: "small", width: BACK_W - 2, display: "back", ...SCROLL }),
    text("b_line3", l.line3, { x: 2, y: 47, font: "small", width: BACK_W - 2, color: GREY, display: "back", ...SCROLL }),
    rect("b_bar_bg", 2, 58, BACK_W - 2, 4, l.progress === null ? HIDDEN : "#FFFFFF40", "back"),
    rect("b_bar", 2, 58, (l.progress ?? 0) * (BACK_W - 2), 4, l.progress === null ? HIDDEN : WHITE, "back"),
    text("b_left", l.left, { x: 2, y: 71, font: "tiny", display: "back" }),
    text("b_mid", l.middle, { x: 75, y: 71, font: "tiny", align: "center", display: "back" }),
    text("b_right", l.right, { x: BACK_W, y: 71, font: "tiny", align: "mid_right", display: "back" }),
  ];
}
