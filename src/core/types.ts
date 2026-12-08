// Types shared by the backends and the display. No device or runtime imports here,
// so the network layer can be tested with plain Node on a PC.

/** What is playing right now, normalised across servers. */
export interface Track {
  /** Stable id of the item, used to notice a track change. */
  id: string;
  title: string;
  artist: string;
  album: string;
  /** Length in seconds, 0 if unknown. */
  duration: number;
  /** Position in seconds at the time of the poll, null if the server does not report it. */
  position: number | null;
  paused: boolean;
  /** 0..100, null if unknown. */
  volume: number | null;
  /** Where it plays: player or device name, may be empty. */
  device: string;
  /** User who is listening, may be empty. */
  user: string;
}

export type Command = "playpause" | "next" | "previous" | "volup" | "voldown";

export interface Backend {
  /** Short label shown on screen, e.g. "Jellyfin". */
  readonly label: string;
  /** Checks the address and credentials, returns the server name to show. */
  connect(): Promise<string>;
  /** The current track, or null when nothing plays. */
  nowPlaying(): Promise<Track | null>;
  /** Whether a remote command can be sent to what plays now. */
  canControl(command: Command): boolean;
  /** Sends a remote command to the session that plays now. */
  control(command: Command): Promise<void>;
}

/** Error with a short message that fits on the front display. */
export class AppError extends Error {
  /** True when retrying cannot help until the settings change (bad key, bad URL). */
  readonly fatal: boolean;
  /** Technical cause, shown in small print on the back display. */
  readonly detail: string;
  constructor(message: string, fatal = false, detail = "") {
    super(message);
    this.fatal = fatal;
    this.detail = detail;
  }
}

export interface Config {
  backend: "jellyfin" | "subsonic" | "demo";
  url: string;
  token: string;
  username: string;
  password: string;
  poll: number;
  accent: string;
}

/** Fetch signature the backends use; the runtime's global fetch in the app, a mock in tests. */
export type FetchFn = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) =>
  Promise<{ status: number; ok: boolean; text(): Promise<string> }>;
