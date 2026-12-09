// Google Play Billing (supabase/migrations/20261209100000_google_play_billing.sql,
// docs/google-billing.md): the workspace that pays for the plan owns each Google subscription
// and each credit grant, like Apple's and Stripe's billing tables. No function here uses
// auth.uid(): the server verifies the person and the workspace before calling them
// (service_role only).
export const workspaceTables = ["fluid_private.google_subscriptions", "fluid_private.google_order_grants"];
