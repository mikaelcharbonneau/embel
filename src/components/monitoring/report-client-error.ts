import { buildClientErrorReport, type ClientErrorSource } from "@/domain/client-error-report";

const MAX_REPORTS_PER_PAGE = 5;
const seen = new Set<string>();

/**
 * Tells the server that this page broke, so the failure shows in the logs and can alert the owner
 * (docs/monitoring.md). Sends the error's type and code locations only, never its message. At most
 * five different errors per page load, production only, and it can never throw or block the page.
 */
export function reportClientError(error: unknown, source: ClientErrorSource): void {
  try {
    if (process.env.NODE_ENV !== "production" || typeof window === "undefined") return;
    const report = buildClientErrorReport(error, source, window.location.pathname);
    if (!report) return;
    const key = `${report.name}|${report.digest ?? ""}|${report.frames[0] ?? ""}`;
    if (seen.has(key) || seen.size >= MAX_REPORTS_PER_PAGE) return;
    seen.add(key);
    void fetch("/api/client-errors", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(report),
      credentials: "same-origin",
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    /* Reporting a failure must never cause another one. */
  }
}
