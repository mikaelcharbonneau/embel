import { getBillingSummary } from "@/server/billing/summary";
import { billingContext } from "@/server/billing/workspace";
import { errorResponse, privateJson } from "@/server/http/errors";

export const dynamic = "force-dynamic";

/** The plan, credits and subscription of the workspace the request acts in, for any of its members (a member
 * reads them; only the owner changes them). */
export async function GET(request: Request) {
  try {
    return privateJson({ billing: await getBillingSummary(await billingContext(request)) });
  } catch (error) {
    return errorResponse(error);
  }
}
