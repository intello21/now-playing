// Jellyfin: GET /Sessions for what plays, POST /Sessions/{id}/Playing|Command/... to control it.
// Authenticates with an API key in the Authorization header (the X-Emby-Token header and the
// api_key parameter are deprecated). Without a key, falls back to username + password login.
import { dropArrays, normaliseUrl, parseJson, query, request } from "../core/http.ts";
import { AppError, type Backend, type Command, type Config, type FetchFn, type Track } from "../core/types.ts";

const TICKS_PER_SECOND = 10000000;
/** Session fields that can be large and are never read. */
const DROPPED = ["NowPlayingQueue", "NowPlayingQueueFullItems", "MediaStreams", "Chapters", "MediaSources"];
const CLIENT = "BusyBar";
const VERSION = "1.0.0";

interface Session {
  Id?: string;
  UserName?: string;
  DeviceName?: string;
  Client?: string;
  LastActivityDate?: string;
  SupportedCommands?: string[];
  SupportsRemoteControl?: boolean;
  NowPlayingItem?: {
    Id?: string;
    Name?: string;
    Artists?: string[];
    AlbumArtist?: string;
    Album?: string;
    RunTimeTicks?: number;
    Type?: string;
  };
  PlayState?: {
    PositionTicks?: number;
    IsPaused?: boolean;
    VolumeLevel?: number;
    IsMuted?: boolean;
  };
}

/** Playback commands go to /Playing/{name}, the others are general commands under /Command/{name}. */
const COMMANDS: Record<Command, { path: "Playing" | "Command"; name: string }> = {
  playpause: { path: "Playing", name: "PlayPause" },
  next: { path: "Playing", name: "NextTrack" },
  previous: { path: "Playing", name: "PreviousTrack" },
  volup: { path: "Command", name: "VolumeUp" },
  voldown: { path: "Command", name: "VolumeDown" },
};

/** Picks the session to show: music first, then playing over paused, then the most recent. */
export function pickSession(sessions: Session[], username: string): Session | null {
  const wanted = username.trim().toLowerCase();
  const candidates = sessions.filter((s) =>
    s.NowPlayingItem && (!wanted || (s.UserName ?? "").toLowerCase() === wanted));
  if (!candidates.length) return null;
  const score = (s: Session) =>
    (s.NowPlayingItem?.Type === "Audio" ? 4 : 0) + (s.PlayState?.IsPaused ? 0 : 2);
  candidates.sort((a, b) => score(b) - score(a) ||
    (b.LastActivityDate ?? "").localeCompare(a.LastActivityDate ?? ""));
  return candidates[0];
}

export function toTrack(s: Session): Track {
  const item = s.NowPlayingItem ?? {};
  const state = s.PlayState ?? {};
  const artists = item.Artists?.length ? item.Artists.join(", ") : (item.AlbumArtist ?? "");
  return {
    id: item.Id ?? item.Name ?? "",
    title: item.Name ?? "Unknown title",
    artist: artists,
    album: item.Album ?? "",
    duration: item.RunTimeTicks ? item.RunTimeTicks / TICKS_PER_SECOND : 0,
    position: typeof state.PositionTicks === "number" ? state.PositionTicks / TICKS_PER_SECOND : null,
    paused: state.IsPaused === true,
    volume: typeof state.VolumeLevel === "number" ? (state.IsMuted ? 0 : state.VolumeLevel) : null,
    device: s.DeviceName ?? s.Client ?? "",
    user: s.UserName ?? "",
  };
}

export class JellyfinBackend implements Backend {
  readonly label = "Jellyfin";
  private readonly base: string;
  private readonly cfg: Config;
  private readonly fetchFn: FetchFn;
  private readonly deviceId: string;
  private token: string;
  private session: Session | null = null;

  constructor(cfg: Config, fetchFn: FetchFn, deviceId: string) {
    this.cfg = cfg;
    this.fetchFn = fetchFn;
    this.deviceId = deviceId;
    this.base = normaliseUrl(cfg.url);
    this.token = cfg.token.trim();
  }

  private auth(): string {
    const parts = [`Client="${CLIENT}"`, `Device="BUSY Bar"`, `DeviceId="${this.deviceId}"`, `Version="${VERSION}"`];
    if (this.token) parts.unshift(`Token="${this.token}"`);
    return `MediaBrowser ${parts.join(", ")}`;
  }

  private async call(method: string, path: string, body?: unknown): Promise<unknown> {
    const headers: Record<string, string> = { Authorization: this.auth(), Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await request(this.fetchFn, `${this.base}${path}`,
      { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    if (res.status === 401 || res.status === 403) throw new AppError("Check API key", true);
    if (res.status === 404) throw new AppError("Not a Jellyfin URL", true);
    if (res.status < 200 || res.status >= 300) throw new AppError(`Server error ${res.status}`);
    if (!res.body) return null;
    // Every session carries its whole play queue; drop it before parsing to spare the JS heap.
    return parseJson(dropArrays(res.body, DROPPED));
  }

  async connect(): Promise<string> {
    if (!this.base) throw new AppError("No server set", true);
    if (!this.token) {
      if (!this.cfg.username || !this.cfg.password) throw new AppError("Set API key", true);
      const login = await this.call("POST", "/Users/AuthenticateByName",
        { Username: this.cfg.username, Pw: this.cfg.password }) as { AccessToken?: string } | null;
      if (!login?.AccessToken) throw new AppError("Login failed", true);
      this.token = login.AccessToken;
    }
    // An API key has no user, so /Users/Me fails with it: /System/Info works for both.
    const info = await this.call("GET", "/System/Info") as { ServerName?: string } | null;
    return info?.ServerName || "Jellyfin";
  }

  async nowPlaying(): Promise<Track | null> {
    const list = await this.call("GET", `/Sessions${query({ activeWithinSeconds: 960 })}`);
    const sessions = Array.isArray(list) ? list as Session[] : [];
    this.session = pickSession(sessions, this.cfg.username);
    return this.session ? toTrack(this.session) : null;
  }

  canControl(command: Command): boolean {
    const s = this.session;
    if (!s?.Id || s.SupportsRemoteControl === false) return false;
    const spec = COMMANDS[command];
    // Playback commands are not listed in SupportedCommands; general commands are.
    if (spec.path === "Command") return (s.SupportedCommands ?? []).indexOf(spec.name) >= 0;
    return true;
  }

  async control(command: Command): Promise<void> {
    const s = this.session;
    if (!s?.Id) throw new AppError("Nothing playing");
    const spec = COMMANDS[command];
    await this.call("POST", `/Sessions/${encodeURIComponent(s.Id)}/${spec.path}/${spec.name}`);
  }
}
