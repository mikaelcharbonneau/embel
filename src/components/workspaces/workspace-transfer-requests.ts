import type { z } from "zod";

// Requests of part 6's controls (transfer a workspace, move a brand, the account-deletion check), with the codes those
// routes answer. Same origin, the captured account in X-Embel-Account, no caching.

/** The answers the controls explain. Anything else is shown as a general failure. */
const KNOWN_CODES = [
  "brand_busy",
  "brand_deleted",
  "brand_linked_names",
  "brand_moving",
  "brand_move_active",
  "move_target_unavailable",
  "move_incomplete",
  "transfer_member_required",
  "transfer_owner_limit",
  "workspace_has_members",
  "workspace_unavailable",
  "not_found",
  "unauthenticated",
  "reauthentication_required",
  "confirmation_mismatch",
  "deletion_incomplete",
  "integration_unavailable",
] as const;
export type WorkspaceActionCode = (typeof KNOWN_CODES)[number];

export class WorkspaceActionError extends Error {
  constructor(
    readonly status: number,
    readonly code?: WorkspaceActionCode,
    /** Extra fields of the error body the caller asked for (for example the workspaces that block a deletion). */
    readonly details: Record<string, unknown> = {},
  ) {
    super("The request could not be completed.");
    this.name = "WorkspaceActionError";
  }
}

const MAX_ERROR_BYTES = 16_384;

async function readError(response: Response) {
  if (response.headers.get("content-type")?.split(";", 1)[0]?.trim() !== "application/json") return {};
  try {
    const text = await response.text();
    if (text.length > MAX_ERROR_BYTES) return {};
    const body: unknown = JSON.parse(text);
    if (!body || typeof body !== "object" || !("error" in body) || !body.error || typeof body.error !== "object")
      return {};
    const { code, ...rest } = body.error as Record<string, unknown>;
    const known = KNOWN_CODES.find((item) => item === code);
    return { code: known, details: rest };
  } catch {
    return {};
  }
}

export async function workspaceAction<T>(
  path: string,
  schema: z.ZodType<T>,
  options: { accountId: string; method?: "GET" | "POST"; body?: unknown; signal?: AbortSignal },
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: options.method ?? "GET",
      credentials: "same-origin",
      mode: "same-origin",
      cache: "no-store",
      signal: options.signal,
      headers: {
        Accept: "application/json",
        "X-Embel-Account": options.accountId,
        ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    // No answer at all: the change may or may not have happened.
    throw new WorkspaceActionError(0);
  }
  if (!response.ok) {
    const { code, details } = await readError(response);
    throw new WorkspaceActionError(response.status, code, details);
  }
  let result: unknown;
  try {
    result = await response.json();
  } catch {
    throw new WorkspaceActionError(502);
  }
  const parsed = schema.safeParse(result);
  if (!parsed.success) throw new WorkspaceActionError(502);
  return parsed.data;
}
