# Choosing the AI model

People can choose which AI model answers their brand conversation and comes up with names: Embel's
default (OpenAI's GPT models) or one of Anthropic's Claude models (December 23, 2026).

| Model | Shown as | Credits | Price per million tokens (in / out) |
|---|---|---|---|
| `default` | Embel default | as listed per step | OpenAI's, `src/server/ai/config.ts` |
| `claude-haiku-5-5` | Claude Haiku 5.5, "Quickest replies" | 1× | $0.10 / $0.50, five times that above 100,000 input tokens |
| `claude-sonnet-5-6` | Claude Sonnet 5.6, "Balanced for most brands" | 1× | $2 / $10 |
| `claude-opus-5-6` | Claude Opus 5.6, "Most thoughtful" | 2× | $4 / $20 |

Prices are for this document and the usage records only. The app shows credits, never dollars.

## What the choice covers

- **Covered:** every Strategy and Voice step of the conversation (kinds `strategy.*`, including competitor
  research with web search) and name ideas (`naming.generate`).
- **Not covered:** logos and creative direction boards (Anthropic has no image model), the
  written specification behind a direction, logo style notes and the reading of attached files. They stay
  on OpenAI whatever is chosen.

The menu sits beside the plus button in the reply box and in Home's prompt box
(`src/components/workspace/ai-model-picker.tsx`). It is hidden while Embel's default is the only model,
and on the Logo and Creative direction steps. The choice is remembered in the browser or on the device
and holds for every brand. A request reads it when it is sent, so work that already started keeps its model.

## How it works

1. `GET /api/models` lists what can be chosen now, with the names, descriptions and credit multipliers the
   menu shows. The iPhone, iPad, Mac and Android apps read the same list, so their words come from here.
2. A request that starts a run names the model: `input.model` on `POST /api/projects/{id}/generations`,
   `model` on the Naming routes. Without it, the run is Embel's default.
3. `start_generation` admits the run only while that model is switched on, and charges the step's credits
   times the model's multiplier. A model that is off answers 409 `model_unavailable`; nothing is charged,
   and the app goes back to the default and says so.
4. The workflow sends the same request Embel sends to OpenAI, turned into Anthropic's Messages format
   (`src/server/engine/claude-format.ts`), and turns the reply back. Every check on sources, names, JSON
   and cost is the same for both. The run's saved policy names the model, so a run can't be priced as one
   model and answered by another.

Claude has no background mode, so a reply is read in one streaming call inside one workflow step
(`src/server/engine/claude.ts`), at most 4.5 minutes. `sent.<attempt>.<send>` is saved before each call. If the
step runs again after a crash, that marker is there and the request counts as lost: the run fails and the
credits come back, and nothing is paid for twice. Stop and the engine's pause are checked every 4 seconds and
end the call. A busy or unreachable provider gets the same request up to three times.

**No silent switch.** When Claude refuses or can't answer, the run fails with its credits returned. Embel does not
answer with another model instead, because the person chose this one.

## Access

Embel calls [Anthropic's API](https://platform.claude.com/docs/en/api/overview) directly, with Anthropic's own SDK
and Embel's own API key (the owner's choice, December 23, 2026, instead of Vercel AI Gateway). Usage is billed to that
key's Claude Console account, which needs prepaid API credit; a Claude subscription does not include it.

1. Create the key in the [Claude Console](https://platform.claude.com/keys/api-keys), scoped to one workspace. A key
   scoped to the whole organization is refused, because its requests must also name a workspace.
2. Add it in Vercel as `ANTHROPIC_API_KEY`: Production, type Secret. It applies from the next deployment on.

Web search must stay allowed in the Console (it is by default), because competitor research uses it.

When Anthropic refuses a request, Vercel's logs show `claude_request_refused` with the HTTP status and Anthropic's
error type and code, never its message. 401 is a wrong or expired key. 402 is a billing problem. 429 with
`enforced_spend_limit_reached` is the account's monthly limit. 400 is a request Anthropic did not accept, which includes
a spend limit set in the Console, web search switched off, and an organization-wide key.

Claude Opus 5.6 requires Anthropic's standard 30-day data retention. It can't be used under a
zero data retention setting.

## Switching a model on or off

All Claude models are installed switched off. In the Supabase SQL editor:

```sql
update fluid_private.generation_models set enabled = true where id = 'claude-sonnet-5-6';
select id, credit_multiplier, enabled from fluid_private.generation_models order by id;
```

Release order: apply the migration `20261223180000_ai_model_choice.sql`, add `ANTHROPIC_API_KEY`, deploy the app,
then switch one model on and try a real brand with it before switching on the others.

## Adding a model

1. `src/domain/ai-models.ts`: its id, name and description.
2. `src/server/ai/claude-models.ts`: its prices. The id is Anthropic's own model id.
3. A migration that inserts its row in `fluid_private.generation_models`, switched off.

A model from another company also needs its own way to send a request and read a reply, as
`claude-format.ts` and `claude.ts` do for Anthropic.

## Tests

`tests/server/engine-claude.test.ts` (format, prices, sending once), the Claude parts of
`engine-strategy-run.test.ts` and `engine-naming-run.test.ts`, `tests/database/ai-model-choice.test.ts` (switch
and credits), `tests/client/ai-model-choice.test.tsx` (the menu) and `tests/journey/ai-model-choice.spec.ts` (a real
browser with a stand-in for Claude). None of them calls Anthropic.
