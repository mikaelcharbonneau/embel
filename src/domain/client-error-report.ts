/**
 * What the browser tells the server when a page breaks (docs/monitoring.md). Shared by the browser,
 * which builds the report, and the route, which checks it again.
 *
 * A report never carries the error's message, the real address, a query string or anything typed:
 * those can hold emails, one-time codes or brand text. It carries the error's type, the page as a
 * pattern (`/brands/account/:id`), Next's digest when there is one, and where in Embel's own
 * script files the error happened.
 */
export type ClientErrorSource = "error" | "rejection" | "boundary";
export type ClientErrorReport = {
  source: ClientErrorSource;
  name: string;
  path: string;
  digest?: string;
  frames: string[];
};

export const CLIENT_ERROR_SOURCES: readonly ClientErrorSource[] = ["error", "rejection", "boundary"];
export const CLIENT_ERROR_MAX_BYTES = 4096;
export const CLIENT_ERROR_MAX_FRAMES = 6;
export const CLIENT_ERROR_NAME = /^[A-Za-z][A-Za-z0-9_]{0,59}$/;
export const CLIENT_ERROR_DIGEST = /^[A-Za-z0-9_-]{1,64}$/;
/** One of Embel's own script files with a line and a column, e.g. `chunks/app/page-1a2b.js:1:2345`. */
export const CLIENT_ERROR_FRAME = /^[A-Za-z0-9_.\/[\]()@-]{1,140}\.js:\d{1,7}:\d{1,7}$/;

const OWN_SCRIPT = /\/_next\/static\/([A-Za-z0-9_.\/[\]()@%-]{1,140}?\.js)(?:\?[^\s:)]*)?:(\d{1,7}):(\d{1,7})/;
const PLAIN_SEGMENT = /^[a-z][a-z-]{0,23}$/;

/** `/brands/account/3f2c…/logo?x=1` becomes `/brands/account/:id/logo`. Only short lowercase words
 * are kept; ids, tokens and anything unusual become `:id`. */
export function clientRoutePattern(pathname: string): string {
  const path = String(pathname).split(/[?#]/, 1)[0] ?? "";
  const segments = path
    .split("/")
    .filter(Boolean)
    .slice(0, 8)
    .map((segment) => (PLAIN_SEGMENT.test(segment) ? segment : ":id"));
  return `/${segments.join("/")}`;
}

/** The places in Embel's own script files named by a stack, most recent first. Function names,
 * other sites' files and browser extensions are left out. */
export function clientErrorFrames(stack: unknown): string[] {
  if (typeof stack !== "string") return [];
  const frames: string[] = [];
  for (const line of stack.slice(0, 20_000).split("\n")) {
    const match = OWN_SCRIPT.exec(line);
    if (!match) continue;
    const frame = `${match[1]!.replaceAll("%5B", "[").replaceAll("%5D", "]")}:${match[2]}:${match[3]}`;
    if (CLIENT_ERROR_FRAME.test(frame)) frames.push(frame);
    if (frames.length === CLIENT_ERROR_MAX_FRAMES) break;
  }
  return frames;
}

/**
 * Builds the report for one browser error, or null when there is nothing worth sending: an error
 * that does not come from Embel's own scripts (a browser extension, another site's script) is not
 * ours to fix. A page that showed its "couldn't load" screen is always reported.
 */
export function buildClientErrorReport(
  error: unknown,
  source: ClientErrorSource,
  pathname: string,
): ClientErrorReport | null {
  const value = (typeof error === "object" && error !== null ? error : {}) as {
    name?: unknown;
    stack?: unknown;
    digest?: unknown;
  };
  const frames = clientErrorFrames(value.stack);
  const digest = typeof value.digest === "string" && CLIENT_ERROR_DIGEST.test(value.digest) ? value.digest : undefined;
  if (source !== "boundary" && frames.length === 0) return null;
  const name = typeof value.name === "string" && CLIENT_ERROR_NAME.test(value.name) ? value.name : "Error";
  return { source, name, path: clientRoutePattern(pathname), ...(digest ? { digest } : {}), frames };
}
