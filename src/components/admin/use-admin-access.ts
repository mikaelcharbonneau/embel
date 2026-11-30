"use client";
import { useEffect, useState } from "react";

// One answer per account per browser tab: the account menu asks on every page.
const KEY = "embel:admin-access:v1";
function recalled(userId: string): boolean | null {
  try {
    const [id, value] = (window.sessionStorage.getItem(KEY) ?? "").split(":");
    return id === userId ? value === "1" : null;
  } catch {
    return null;
  }
}
/** Whether the signed-in account may open the admin area (docs/admin.md). False until known;
 * the server checks again on every admin request, so this only decides whether to show the link. */
export function useAdminAccess(userId: string | null): boolean {
  const [access, setAccess] = useState<{ userId: string; admin: boolean } | null>(null);
  useEffect(() => {
    if (!userId) return;
    const known = recalled(userId);
    if (known !== null) {
      queueMicrotask(() => setAccess({ userId, admin: known }));
      return;
    }
    const controller = new AbortController();
    void fetch("/api/admin/access", {
      credentials: "same-origin",
      cache: "no-store",
      signal: controller.signal,
      headers: { Accept: "application/json" },
    })
      .then(async (response) => (response.ok ? ((await response.json()) as { admin?: unknown }) : null))
      .then((body) => {
        if (!body || controller.signal.aborted) return;
        const admin = body.admin === true;
        try {
          window.sessionStorage.setItem(KEY, `${userId}:${admin ? "1" : "0"}`);
        } catch {
          // Without storage the next page asks again.
        }
        setAccess({ userId, admin });
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [userId]);
  return Boolean(userId && access?.userId === userId && access.admin);
}
