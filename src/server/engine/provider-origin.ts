import "server-only";

/** The official OpenAI API origin. Production always uses exactly this. */
export const OPENAI_ORIGIN = "https://api.openai.com";
/** Vercel AI Gateway, which the Claude models are reached through. Production always uses exactly this. */
export const AI_GATEWAY_ORIGIN = "https://ai-gateway.vercel.sh";
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

type Env = Readonly<Record<string, string | undefined>>;

/**
 * The origins the generation engine sends its paid requests to.
 *
 * `EMBEL_OPENAI_BASE_URL` and `EMBEL_AI_GATEWAY_BASE_URL` point the engine at a local
 * stand-in provider for the browser journey test (tests/journey). They are read on the
 * server only and:
 * - are ignored in production (`VERCEL_ENV=production`): production can never be redirected;
 * - elsewhere must each be a plain loopback origin (`http://127.0.0.1:PORT`, no path, query or
 *   login), so a key can only ever travel to this machine. Anything else is refused.
 */
function providerOrigin(env: Env, override: string | undefined, official: string): string {
  if (env.VERCEL_ENV === "production" || override === undefined || override === "") return official;
  let url: URL;
  try {
    url = new URL(override);
  } catch {
    throw new Error("provider_unconfigured");
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    !LOOPBACK.has(url.hostname) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    override.replace(/\/$/u, "") !== url.origin
  )
    throw new Error("provider_unconfigured");
  return url.origin;
}

export const engineOpenAIOrigin = (env: Env = process.env): string =>
  providerOrigin(env, env.EMBEL_OPENAI_BASE_URL, OPENAI_ORIGIN);
export const engineAiGatewayOrigin = (env: Env = process.env): string =>
  providerOrigin(env, env.EMBEL_AI_GATEWAY_BASE_URL, AI_GATEWAY_ORIGIN);
