import "server-only";
import {
  AutoRenewStatus,
  Environment,
  NotificationTypeV2,
  SignedDataVerifier,
  Type,
  type JWSRenewalInfoDecodedPayload,
  type JWSTransactionDecodedPayload,
} from "@apple/app-store-server-library";
import { z } from "zod";
import { planForAppleProduct } from "@/domain/apple-billing";
import { getAppleBillingConfiguration, type AppleEnvironmentName } from "../config";
import { ApiError, errorResponse, logServerError, privateJson } from "../http/errors";
import { readBoundedBytes } from "../http/request";
import { APPLE_ROOT_CERTIFICATES } from "./apple-roots";
import type { AppleTransactionRecord, BillingStore } from "./store";

/**
 * Apple In-App Purchase on the server (docs/apple-billing.md). Every signed transaction and notification is
 * verified with Apple's own library against Apple's root certificates before anything is read from it; the
 * app's word is never taken for a purchase.
 */

const ENVIRONMENTS: Record<AppleEnvironmentName, Environment> = {
  Production: Environment.PRODUCTION,
  Sandbox: Environment.SANDBOX,
  Xcode: Environment.XCODE,
};

const verifiers = new Map<string, SignedDataVerifier>();

/** The environment a signed value claims, read before verification only to pick the verifier for it. */
function claimedEnvironment(jws: string, read: (payload: Record<string, unknown>) => unknown): AppleEnvironmentName {
  const part = jws.split(".")[1];
  if (!part) throw new ApiError("apple_transaction_invalid");
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
  } catch {
    throw new ApiError("apple_transaction_invalid");
  }
  const value = payload && typeof payload === "object" ? read(payload as Record<string, unknown>) : undefined;
  if (value === "Production" || value === "Sandbox" || value === "Xcode") return value;
  throw new ApiError("apple_transaction_invalid");
}

/** Apple's verifier for one environment, when this server accepts that environment. */
function verifierFor(environment: AppleEnvironmentName): SignedDataVerifier {
  const config = getAppleBillingConfiguration();
  if (!config.environments.has(environment)) {
    // A Production purchase without APPLE_APP_APPLE_ID is a missing setting, not a bad purchase.
    if (environment === "Production") throw new ApiError("integration_unavailable");
    throw new ApiError("apple_transaction_invalid");
  }
  const key = `${environment}:${config.bundleId}:${config.appAppleId ?? ""}`;
  let verifier = verifiers.get(key);
  if (!verifier) {
    verifier = new SignedDataVerifier(
      APPLE_ROOT_CERTIFICATES,
      true,
      ENVIRONMENTS[environment],
      config.bundleId,
      config.appAppleId ?? undefined,
    );
    verifiers.set(key, verifier);
  }
  return verifier;
}

async function verified<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ApiError) throw error;
    logServerError("apple_signed_data_rejected", error);
    throw new ApiError("apple_transaction_invalid");
  }
}

const date = (millis: number | undefined) =>
  typeof millis === "number" && Number.isFinite(millis) ? new Date(millis) : null;

/**
 * What one verified subscription transaction (and, from a notification, its renewal information) means for the
 * workspace. Null when it is not one of Embel's subscriptions or carries nothing to apply (an upgraded-away
 * transaction, a family-shared copy, missing dates).
 */
export function appleRecordFrom(
  transaction: JWSTransactionDecodedPayload,
  renewal: JWSRenewalInfoDecodedPayload | null,
  signedAt: Date,
  now = new Date(),
): Omit<AppleTransactionRecord, "ownerId"> | null {
  if (transaction.type !== Type.AUTO_RENEWABLE_SUBSCRIPTION) return null;
  if (transaction.isUpgraded) return null;
  if (transaction.inAppOwnershipType && transaction.inAppOwnershipType !== "PURCHASED") return null;
  const plan = planForAppleProduct(transaction.productId);
  const start = date(transaction.purchaseDate);
  const end = date(transaction.expiresDate);
  const original = transaction.originalTransactionId;
  const id = transaction.transactionId;
  const environment = transaction.environment;
  if (!plan || !start || !end || end <= start || !original || !id) return null;
  if (environment !== "Production" && environment !== "Sandbox" && environment !== "Xcode") return null;

  let status: AppleTransactionRecord["status"];
  if (transaction.revocationDate) status = "revoked";
  else if (end > now) status = "active";
  else if ((date(renewal?.gracePeriodExpiresDate) ?? new Date(0)) > now) status = "grace";
  else if (renewal?.isInBillingRetryPeriod) status = "retry";
  else status = "expired";

  const autoRenew = renewal ? renewal.autoRenewStatus === AutoRenewStatus.ON : null;
  const nextPlan = renewal ? planForAppleProduct(renewal.autoRenewProductId) : null;
  return {
    environment,
    originalTransactionId: original,
    transactionId: id,
    productId: transaction.productId!,
    planId: plan,
    periodStart: start,
    periodEnd: end,
    status,
    autoRenew,
    pendingPlanId: autoRenew && nextPlan && nextPlan !== plan ? nextPlan : null,
    signedAt,
  };
}

export const appleTransactionRequestSchema = z.strictObject({
  signedTransaction: z.string().min(20).max(20_000),
});

/**
 * Records a purchase the app made for a workspace: `signedTransaction` is StoreKit's signed transaction. The
 * workspace is the one the request acts in, which must be the purchase's appAccountToken (the app sets it to
 * the workspace's id when it buys), so a purchase cannot be moved to another workspace by sending it again.
 */
export async function recordAppleTransaction(
  store: BillingStore,
  workspaceId: string,
  signedTransaction: string,
): Promise<void> {
  const environment = claimedEnvironment(signedTransaction, (payload) => payload.environment);
  const verifier = verifierFor(environment);
  const transaction = await verified(() => verifier.verifyAndDecodeTransaction(signedTransaction));
  if (transaction.appAccountToken?.toLowerCase() !== workspaceId.toLowerCase()) {
    throw new ApiError("apple_transaction_invalid");
  }
  const record = appleRecordFrom(transaction, null, date(transaction.signedDate) ?? new Date());
  if (!record) throw new ApiError("apple_transaction_invalid");
  await store.applyAppleTransaction({ ...record, ownerId: workspaceId.toLowerCase() });
}

/** Apple's notifications are a few kilobytes; anything near this is not one of them. */
const MAX_NOTIFICATION_BYTES = 256 * 1024;
const notificationBodySchema = z.object({ signedPayload: z.string().min(20).max(200_000) });

/** Refusals that sending the same notification again would not change: logged and acknowledged. */
const SETTLED_REFUSALS = new Set([
  "apple_other_workspace",
  "billing_active_stripe",
  "billing_active_google",
  "not_found",
]);

/**
 * App Store Server Notifications, version 2: renewals, plan changes, cancellations, refunds. The signed payload
 * is verified before anything else; each notification is applied once. A failure answers 500 so Apple sends
 * it again (every step is idempotent).
 */
export async function handleAppleNotification(request: Request, dependencies: () => { store: BillingStore }) {
  let signedPayload: string;
  try {
    const body = await readBoundedBytes(request, MAX_NOTIFICATION_BYTES);
    const parsed = notificationBodySchema.safeParse(JSON.parse(Buffer.from(body).toString("utf8")));
    if (!parsed.success) throw new ApiError("invalid_input");
    signedPayload = parsed.data.signedPayload;
  } catch (error) {
    return errorResponse(error instanceof ApiError ? error : new ApiError("invalid_input"));
  }

  let notification: Awaited<ReturnType<SignedDataVerifier["verifyAndDecodeNotification"]>>;
  let verifier: SignedDataVerifier;
  try {
    const environment = claimedEnvironment(signedPayload, (payload) => {
      const data = payload.data;
      return data && typeof data === "object" ? (data as Record<string, unknown>).environment : undefined;
    });
    verifier = verifierFor(environment);
    notification = await verified(() => verifier.verifyAndDecodeNotification(signedPayload));
  } catch (error) {
    if (error instanceof ApiError && error.code === "apple_transaction_invalid") {
      return errorResponse(new ApiError("invalid_signature"));
    }
    return errorResponse(error);
  }

  const id = notification.notificationUUID;
  const type = String(notification.notificationType ?? "unknown").slice(0, 60);
  try {
    if (!id || !z.uuid().safeParse(id).success) throw new ApiError("invalid_input");
    const { store } = dependencies();
    if (await store.appleNotificationSeen(id)) return privateJson({ received: true });
    if (notification.notificationType !== NotificationTypeV2.TEST && notification.data?.signedTransactionInfo) {
      const transaction = await verified(() =>
        verifier.verifyAndDecodeTransaction(notification.data!.signedTransactionInfo!),
      );
      const renewal = notification.data.signedRenewalInfo
        ? await verified(() => verifier.verifyAndDecodeRenewalInfo(notification.data!.signedRenewalInfo!))
        : null;
      const record = appleRecordFrom(transaction, renewal, date(notification.signedDate) ?? new Date());
      if (record) {
        const ownerId =
          (await store.appleOwner(record.originalTransactionId)) ??
          (z.uuid().safeParse(transaction.appAccountToken).success ? transaction.appAccountToken!.toLowerCase() : null);
        if (!ownerId) {
          logServerError("apple_notification_without_workspace", new Error("no workspace"), { type });
        } else {
          try {
            await store.applyAppleTransaction({ ...record, ownerId });
          } catch (error) {
            if (!(error instanceof ApiError && SETTLED_REFUSALS.has(error.code))) throw error;
            logServerError("apple_notification_refused", error, { type, code: error.code });
          }
        }
      }
    }
    await store.recordAppleNotification(id, type);
    return privateJson({ received: true });
  } catch (error) {
    logServerError("apple_notification_failed", error, { type });
    return privateJson({ error: { code: "retry" } }, 500);
  }
}
