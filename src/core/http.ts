import { AppError, type FetchFn } from "./types.ts";

const TIMEOUT_MS = 8000;
/** Requests still open on the device, including ones the caller already gave up on. */
let inFlight = 0;
/** Room for a poll and a remote command at the same time, not for a pile of stuck ones. */
const MAX_IN_FLIGHT = 2;

/** Removes trailing slashes and adds http:// when no scheme is given. */
export function normaliseUrl(raw: string): string {
  let url = raw.trim();
  if (!url) return "";
  if (!/^https?:\/\//i.test(url)) url = `http://${url}`;
  return url.replace(/\/+$/, "");
}

export function query(params: Record<string, string | number | undefined>): string {
  const parts: string[] = [];
  for (const key of Object.keys(params)) {
    const value = params[key];
    if (value === undefined || value === "") continue;
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  }
  return parts.length ? `?${parts.join("&")}` : "";
}

/**
 * Runs one request with a timeout and maps transport failures to short messages.
 * Returns the status and the raw body; the caller decides what a status means.
 */
export async function request(fetchFn: FetchFn, url: string, init?: Parameters<FetchFn>[1]):
  Promise<{ status: number; body: string }> {
  // A request given up on after the timeout is still open on the bar: fetch cannot be
  // aborted. Starting more on top of it piles up connections the device has to hold, so
  // wait until the stragglers settle instead.
  if (inFlight >= MAX_IN_FLIGHT) throw new AppError("Server timeout", false, "previous request still open");
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      reject(new AppError("Server timeout"));
    }, TIMEOUT_MS);
  });
  inFlight += 1;
  let settled = false;
  const done = () => {
    if (settled) return;
    settled = true;
    inFlight -= 1;
  };
  try {
    const pending = fetchFn(url, init);
    // A failed fetch never reaches text(), nor does a late reply nobody waits for any more.
    pending.then(() => { if (timedOut) done(); }, done);
    const res = await Promise.race([pending, timeout]);
    const text = res.text();
    text.then(done, done);
    const body = await Promise.race([text, timeout]);
    return { status: res.status, body };
  } catch (err) {
    if (!timedOut) done(); // the request failed outright, it is not open any more
    if (err instanceof AppError) throw err;
    const detail = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    throw new AppError("Server unreachable", false, detail);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * Largest body handed to JSON.parse. The parsed objects take several times the text's size,
 * and running out of JS heap does not throw on the bar: it reboots the whole device.
 */
export const MAX_PARSE_CHARS = 48 * 1024;

/**
 * Cuts the values of the given top-level-or-nested array keys out of a JSON text, leaving `[]`,
 * without parsing it. Used to drop the play queue Jellyfin sends with every session, which the
 * app never reads and which grows with the queue length. Strings and escapes are respected.
 */
export function dropArrays(body: string, keys: string[]): string {
  let out = "";
  let from = 0;
  let i = 0;
  while (i < body.length) {
    const c = body.charCodeAt(i);
    if (c !== 34) { // not a quote
      i++;
      continue;
    }
    // Read the string starting at i.
    let j = i + 1;
    while (j < body.length) {
      const d = body.charCodeAt(j);
      if (d === 92) j += 2; // backslash escape
      else if (d === 34) break;
      else j++;
    }
    const name = body.slice(i + 1, j);
    i = j + 1;
    if (keys.indexOf(name) < 0) continue;
    // A key is followed by optional spaces, a colon, optional spaces, then the value.
    let k = i;
    while (k < body.length && body.charCodeAt(k) <= 32) k++;
    if (body.charCodeAt(k) !== 58) continue; // ":"
    k++;
    while (k < body.length && body.charCodeAt(k) <= 32) k++;
    if (body.charCodeAt(k) !== 91) continue; // "["
    // Find the matching "]", skipping strings.
    let depth = 0;
    let m = k;
    for (; m < body.length; m++) {
      const e = body.charCodeAt(m);
      if (e === 34) {
        m++;
        while (m < body.length && body.charCodeAt(m) !== 34) m += body.charCodeAt(m) === 92 ? 2 : 1;
      } else if (e === 91 || e === 123) depth++;
      else if (e === 93 || e === 125) {
        depth--;
        if (depth === 0) break;
      }
    }
    if (m >= body.length) break; // truncated: leave the rest as is
    out += body.slice(from, k) + "[]";
    from = m + 1;
    i = from;
  }
  return from === 0 ? body : out + body.slice(from);
}

export function parseJson(body: string): unknown {
  if (body.length > MAX_PARSE_CHARS) throw new AppError("Server reply too big", false, `${body.length} chars`);
  try {
    return JSON.parse(body);
  } catch {
    throw new AppError("Bad server reply");
  }
}
