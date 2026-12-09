# Apple In-App Purchase: plans bought in the iPhone and iPad app

_December 8, 2026. Owner decision: the app sells Pro and Studio with Apple's In-App Purchase, at the website's
prices ($7.99 and $27.99 a month); the website keeps Stripe ([payments.md](payments.md))._

## What stays the same

A plan belongs to a **workspace**, whoever pays for it, and its credits follow the Stripe rules
([payments.md](payments.md), "Credit rules"). Only the workspace's owner buys (`authorize_workspace_billing`);
members see the plan read-only. Credits never roll over.

## Products

| Plan | Product id | Subscription group |
|---|---|---|
| Pro | `com.embel.ios.pro.monthly` | Embel plans (level 2) |
| Studio | `com.embel.ios.studio.monthly` | Embel plans (level 1) |

`src/domain/apple-billing.ts` holds the ids. The app sets each purchase's `appAccountToken` to the workspace's
id, which ties the subscription to that workspace.

## How a purchase arrives

1. **From the app**: `POST /api/billing/apple/transactions` with `X-Embel-Workspace` and
   `{ "signedTransaction": "<StoreKit jwsRepresentation>" }`. The workspace's owner only. The server verifies
   the JWS with Apple's library (`@apple/app-store-server-library`) against Apple's root certificates
   (`src/server/billing/apple-roots.ts`), requires `appAccountToken` = the workspace, and applies it. It answers
   the workspace's billing summary. The app finishes the StoreKit transaction only after a 200 or a definite
   refusal, so a failed call is sent again at the next launch.
2. **From Apple**: App Store Server Notifications v2 at `POST /api/billing/apple/notifications` (renewals, plan
   changes, cancellations, grace and retry periods, expiry, refunds). The signed payload, its transaction and
   its renewal information are verified the same way. Each `notificationUUID` is applied once
   (`apple_notifications`). A refusal that a retry would not change (`apple_other_workspace`,
   `billing_active_stripe`, a deleted workspace) is logged and acknowledged. Any other failure answers 500 so
   Apple sends it again.

Both end in `billing_apply_apple_transaction` (migration `20261208170000_apple_billing`):

- The subscription is stored by Apple's original transaction id with its plan, status (active, grace, retry,
  expired, revoked), period, auto-renew and the plan for the next renewal. An older signed record never
  overwrites a newer one (`apple_signed_at`).
- Each transaction grants credits once (`apple_transaction_grants`), through
  `fluid_private.billing_grant_store_period`, the rules any app store shares. A purchase or renewal starts a
  new period with the plan's allowance. **An upgrade (Pro to Studio) is a new period too**: Apple restarts the
  billing period and refunds the unused Pro time itself, so Studio's full 500 credits apply from that moment. A
  switch to the smaller plan starts at the renewal (Apple's rule); until then the summary carries
  `pendingPlanId`.
- Grace and retry periods keep the plan (shown as `past_due`). Expired, refunded or revoked returns the
  workspace to Free unless another live subscription remains. If Apple's last notification were missed, an
  Apple status stops counting 3 days (active), 16 days (grace) or 60 days (retry) after its period ends.
- **One way to pay at a time.** A new Apple subscription for a workspace with a live Stripe one is refused
  (`billing_active_stripe`); Checkout and the portal refuse a workspace that pays through Apple
  (`billing_active_apple`). The Plans page tells such a workspace to manage its plan in the iPhone's Settings.
- **One Apple ID, one Embel plan.** An Apple subscription stays with the workspace that first recorded it. A
  later transaction of it naming another workspace is refused (`apple_other_workspace`).

`get_billing_summary(uuid)` gains `store` (`"stripe"`, `"apple"` or null) and, for Apple,
`subscription.appleOriginalTransactionId` and `appleProductId`.

## Environments

Signed purchases say where they were made. The server accepts:

- **Sandbox** always (App Review buys in the sandbox against the production server).
- **Production** once `APPLE_APP_APPLE_ID` is set (the app's numeric Apple ID, App Store Connect → the app →
  App Information → Apple ID). Without it a Production purchase answers 503 `integration_unavailable`.
- **Xcode** (local StoreKit testing in the simulator) only outside Vercel production and only with
  `EMBEL_APPLE_ACCEPT_XCODE=1`: Xcode signs with a local certificate no server can check.

| Variable | Use |
|---|---|
| `APPLE_APP_APPLE_ID` | The app's numeric Apple ID. Required for real purchases. Not secret. |
| `APPLE_BUNDLE_ID` | Optional; default `com.embel.ios`. |
| `EMBEL_APPLE_ACCEPT_XCODE` | `1` on a preview or local server only, for Xcode StoreKit testing. |

No App Store Server API key is needed: everything the server reads is signed by Apple. (A key is only needed
later for server-side look-ups, such as a refund history.)

## Deleting a workspace or account

Apple subscriptions can only be cancelled by the person, in their Apple account settings. Deleting the
workspace purges its Apple rows; the app's Delete account screen says to cancel an Apple plan first.

## Release steps

1. Merge, deploy the web app, then apply `20261208170000_apple_billing.sql` (the website's billing schema
   accepts the new `store` key from this release on, so the app goes first).
2. App Store Connect (paid Apple Developer Program, Account Holder):
   - Business: accept the **Paid Apps agreement**, add bank and tax details.
   - Apply for the **App Store Small Business Program** (15% instead of 30%).
   - The app → Subscriptions: group **Embel plans**, products as in the table above, $7.99 and $27.99 USD,
     with display names, descriptions and a review screenshot.
   - The app → App Information → **App Store Server Notifications**: Version 2,
     Production and Sandbox URL `https://www.embel.xyz/api/billing/apple/notifications`.
   - Users and Access → Sandbox: a sandbox tester account.
3. Vercel (production): add `APPLE_APP_APPLE_ID`, redeploy.
4. Test with a sandbox tester on a device: buy Pro, upgrade to Studio, cancel in Settings, and check `/plans` on
   the website shows Apple as the payer.

## Not verified yet

No real Apple-signed purchase has reached this server: the verification path is Apple's own library, and the
unit tests mock it. Sandbox purchases need the paid developer account and the App Store Connect setup above.
