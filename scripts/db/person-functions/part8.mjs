// Apple In-App Purchase (supabase/migrations/20261208170000_apple_billing.sql,
// docs/apple-billing.md): the workspace that pays for the plan owns each Apple subscription and
// each credit grant, like Stripe's billing tables. No function here uses auth.uid(): the server
// verifies the person and the workspace before calling them (service_role only).
export const workspaceTables = ["fluid_private.apple_subscriptions", "fluid_private.apple_transaction_grants"];
