import "server-only";
import { JWT, OAuth2Client } from "google-auth-library";
import { z } from "zod";
import { planForGoogleProduct } from "@/domain/google-billing";
import { getApplicationOrigin, getGooglePlayBillingConfiguration } from "../config";
import { ApiError, errorResponse, logServerError, privateJson } from "../http/errors";
import { readBoundedBytes } from "../http/request";
import type { BillingStore, GooglePurchaseRecord } from "./store";

/**
 * Google Play Billing on the server (docs/google-billing.md). The app's word is never taken for a purchase:
 * every purchase token, whether the app sent it or a real-time developer notification named it, is read from
 * Google's Play Developer API (purchases.subscriptionsv2) with the server's service account, and what Google
 * answers is recorded.
 */

const ANDROID_PUBLISHER = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications";
const PUBLISHER_SCOPE = "https://www.googleapis.com/auth/androidpublisher";

/** The part of Google's SubscriptionPurchaseV2 that Embel reads. */
const subscriptionPurchaseSchema = z.looseObject({
  startTime: z.string().optional(),
  subscriptionState: z.string().optional(),
  linkedPurchaseToken: z.string().optional(),
  // Present (an empty object) for a license tester's purchase.
  testPurchase: z.looseObject({}).optional(),
  acknowledgementState: z.string().optional(),
  externalAccountIdentifiers: z.looseObject({ obfuscatedExternalAccountId: z.string().optional() }).optional(),
  latestOrderId: z.string().optional(),
  lineItems: z
    .array(
      z.looseObject({
        productId: z.string().optional(),
        expiryTime: z.string().optional(),
        latestSuccessfulOrderId: z.string().optional(),
        autoRenewingPlan: z.looseObject({ autoRenewEnabled: z.boolean().optional() }).optional(),
        deferredItemReplacement: z.looseObject({ productId: z.string().optional() }).optional(),
      }),
    )
    .optional(),
});
export type GoogleSubscriptionPurchase = z.infer<typeof subscriptionPurchaseSchema>;

/** Google's Play Developer API, as Embel uses it. */
export interface GooglePlayApi {
  /** The subscription a purchase token names, or null when Google does not know it for this app. */
  getSubscription(purchaseToken: string): Promise<GoogleSubscriptionPurchase | null>;
  /** Acknowledges a purchase, so Google does not refund it after three days. */
  acknowledge(productId: string, purchaseToken: string): Promise<void>;
}

const TOKEN_PATTERN = /^[A-Za-z0-9._:-]{10,1000}$/u;
const ORDER_PATTERN = /^[A-Za-z0-9._:-]{1,200}$/u;

let publisher: { key: string; client: JWT } | null = null;

/** The Play Developer API through the service account in GOOGLE_PLAY_SERVICE_ACCOUNT_KEY. Without it, every
 * call answers 503 integration_unavailable: a missing setting, not a bad purchase. */
export function googlePlayApi(fetcher: typeof fetch = fetch): GooglePlayApi {
  const config = getGooglePlayBillingConfiguration();
  const account = config.serviceAccount;
  const base = `${ANDROID_PUBLISHER}/${encodeURIComponent(config.packageName)}/purchases`;

  async function call(path: string, method: "GET" | "POST"): Promise<Response> {
    if (!account) throw new ApiError("integration_unavailable");
    const key = `${account.email}:${account.privateKey.length}`;
    if (publisher?.key !== key) {
      publisher = {
        key,
        client: new JWT({ email: account.email, key: account.privateKey, scopes: [PUBLISHER_SCOPE] }),
      };
    }
    let token: string | null | undefined;
    try {
      token = (await publisher.client.getAccessToken()).token;
    } catch (error) {
      logServerError("google_play_sign_in_failed", error);
      throw new ApiError("integration_unavailable");
    }
    if (!token) throw new ApiError("integration_unavailable");
    try {
      return await fetcher(`${base}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          ...(method === "POST" ? { "content-type": "application/json" } : {}),
        },
        body: method === "POST" ? "{}" : undefined,
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      logServerError("google_play_unreachable", error);
      throw new ApiError("integration_unavailable");
    }
  }

  return {
    async getSubscription(purchaseToken) {
      if (!TOKEN_PATTERN.test(purchaseToken)) return null;
      const response = await call(`/subscriptionsv2/tokens/${encodeURIComponent(purchaseToken)}`, "GET");
      // Google answers 400, 404 or 410 for a token it does not know for this app (or no longer keeps).
      if ([400, 404, 410].includes(response.status)) return null;
      if (!response.ok) {
        logServerError("google_play_read_failed", new Error(`status ${response.status}`), {
          status: String(response.status),
        });
        throw new ApiError("integration_unavailable");
      }
      const parsed = subscriptionPurchaseSchema.safeParse(await response.json().catch(() => null));
      if (!parsed.success) throw new ApiError("integration_unavailable");
      return parsed.data;
    },
    async acknowledge(productId, purchaseToken) {
      const response = await call(
        `/subscriptions/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(purchaseToken)}:acknowledge`,
        "POST",
      );
      if (!response.ok) {
        logServerError("google_play_acknowledge_failed", new Error(`status ${response.status}`), {
          status: String(response.status),
        });
        throw new ApiError("integration_unavailable");
      }
    },
  };
}

const date = (value: string | undefined) => {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
};

/**
 * What a subscription read from Google means for the workspace. "pending" while Google waits for a payment
 * (nothing is paid yet). Null when it is not one of Embel's subscriptions or carries nothing to apply.
 */
export function googleRecordFrom(
  purchase: GoogleSubscriptionPurchase,
  purchaseToken: string,
  syncedAt: Date,
  now = new Date(),
): Omit<GooglePurchaseRecord, "ownerId"> | "pending" | null {
  if (purchase.subscriptionState === "SUBSCRIPTION_STATE_PENDING") return "pending";
  const item = purchase.lineItems?.find((line) => planForGoogleProduct(line.productId) !== null);
  const plan = planForGoogleProduct(item?.productId);
  const end = date(item?.expiryTime);
  // Embel sells auto-renewing plans only.
  if (!item || !plan || !end || !item.autoRenewingPlan || !TOKEN_PATTERN.test(purchaseToken)) return null;

  let status: GooglePurchaseRecord["status"];
  switch (purchase.subscriptionState) {
    case "SUBSCRIPTION_STATE_ACTIVE":
      status = "active";
      break;
    case "SUBSCRIPTION_STATE_CANCELED":
      // Cancelled means it won't renew: it still pays until the end of the period.
      status = end > now ? "active" : "expired";
      break;
    case "SUBSCRIPTION_STATE_IN_GRACE_PERIOD":
      status = "grace";
      break;
    case "SUBSCRIPTION_STATE_ON_HOLD":
      status = "hold";
      break;
    case "SUBSCRIPTION_STATE_PAUSED":
      status = "paused";
      break;
    case "SUBSCRIPTION_STATE_EXPIRED":
    case "SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED":
      status = "expired";
      break;
    default:
      return null;
  }

  // Google gives the period's end only. Embel's plans are monthly, so the period started a month before it,
  // or when the subscription started if that is later (a license tester's renewals come every few minutes).
  const monthBefore = new Date(end);
  monthBefore.setUTCMonth(monthBefore.getUTCMonth() - 1);
  const started = date(purchase.startTime);
  const start = started && started > monthBefore && started < end ? started : monthBefore;

  const autoRenew =
    purchase.subscriptionState !== "SUBSCRIPTION_STATE_CANCELED" && item.autoRenewingPlan.autoRenewEnabled === true;
  const nextPlan = planForGoogleProduct(item.deferredItemReplacement?.productId);
  const orderId = item.latestSuccessfulOrderId ?? purchase.latestOrderId ?? null;
  const linked = purchase.linkedPurchaseToken ?? null;
  return {
    purchaseToken,
    linkedPurchaseToken: linked && TOKEN_PATTERN.test(linked) && linked !== purchaseToken ? linked : null,
    orderId: orderId && ORDER_PATTERN.test(orderId) ? orderId : null,
    productId: item.productId!,
    planId: plan,
    testPurchase: purchase.testPurchase !== undefined,
    periodStart: start,
    periodEnd: end,
    status,
    autoRenew,
    pendingPlanId: autoRenew && nextPlan && nextPlan !== plan ? nextPlan : null,
    syncedAt,
  };
}

export const googlePurchaseRequestSchema = z.strictObject({
  productId: z.string().min(1).max(200),
  purchaseToken: z.string().regex(TOKEN_PATTERN),
});

/**
 * Records a purchase the Android app made for a workspace. The workspace is the one the request acts in, which
 * must be the purchase's obfuscated account id (the app sets it to the workspace's id when it buys), so a
 * purchase cannot be moved to another workspace by sending it again.
 */
export async function recordGooglePurchase(
  store: BillingStore,
  api: GooglePlayApi,
  workspaceId: string,
  productId: string,
  purchaseToken: string,
): Promise<void> {
  if (!planForGoogleProduct(productId)) throw new ApiError("google_purchase_invalid");
  const purchase = await api.getSubscription(purchaseToken);
  if (!purchase) throw new ApiError("google_purchase_invalid");
  const account = purchase.externalAccountIdentifiers?.obfuscatedExternalAccountId;
  if (account?.toLowerCase() !== workspaceId.toLowerCase()) throw new ApiError("google_purchase_invalid");
  const record = googleRecordFrom(purchase, purchaseToken, new Date());
  if (record === "pending") throw new ApiError("billing_pending");
  if (!record) throw new ApiError("google_purchase_invalid");
  await store.applyGooglePurchase({ ...record, ownerId: workspaceId.toLowerCase() });
}

/** Who signed a Pub/Sub push request: the token's email, when Google's signature, audience and expiry hold. */
export type PushTokenVerifier = (token: string, audience: string) => Promise<{ email: string } | null>;

let oidc: OAuth2Client | null = null;

/** Pub/Sub's push authentication: an OpenID Connect token signed by Google for the subscription's service
 * account, checked with Google's own library. */
export const verifyPushToken: PushTokenVerifier = async (token, audience) => {
  oidc ??= new OAuth2Client();
  try {
    const ticket = await oidc.verifyIdToken({ idToken: token, audience });
    const payload = ticket.getPayload();
    if (!payload?.email || payload.email_verified !== true) return null;
    if (payload.iss !== "https://accounts.google.com" && payload.iss !== "accounts.google.com") return null;
    return { email: payload.email };
  } catch {
    return null;
  }
};

/** Pub/Sub push messages are a few kilobytes. */
const MAX_NOTIFICATION_BYTES = 64 * 1024;
const pushBodySchema = z.object({
  message: z.object({ data: z.string().min(1).max(40_000), messageId: z.string().regex(ORDER_PATTERN) }),
});
const notificationSchema = z.looseObject({
  packageName: z.string().optional(),
  subscriptionNotification: z
    .looseObject({ notificationType: z.number().int().optional(), purchaseToken: z.string().optional() })
    .optional(),
  voidedPurchaseNotification: z
    .looseObject({ purchaseToken: z.string().optional(), productType: z.number().int().optional() })
    .optional(),
  testNotification: z.looseObject({}).optional(),
  oneTimeProductNotification: z.looseObject({}).optional(),
});

/** Refusals that the same notification would meet again: logged and acknowledged. */
const SETTLED_REFUSALS = new Set([
  "google_other_workspace",
  "billing_active_stripe",
  "billing_active_apple",
  "not_found",
]);

/**
 * Real-time developer notifications from Google Play, through a Pub/Sub push subscription: renewals, plan
 * changes, cancellations, holds, refunds. The push token is verified before anything else; the notification
 * only names a purchase token, whose subscription is then read from Google. Each message is applied once. A
 * failure answers 500 so Pub/Sub sends it again (every step is idempotent).
 */
export async function handleGoogleNotification(
  request: Request,
  dependencies: () => { store: BillingStore; api: GooglePlayApi; verify?: PushTokenVerifier },
) {
  let config: ReturnType<typeof getGooglePlayBillingConfiguration>;
  let audience: string;
  try {
    config = getGooglePlayBillingConfiguration();
    if (!config.serviceAccount || !config.notificationSender) throw new ApiError("integration_unavailable");
    audience = config.notificationAudience ?? `${getApplicationOrigin()}/api/billing/google/notifications`;
  } catch (error) {
    return errorResponse(error instanceof ApiError ? error : new ApiError("integration_unavailable"));
  }

  const { store, api, verify = verifyPushToken } = dependencies();
  const bearer = /^Bearer ([A-Za-z0-9._-]{20,4096})$/u.exec(request.headers.get("authorization") ?? "")?.[1];
  const signer = bearer ? await verify(bearer, audience) : null;
  if (!signer || signer.email.toLowerCase() !== config.notificationSender.toLowerCase()) {
    return errorResponse(new ApiError("invalid_signature"));
  }

  let messageId: string;
  let notification: z.infer<typeof notificationSchema>;
  try {
    const body = await readBoundedBytes(request, MAX_NOTIFICATION_BYTES);
    const push = pushBodySchema.safeParse(JSON.parse(Buffer.from(body).toString("utf8")));
    if (!push.success) throw new ApiError("invalid_input");
    messageId = push.data.message.messageId;
    const parsed = notificationSchema.safeParse(
      JSON.parse(Buffer.from(push.data.message.data, "base64").toString("utf8")),
    );
    if (!parsed.success) throw new ApiError("invalid_input");
    notification = parsed.data;
  } catch (error) {
    return errorResponse(error instanceof ApiError ? error : new ApiError("invalid_input"));
  }

  const subscription = notification.subscriptionNotification;
  const voided = notification.voidedPurchaseNotification;
  const type = subscription
    ? `SUBSCRIPTION_${subscription.notificationType ?? "UNKNOWN"}`
    : voided
      ? "VOIDED_PURCHASE"
      : notification.testNotification
        ? "TEST"
        : "OTHER";
  // A notification for another app on the same Play developer account.
  if (notification.packageName !== config.packageName) {
    logServerError("google_notification_other_app", new Error("other package"), { type });
    return privateJson({ received: true });
  }

  try {
    if (await store.googleNotificationSeen(messageId)) return privateJson({ received: true });
    // Product type 1 is a subscription; a refunded one-time product is not Embel's.
    const token = subscription?.purchaseToken ?? (voided?.productType === 1 ? voided.purchaseToken : undefined);
    if (token) {
      const purchase = await api.getSubscription(token);
      const record = purchase ? googleRecordFrom(purchase, token, new Date()) : null;
      if (!purchase || !record) {
        logServerError("google_notification_without_subscription", new Error("not applied"), { type });
      } else if (record !== "pending") {
        const account = purchase.externalAccountIdentifiers?.obfuscatedExternalAccountId;
        const ownerId =
          (await store.googleOwner(token)) ??
          (record.linkedPurchaseToken ? await store.googleOwner(record.linkedPurchaseToken) : null) ??
          (z.uuid().safeParse(account).success ? account!.toLowerCase() : null);
        if (!ownerId) {
          logServerError("google_notification_without_workspace", new Error("no workspace"), { type });
        } else {
          let applied = false;
          try {
            await store.applyGooglePurchase({ ...record, ownerId });
            applied = true;
          } catch (error) {
            if (!(error instanceof ApiError && SETTLED_REFUSALS.has(error.code))) throw error;
            logServerError("google_notification_refused", error, { type, code: error.code });
          }
          // The app acknowledges after the server records a purchase. If it never could (closed right after
          // paying), the server does, so Google does not refund a plan the workspace has. A refused purchase
          // stays unacknowledged: Google refunds it.
          if (
            applied &&
            record.status === "active" &&
            purchase.acknowledgementState === "ACKNOWLEDGEMENT_STATE_PENDING"
          ) {
            await api.acknowledge(record.productId, token).catch(() => undefined);
          }
        }
      }
    }
    await store.recordGoogleNotification(messageId, type);
    return privateJson({ received: true });
  } catch (error) {
    logServerError("google_notification_failed", error, { type });
    return privateJson({ error: { code: "retry" } }, 500);
  }
}
