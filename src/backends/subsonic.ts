// Navidrome and other Subsonic servers. Display only: the Subsonic API streams music but cannot
// remote-control another player (jukeboxControl plays on the server itself and has no pause or next).
import { md5 } from "../core/md5.ts";
import { normaliseUrl, parseJson, query, request } from "../core/http.ts";
import { AppError, type Backend, type Command, type Config, type FetchFn, type Track } from "../core/types.ts";

const CLIENT = "busybar-now-playing";
const API_VERSION = "1.16.1";

interface Entry {
  id?: string;
  title?: string;
  artist?: string;
  album?: string;
  duration?: number;
  username?: string;
  playerName?: string;
  minutesAgo?: number;
  // OpenSubsonic playbackReport extension
  state?: string;
  positionMs?: number;
}

interface PlayQueue {
  current?: string;
  position?: number;
  username?: string;
}

interface Envelope {
  "subsonic-response"?: {
    status?: string;
    error?: { code?: number; message?: string };
    type?: string;
    serverVersion?: string;
    nowPlaying?: { entry?: Entry[] };
    playQueue?: PlayQueue;
  };
}

/** Subsonic error codes that will not go away until the settings change. */
const FATAL: Record<number, string> = {
  10: "Missing setting",
  20: "Server too old",
  40: "Wrong user/password",
  41: "Token auth refused",
  42: "Auth not supported",
  43: "Use key OR password",
  44: "Invalid API key",
  50: "Not allowed",
};

function salt(): string {
  let s = "";
  for (let i = 0; i < 12; i++) s += "abcdefghijklmnopqrstuvwxyz0123456789"[Math.floor(Math.random() * 36)];
  return s;
}

export function pickEntry(entries: Entry[], username: string): Entry | null {
  const wanted = username.trim().toLowerCase();
  const list = entries.filter((e) => !wanted || (e.username ?? "").toLowerCase() === wanted);
  if (!list.length) return null;
  list.sort((a, b) => (a.minutesAgo ?? 0) - (b.minutesAgo ?? 0));
  return list[0];
}

export class SubsonicBackend implements Backend {
  readonly label = "Subsonic";
  private readonly base: string;
  private readonly cfg: Config;
  private readonly fetchFn: FetchFn;

  constructor(cfg: Config, fetchFn: FetchFn) {
    this.cfg = cfg;
    this.fetchFn = fetchFn;
    this.base = normaliseUrl(cfg.url);
  }

  /** apiKey (OpenSubsonic) when set, otherwise u + t + s with t = md5(password + salt). */
  private auth(): Record<string, string> {
    if (this.cfg.token.trim()) return { apiKey: this.cfg.token.trim() };
    const s = salt();
    return { u: this.cfg.username, t: md5(this.cfg.password + s), s };
  }

  private async call(endpoint: string): Promise<NonNullable<Envelope["subsonic-response"]>> {
    const params = { ...this.auth(), v: API_VERSION, c: CLIENT, f: "json" };
    const res = await request(this.fetchFn, `${this.base}/rest/${endpoint}${query(params)}`,
      { headers: { Accept: "application/json" } });
    if (res.status === 401 || res.status === 403) throw new AppError("Check credentials", true);
    // A Subsonic server answers 200 with an error envelope; any other 4xx means another server.
    if (res.status >= 400 && res.status < 500) throw new AppError("Not a Subsonic URL", true);
    if (res.status < 200 || res.status >= 300) throw new AppError(`Server error ${res.status}`);
    let parsed: Envelope;
    try {
      parsed = parseJson(res.body) as Envelope;
    } catch {
      throw new AppError("Not a Subsonic URL", true); // an HTML page, a proxy, another app
    }
    const doc = parsed && typeof parsed === "object" ? parsed["subsonic-response"] : undefined;
    if (!doc) throw new AppError("Not a Subsonic URL", true);
    if (doc.status !== "ok") {
      const code = doc.error?.code ?? 0;
      throw new AppError(FATAL[code] ?? `Server error ${code}`, code in FATAL);
    }
    return doc;
  }

  async connect(): Promise<string> {
    if (!this.base) throw new AppError("No server set", true);
    if (!this.cfg.token.trim() && (!this.cfg.username || !this.cfg.password)) {
      throw new AppError("Set API key or login", true);
    }
    const doc = await this.call("ping");
    return doc.type ? doc.type.charAt(0).toUpperCase() + doc.type.slice(1) : "Subsonic";
  }

  async nowPlaying(): Promise<Track | null> {
    const doc = await this.call("getNowPlaying");
    const entry = pickEntry(doc.nowPlaying?.entry ?? [], this.cfg.username);
    if (!entry) return null;

    let position: number | null = typeof entry.positionMs === "number" ? entry.positionMs / 1000 : null;
    if (position === null) {
      // Only players that call savePlayQueue report a position; ask, but do not depend on it.
      try {
        const queue = (await this.call("getPlayQueue")).playQueue;
        if (queue && queue.current === entry.id && typeof queue.position === "number") position = queue.position / 1000;
      } catch {
        // No saved queue for this user: the progress bar stays hidden.
      }
    }
    return {
      id: entry.id ?? entry.title ?? "",
      title: entry.title ?? "Unknown title",
      artist: entry.artist ?? "",
      album: entry.album ?? "",
      duration: entry.duration ?? 0,
      position,
      paused: entry.state === "paused",
      volume: null,
      device: entry.playerName ?? "",
      user: entry.username ?? "",
    };
  }

  canControl(_command: Command): boolean {
    return false;
  }

  async control(_command: Command): Promise<void> {
    throw new AppError("No remote on Subsonic");
  }
}
