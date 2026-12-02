import "server-only";
import { z } from "zod";
import type { AuthenticatedContext } from "@/server/auth/context";
import { ApiError } from "@/server/http/errors";

const delegation = z.strictObject({
  version: z.literal(1),
  token: z.string().regex(/^[a-f0-9]{64}$/u),
  ownerId: z.uuid(),
  expiresAt: z.iso.datetime({ offset: true }),
});
const issuedBy = (auth: Pick<AuthenticatedContext, "userId">) => auth.userId.toLowerCase();

export async function issueSharedAccountRequest(
  auth: AuthenticatedContext,
  lane: "identity" | "home",
  action: "identity" | "prepare" | "lookup" | "resolve" | "readback" | "save" | "lookup_project",
  args: unknown[],
  signal?: AbortSignal,
): Promise<string> {
  const unavailable = () => new ApiError("integration_unavailable");
  if (signal?.aborted || !z.uuid().safeParse(auth.userId).success || !z.uuid().safeParse(auth.workspaceId).success)
    throw unavailable();
  try {
    // The request acts in the named workspace (Home: the tab's; Identity: the brand's), which the person must belong
    // to. The delegation itself stays the person's.
    const query = auth.client.rpc("issue_shared_account_request", {
      p_lane: lane,
      p_action: action,
      p_arguments: args,
      p_workspace_id: auth.workspaceId,
    });
    const result = await (signal && typeof query.abortSignal === "function" ? query.abortSignal(signal) : query);
    const parsed = delegation.safeParse(result.data);
    if (
      signal?.aborted ||
      result.error ||
      !parsed.success ||
      // The delegation names the person who issued it (its ownerId is a person, not the workspace).
      parsed.data.ownerId !== issuedBy(auth) ||
      Date.parse(parsed.data.expiresAt) <= Date.now() ||
      Date.parse(parsed.data.expiresAt) > Date.now() + 31_000
    )
      throw unavailable();
    return parsed.data.token;
  } catch {
    throw unavailable();
  }
}
