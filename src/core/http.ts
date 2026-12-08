import { AppError, type FetchFn } from "./types.ts";

const TIMEOUT_MS = 8000;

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
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new AppError("Server timeout")), TIMEOUT_MS);
  });
  try {
    const res = await Promise.race([fetchFn(url, init), timeout]);
    const body = await Promise.race([res.text(), timeout]);
    return { status: res.status, body };
  } catch (err) {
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
