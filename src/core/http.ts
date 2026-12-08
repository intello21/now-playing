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

export function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    throw new AppError("Bad server reply");
  }
}
