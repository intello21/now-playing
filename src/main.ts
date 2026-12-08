// Now Playing: shows what a Jellyfin or Subsonic (Navidrome) server is playing, on both
// displays, and remote-controls Jellyfin sessions from the bar's buttons.
import { device } from "@shared/device";
import manifest from "./appmeta/manifest.json";
import { DemoBackend } from "./backends/demo.ts";
import { JellyfinBackend } from "./backends/jellyfin.ts";
import { SubsonicBackend } from "./backends/subsonic.ts";
import { AppError, type Backend, type Command, type Config, type FetchFn, type Track } from "./core/types.ts";
import { elements, type Screen } from "./view.ts";

const APP = manifest.id;
const PRIORITY = 50;
const TICK_MS = 1000;
const SETTINGS_CHECK_MS = 15000;
const TOAST_MS = 1800;
const BACKOFF = [5, 10, 20, 40, 60];

const DEFAULTS: Config = {
  backend: "jellyfin", url: "", token: "", username: "", password: "", poll: 3, accent: "#00E5FFFF",
};

const report = (err: unknown) => console.error(`${APP}: ${err instanceof Error ? err.message : String(err)}`);

/* ── Settings ────────────────────────────────────────────────────── */

function str(v: unknown, fallback: string): string {
  return typeof v === "string" ? v : fallback;
}

/**
 * Reads the settings. Throws when they cannot be read: the caller keeps the current config,
 * because falling back to the defaults on a transient failure would drop the server, show the
 * setup screen and reconnect from scratch on the next check, which looks like a restart.
 */
async function loadConfig(): Promise<Config> {
  const doc = await device.AppsSettingsGet({ app_id: APP });
  const v = (doc.values ?? {}) as Record<string, unknown>;
  const backend = v.backend === "subsonic" || v.backend === "demo" ? v.backend : "jellyfin";
  const poll = typeof v.poll === "number" ? Math.min(30, Math.max(2, Math.round(v.poll))) : DEFAULTS.poll;
  const accent = accentColor(v.accent_color);
  return {
    backend, poll, accent,
    url: str(v.url, ""), token: str(v.token, ""), username: str(v.username, ""), password: str(v.password, ""),
  };
}

/** Stable id for this bar, so Jellyfin shows one device and does not pile up sessions. */
function deviceId(): string {
  const key = "device_id";
  try {
    const saved = localStorage.getItem(key);
    if (saved) return saved;
    let id = "busybar-";
    for (let i = 0; i < 16; i++) id += "0123456789abcdef"[Math.floor(Math.random() * 16)];
    localStorage.setItem(key, id);
    return id;
  } catch {
    return "busybar-now-playing";
  }
}

/** The settings store colours as #RRGGBB or #RRGGBBAA; the display wants #RRGGBBAA. */
function accentColor(v: unknown): string {
  const s = str(v, "");
  if (/^#[0-9A-Fa-f]{8}$/.test(s)) return s;
  if (/^#[0-9A-Fa-f]{6}$/.test(s)) return `${s}FF`;
  return DEFAULTS.accent;
}

const fetchFn: FetchFn = (url, init) => fetch(url, init);

function makeBackend(cfg: Config): Backend | null {
  if (cfg.backend === "demo") return new DemoBackend();
  if (!cfg.url.trim()) return null;
  return cfg.backend === "subsonic" ? new SubsonicBackend(cfg, fetchFn) : new JellyfinBackend(cfg, fetchFn, deviceId());
}

/* ── App ─────────────────────────────────────────────────────────── */

function main(): void {
  let cfg: Config = { ...DEFAULTS };
  let cfgKey = "";
  let backend: Backend | null = null;
  let generation = 0;           // bumped on every backend change; stale replies are dropped
  let server = "";
  let connected = false;
  let track: Track | null = null;
  let polledAt = 0;
  let failures = 0;
  let error: AppError | null = null;
  let retryAt = 0;
  let toast = "";
  let toastUntil = 0;
  let volumeToast = false;
  let demoOverride = false;
  let stopped = false;
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  let busy = false;             // a remote command is in flight
  let queuedVolume = 0;         // encoder steps waiting for the in-flight command

  // Last element sent per id: only changed elements go to the display.
  const sent = new Map<string, string>();

  function screen(now: number): Screen {
    if (!backend) return { kind: "setup" };
    const label = backend.label;
    if (error) {
      return { kind: "error", label, message: error.message, detail: error.detail, fatal: error.fatal,
        retryIn: Math.max(0, Math.ceil((retryAt - now) / 1000)) };
    }
    if (!connected) return { kind: "connecting", label };
    if (!track) return { kind: "idle", label, server };
    let position = track.position;
    if (position !== null && !track.paused) position += (now - polledAt) / 1000;
    if (position !== null && track.duration > 0) position = Math.min(position, track.duration);
    return { kind: "playing", label, server, track, position };
  }

  // One DisplayDraw at a time: the 1 s tick must not stack requests behind a slow one.
  let drawing = false;
  let redraw = false;

  async function draw(): Promise<void> {
    if (stopped) return;
    if (drawing) {
      redraw = true;
      return;
    }
    drawing = true;
    try {
      do {
        redraw = false;
        await drawOnce();
      } while (redraw && !stopped);
    } finally {
      drawing = false;
    }
  }

  async function drawOnce(): Promise<void> {
    const now = Date.now();
    if (toast && now >= toastUntil) {
      toast = "";
      volumeToast = false;
    }
    const all = elements({ screen: screen(now), toast, accent: cfg.accent });
    const changed = all.filter((el) => {
      const json = JSON.stringify(el);
      if (sent.get(el.id) === json) return false;
      sent.set(el.id, json);
      return true;
    });
    if (!changed.length) return;
    try {
      await device.DisplayDraw({ application_name: APP, priority: PRIORITY, elements: changed });
    } catch (err) {
      sent.clear(); // resend everything next time
      report(err);
    }
  }

  function showToast(message: string, volume = false): void {
    toast = message;
    toastUntil = Date.now() + TOAST_MS;
    volumeToast = volume;
    void draw();
  }

  function schedulePoll(delayMs: number): void {
    if (pollTimer !== undefined) clearTimeout(pollTimer);
    pollTimer = undefined;
    if (stopped || !backend) return;
    pollTimer = setTimeout(() => {
      pollTimer = undefined;
      void poll();
    }, delayMs);
  }

  async function poll(): Promise<void> {
    const b = backend;
    const gen = generation;
    if (!b || stopped) return;
    try {
      if (!connected) {
        const name = await b.connect();
        if (gen !== generation) return;
        server = name;
        connected = true;
      }
      const t = await b.nowPlaying();
      if (gen !== generation) return;
      track = t;
      polledAt = Date.now();
      error = null;
      failures = 0;
      if (volumeToast && t && t.volume !== null) {
        toast = `Vol ${t.volume}`;
        toastUntil = Math.max(toastUntil, Date.now() + 1000);
      }
      // Nothing playing: ask less often, a new track can wait a few seconds.
      schedulePoll((t ? cfg.poll : Math.max(cfg.poll * 3, 10)) * 1000);
    } catch (err) {
      if (gen !== generation) return;
      error = err instanceof AppError ? err : new AppError("Server unreachable");
      if (error.fatal) {
        connected = false;
        track = null;
        // Waits for new settings, checked by the settings timer.
      } else {
        const wait = BACKOFF[Math.min(failures, BACKOFF.length - 1)];
        failures += 1;
        retryAt = Date.now() + wait * 1000;
        schedulePoll(wait * 1000);
      }
    }
    void draw();
  }

  function useBackend(next: Backend | null): void {
    generation += 1;
    backend = next;
    connected = false;
    track = null;
    error = null;
    failures = 0;
    server = "";
    busy = false;
    queuedVolume = 0;
    schedulePoll(0);
    void draw();
  }

  async function refreshSettings(): Promise<void> {
    const next = await loadConfig();
    const key = JSON.stringify(next);
    if (key === cfgKey) return;
    cfgKey = key;
    cfg = next;
    if (demoOverride && next.backend !== "demo" && !next.url.trim()) return; // still unconfigured, stay in demo
    demoOverride = false;
    useBackend(makeBackend(cfg));
  }

  async function send(command: Command): Promise<void> {
    const b = backend;
    if (!b || !connected || error) return;
    if (!track) {
      showToast("Nothing playing");
      return;
    }
    if (!b.canControl(command)) {
      showToast(b.label === "Subsonic" ? "No remote on Subsonic" : "Player ignores this");
      return;
    }
    const gen = generation;
    const wasPaused = track.paused;
    busy = true;
    try {
      await b.control(command);
      if (gen !== generation) return;
      if (command === "playpause") showToast(wasPaused ? "Play" : "Pause");
      else if (command === "next") showToast("Next");
      else if (command === "previous") showToast("Previous");
      schedulePoll(400); // let the player apply it, then show the new state
    } catch (err) {
      if (gen === generation) showToast(err instanceof AppError ? err.message : "Command failed");
    } finally {
      if (gen === generation) {
        busy = false;
        if (queuedVolume !== 0) {
          const step = queuedVolume > 0 ? "volup" : "voldown";
          queuedVolume -= queuedVolume > 0 ? 1 : -1;
          void send(step);
        }
      }
    }
  }

  function volume(delta: number): void {
    if (!backend || !track) return;
    showToast(delta > 0 ? "Vol +" : "Vol -", true);
    if (busy) {
      queuedVolume = Math.max(-5, Math.min(5, queuedVolume + delta));
      return;
    }
    void send(delta > 0 ? "volup" : "voldown");
  }

  const tick = setInterval(() => void draw(), TICK_MS);
  const settingsTimer = setInterval(() => void refreshSettings().catch(report), SETTINGS_CHECK_MS);

  function quit(): void {
    if (stopped) return;
    stopped = true;
    generation += 1;
    clearInterval(tick);
    clearInterval(settingsTimer);
    if (pollTimer !== undefined) clearTimeout(pollTimer);
    void device.DisplayClear({ application_name: APP }).catch(report);
    // Not detached from inside the handler itself, see AGENTS.md.
    setTimeout(unbind, 0);
  }

  const unbind = listen("input", (event) => {
    if (stopped) return;
    if (event.key === "back" && event.action === "short") {
      quit();
      return;
    }
    if (event.key === "encoder") {
      volume(event.delta > 0 ? 1 : -1);
      return;
    }
    if (event.key === "ok" && event.action === "short") {
      // No server, or settings that cannot work: OK opens the demo instead of doing nothing.
      if (!backend || error?.fatal) {
        demoOverride = true;
        useBackend(new DemoBackend());
        return;
      }
      void send("playpause");
      return;
    }
    if (event.key === "start" && event.action === "short") void send("next");
    if (event.key === "start" && event.action === "long") void send("previous");
  });

  // First frame at once, so the screen is never empty, then the settings decide the backend.
  void draw();
  void refreshSettings().catch((err) => {
    report(err);
    useBackend(makeBackend(cfg));
  });
}

main();
