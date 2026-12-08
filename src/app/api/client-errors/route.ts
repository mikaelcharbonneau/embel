import { z } from "zod";
import {
  CLIENT_ERROR_DIGEST,
  CLIENT_ERROR_FRAME,
  CLIENT_ERROR_MAX_BYTES,
  CLIENT_ERROR_MAX_FRAMES,
  CLIENT_ERROR_NAME,
  CLIENT_ERROR_SOURCES,
  clientRoutePattern,
} from "@/domain/client-error-report";
import { errorResponse, logServerEvent } from "@/server/http/errors";
import { assertMutationOrigin, readJson } from "@/server/http/request";

export const dynamic = "force-dynamic";

const reportSchema = z.strictObject({
  source: z.enum(CLIENT_ERROR_SOURCES),
  name: z.string().regex(CLIENT_ERROR_NAME),
  path: z.string().min(1).max(300),
  digest: z.string().regex(CLIENT_ERROR_DIGEST).optional(),
  frames: z.array(z.string().regex(CLIENT_ERROR_FRAME)).max(CLIENT_ERROR_MAX_FRAMES),
});

// Anyone can call this route, signed in or not, so one function instance writes at most this many
// lines a minute; the rest are dropped quietly. The firewall's own limits come first.
const MAX_PER_MINUTE = 30;
let windowStart = 0;
let windowCount = 0;

function admitted(now = Date.now()) {
  if (now - windowStart >= 60_000) {
    windowStart = now;
    windowCount = 0;
  }
  windowCount += 1;
  return windowCount <= MAX_PER_MINUTE;
}

/** Records that a page broke in someone's browser (docs/monitoring.md). The report is checked
 * field by field and the page address is reduced to a pattern again here, so nothing typed,
 * no message and no address can reach the logs. Answers 204 with nothing in it. */
export async function POST(request: Request) {
  try {
    assertMutationOrigin(request);
    const report = await readJson(request, reportSchema, CLIENT_ERROR_MAX_BYTES);
    if (admitted()) {
      logServerEvent("client_error", {
        name: report.name,
        source: report.source,
        routePath: clientRoutePattern(report.path),
        digest: report.digest,
        frames: report.frames,
      });
    }
    return new Response(null, { status: 204, headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}
