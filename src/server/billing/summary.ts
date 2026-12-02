import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { billingSummarySchema } from "@/domain/billing";
import { ApiError } from "../http/errors";

/** Read with the person's own login, for one workspace they belong to (get_billing_summary(p_workspace_id)
 * checks membership). */
export async function getBillingSummary(auth: { client: SupabaseClient; workspaceId: string }) {
  const { data, error } = await auth.client.rpc("get_billing_summary", { p_workspace_id: auth.workspaceId });
  if (error) {
    if (error.code === "42501") throw new ApiError("unauthenticated");
    if (error.code === "P0002") throw new ApiError("not_found");
    throw new ApiError("integration_unavailable");
  }
  const summary = billingSummarySchema.safeParse(data);
  if (!summary.success) throw new ApiError("integration_unavailable");
  return summary.data;
}
