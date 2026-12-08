import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { accountAdminClient } from "@/server/account/admin";
import type { AppAttestEnvironment } from "./verify";

/** The App Attest records (challenges and attested keys), through the server-only database functions in
 * `supabase/migrations/20261208100000_app_attest.sql`. */
export interface AppAttestStore {
  issueChallenge(userId: string, challenge: string): Promise<"issued" | "rate_limited">;
  registerKey(input: {
    userId: string;
    challenge: string;
    keyId: string;
    publicKey: string;
    environment: AppAttestEnvironment;
    appId: string;
  }): Promise<"registered" | "challenge_invalid" | "key_exists">;
  key(userId: string, keyId: string): Promise<{ publicKey: string; counter: number } | null>;
  recordCounter(userId: string, keyId: string, counter: number): Promise<boolean>;
}

const keySchema = z.object({ publicKey: z.string(), counter: z.number().int().nonnegative() }).nullable();

function failure(step: string, error: { code?: string } | null): never {
  throw Object.assign(new Error(`app_attest_${step}`), {
    code: typeof error?.code === "string" ? error.code : undefined,
  });
}

const raised = (error: { message?: string } | null, name: string) => error?.message === name;

export function supabaseAppAttestStore(admin: SupabaseClient = accountAdminClient()): AppAttestStore {
  return {
    async issueChallenge(userId, challenge) {
      const { error } = await admin.rpc("app_attest_issue_challenge", { p_user: userId, p_challenge: challenge });
      if (raised(error, "rate_limited")) return "rate_limited";
      if (error) failure("issue_challenge", error);
      return "issued";
    },
    async registerKey(input) {
      const { error } = await admin.rpc("app_attest_register_key", {
        p_user: input.userId,
        p_challenge: input.challenge,
        p_key_id: input.keyId,
        p_public_key: input.publicKey,
        p_environment: input.environment,
        p_app_id: input.appId,
      });
      if (raised(error, "challenge_invalid")) return "challenge_invalid";
      if (raised(error, "key_exists")) return "key_exists";
      if (error) failure("register_key", error);
      return "registered";
    },
    async key(userId, keyId) {
      const { data, error } = await admin.rpc("app_attest_key", { p_user: userId, p_key_id: keyId });
      if (error) failure("key", error);
      const parsed = keySchema.safeParse(data ?? null);
      if (!parsed.success) failure("key", null);
      return parsed.data;
    },
    async recordCounter(userId, keyId, counter) {
      const { data, error } = await admin.rpc("app_attest_record_counter", {
        p_user: userId,
        p_key_id: keyId,
        p_counter: counter,
      });
      if (error) failure("record_counter", error);
      return data === true;
    },
  };
}
