#!/usr/bin/env node
// A local stand-in for the OpenAI and Claude endpoints the generation engine calls, for the
// browser journey test (tests/journey). It answers every engine kind with valid,
// schema-correct output so each step of the journey completes, for free:
// - POST /v1/responses/input_tokens            token count
// - POST /v1/responses                         background create (queued); with stream:true, its
//                                              first event (response.created) as server-sent events
// - GET  /v1/responses/:id                     in_progress, then completed
// - GET  /v1/responses/:id?stream=true         a Strategy response's events after starting_after:
//                                              two thought summaries, then its final event
// - POST /v1/responses/:id/cancel              cancelled
// - POST /v1/images/generations | /edits       one 1024 x 1024 PNG
// - POST /v1/messages                          a Claude reply (Vercel AI Gateway's Anthropic API) as
//                                              server-sent events: a thought, a search for competitor
//                                              research, then the JSON. Kinds are "claude.<OpenAI kind>";
//                                              "failed" drops the connection after the first event
// - GET  /__health, GET /__stats               readiness and what was served
// - POST /__script {kind, outcomes}             the next requests of one kind fail on purpose, in order:
//   "failed" (a background response that ends failed), "http500" (a transient server error the
//   engine retries) or "http400" (a request the provider refuses). Kinds are those counted in
//   /__stats ("strategy.competitors", "naming", ...) and "image.logo" / "image.board".
// - POST /__reset                               forgets every scripted outcome
// The engine reaches it only through EMBEL_OPENAI_BASE_URL and EMBEL_AI_GATEWAY_BASE_URL, which
// production ignores (src/server/engine/provider-origin.ts). Listens on loopback only.
import { createServer } from "node:http";
import sharp from "sharp";

const PORT = Number(process.env.FAKE_OPENAI_PORT ?? "3176");
/** How long a background response stays in progress, so the app's polling is exercised. */
const WORK_MS = Number(process.env.FAKE_OPENAI_WORK_MS ?? "1500");
const responses = new Map();
const stats = { responses: {}, images: { logo: 0, board: 0 }, cancelled: 0, unknown: 0 };
let sequence = 0;
/** Scripted outcomes per kind, consumed one per request (POST /__script). */
const scripts = new Map();
const OUTCOMES = new Set(["failed", "http500", "http400"]);
const nextOutcome = (kind) => {
  const queue = scripts.get(kind);
  const outcome = queue?.shift() ?? null;
  if (queue && !queue.length) scripts.delete(kind);
  if (outcome) count(`${kind}!${outcome}`);
  return outcome;
};
const providerError = (res, outcome) =>
  outcome === "http500"
    ? json(res, 500, { error: { message: "fake provider: scripted server error", type: "server_error" } })
    : json(res, 400, { error: { message: "fake provider: scripted refusal", type: "invalid_request_error" } });
const count = (key) => {
  stats.responses[key] = (stats.responses[key] ?? 0) + 1;
};

// Names ------------------------------------------------------------------------------
const CONSONANTS = "bdfgklmnprstvz",
  VOWELS = "aeiou";
let nameCounter = 0;
/** A pronounceable lowercase word, unique for the life of the process. */
function word() {
  let n = nameCounter++ + 37,
    text = "";
  for (let i = 0; i < 3; i++) {
    text += CONSONANTS[n % CONSONANTS.length] + VOWELS[Math.floor(n / CONSONANTS.length) % VOWELS.length];
    n = Math.floor(n / (CONSONANTS.length * VOWELS.length)) + i + 3;
  }
  return text + CONSONANTS[nameCounter % CONSONANTS.length];
}
const capital = (text) => text[0].toUpperCase() + text.slice(1);
/** One candidate that passes the Naming construction check of its approach (src/domain/naming-brainstorm.ts). */
function candidate(approach) {
  const a = word(),
    b = word(),
    c = word();
  const base = { rationale: `Built from ${a} to suggest warm, everyday craft.`, primaryApproach: approach };
  switch (approach) {
    case "invented":
      return { ...base, value: capital(a), construction: [] };
    case "real_words":
      return { ...base, value: capital(a), construction: [a] };
    case "modified":
      return { ...base, value: capital(a) + "a", construction: [a] };
    case "blends":
      return { ...base, value: capital(a.slice(0, 3) + b.slice(2)), construction: [a, b] };
    case "compounds":
      return { ...base, value: capital(a) + b, construction: [a, b] };
    case "phrases":
      return { ...base, value: `${capital(a)} ${capital(b)}`, construction: [a, b] };
    case "initials":
      return { ...base, value: (a[0] + b[0] + c[0] + a[1]).toUpperCase(), construction: [a, b, c, a.slice(1)] };
    default:
      return { ...base, value: capital(a), construction: [`${a} (Latin)`] };
  }
}
function namingReply(request) {
  const paragraphs = String(request.input).split("\n\n");
  const plan = JSON.parse(paragraphs.at(-1)).approachPlan;
  return { candidates: plan.flatMap((slot) => Array.from({ length: slot.request }, () => candidate(slot.approach))) };
}

// Strategy ---------------------------------------------------------------------------
const COMPETITORS = [
  { name: "Northloaf Bakery", url: "https://northloaf.example.com/" },
  { name: "Crumb & Co", url: "https://crumb-and-co.example.com/" },
  { name: "Office Oven", url: "https://office-oven.example.com/" },
];
const option = (index, label, description, payload) => ({
  label,
  description,
  recommended: index === 0,
  recommendationReason: index === 0 ? "It fits the offering and audience most closely." : null,
  payload,
});
function strategyReply(request) {
  const content = JSON.parse(request.input[0].content);
  const turn = content.currentTurn;
  if (!turn) throw new Error("Only guided Strategy requests are supported");
  const common = { targetStage: null, selection: null };
  if (turn.purpose === "message")
    return {
      ...common,
      kind: "answer",
      message: "Thanks, that helps. Choose an option when you are ready.",
      question: null,
      options: [],
    };
  const choices = (message, question, options) => ({ ...common, kind: "choices", message, question, options });
  switch (turn.stage) {
    case "competitors":
      return choices(
        "Here are competitors research found.",
        "Which competitors should we keep in mind?",
        COMPETITORS.map((item, index) =>
          option(index, item.name, `${item.name} sells fresh bread to offices.`, {
            name: item.name,
            relevance: `${item.name} delivers baked goods to workplaces.`,
            url: item.url,
            sourceUrls: [item.url],
          }),
        ),
      );
    case "audience":
      return choices(
        "These audiences look promising.",
        "Who should the brand speak to first?",
        ["Office managers", "Startup founders", "Coworking hosts"].map((label, index) =>
          option(index, label, `${label} who order food for teams.`, {
            label,
            needs: ["Reliable weekly delivery", "Fresh food people enjoy"],
            reason: `${label} choose what the team eats.`,
          }),
        ),
      );
    case "positioning":
      return choices(
        "Three ways to stand apart.",
        "Which positioning fits best?",
        ["Fresh every Monday", "The neighborhood baker at work", "Bread without the errand"].map((angle, index) =>
          option(index, angle, `Lead with: ${angle}.`, {
            angle,
            statement: `For busy offices, we are ${angle.toLowerCase()}.`,
            why: "It answers the audience's main need.",
            leads: ["Freshness", "Reliability"],
          }),
        ),
      );
    case "personality":
      return choices(
        "Three personality directions.",
        "Which personality feels right?",
        ["Warm and dependable", "Lively and bold", "Refined and calm"].map((label, index) =>
          option(index, label, `${label}, in plain words.`, {
            profile: {
              sincerity: 80 - index * 20,
              excitement: 40 + index * 20,
              competence: 70,
              sophistication: 30 + index * 25,
              ruggedness: 20,
            },
            traits: label.split(" and "),
            toneExample: "Fresh bread is on its way.",
            expression: "Short, friendly sentences.",
          }),
        ),
      );
    case "slogan":
      return choices(
        "A few slogan ideas.",
        "Which slogan do you like?",
        ["Fresh bread, every week", "Your office, well fed", "Baked for your Monday"].map((slogan, index) =>
          option(index, slogan, "Emphasizes freshness.", { slogan }),
        ),
      );
    default:
      throw new Error(`Unknown Strategy stage ${turn.stage}`);
  }
}

// Creative directions ---------------------------------------------------------------------
const PALETTES = [
  ["#1F4E5F", "#E07A5F"],
  ["#3D405B", "#81B29A"],
  ["#5C3D2E", "#F2CC8F"],
];
const GRAPHICS = ["rounded_shapes", "fine_lines", "bold_blocks"],
  LAYOUTS = ["editorial", "centered", "split"];
function identityReply(request) {
  const text = String(request.input[0].content);
  const data = JSON.parse(text.slice(text.indexOf("{")));
  const n = data.ordinal,
    fonts = data.supportedTypography;
  const font = fonts[(n - 1) % fonts.length];
  const weight = Math.min(font.maxWeight, Math.max(font.minWeight, 400));
  const [primary, accent] = PALETTES[(n - 1) % PALETTES.length];
  const note = {
    direction: `Direction ${n}: the chosen logo with a calm supporting system`,
    usageNotes: "Keep clear space around the logo.",
  };
  return {
    components: {
      logo: note,
      colors: {
        swatches: [
          { key: "primary", name: "Primary", hex: primary },
          { key: "accent", name: "Accent", hex: accent },
          { key: "background", name: "Background", hex: "#FFFFFF" },
          { key: "text", name: "Text", hex: "#111111" },
        ],
        usageNotes: `Palette ${n}`,
      },
      typography: {
        styles: [{ key: "body", role: "Body", family: font.family, weight, style: "normal" }],
        usageNotes: "Specification only.",
      },
      graphics: { ...note, direction: `Graphics ${n}` },
      imagery: { ...note, direction: `Imagery ${n}` },
      composition: { ...note, direction: `Composition ${n}` },
    },
    boardPrompt: `Board ${n} with the chosen logo, palette and example uses.`,
    applicationDesign: {
      version: 1,
      graphic: GRAPHICS[(n - 1) % 3],
      layout: LAYOUTS[(n - 1) % 3],
      paletteRoles: { primary: "primary", accent: "accent", background: "background", text: "text" },
      headingStyleKey: "body",
      bodyStyleKey: "body",
    },
  };
}

/** One reading per file the request lists ("File N: …"): text files as notes, images as visual references. */
function briefFilesReply(request) {
  const parts = request.input?.[0]?.content ?? [];
  const files = [];
  for (const part of parts) {
    const match = part.type === "input_text" ? /^File (\d): .*\((plain text|image)/u.exec(part.text) : null;
    if (!match) continue;
    files.push(
      match[2] === "image"
        ? { file: Number(match[1]), kind: "visual_reference", summary: "A warm orange colour field with no lettering." }
        : { file: Number(match[1]), kind: "notes", summary: "Baking starts at 4am; the tone is warm with dry humour." },
    );
  }
  return { files };
}
/** Later requests that were given the reading (it arrives as a last message listing attachedFiles). */
const sawAttachedFiles = (request) => JSON.stringify(request.input ?? "").includes("attachedFiles");

// Responses ---------------------------------------------------------------------------
function classify(request) {
  const format = request.text?.format;
  if (format?.type === "json_schema" && format.name === "naming_generation_v2") return "naming";
  if (format?.type === "json_schema" && format.name === "brief_files") return "brief.files";
  if (format?.type === "json_schema" && String(format.name).startsWith("strategy_"))
    return format.name.replace("_", ".");
  if (format?.type === "json_object" && String(request.input?.[0]?.content ?? "").includes("supportedTypography"))
    return "identity.spec";
  return "other";
}
function completedBody(entry) {
  const { request, kind } = entry;
  const value =
    kind === "naming"
      ? namingReply(request)
      : kind === "identity.spec"
        ? identityReply(request)
        : kind.startsWith("strategy.")
          ? strategyReply(request)
          : kind === "brief.files"
            ? briefFilesReply(request)
            : { note: "Clean geometric line work." };
  const output = [];
  if (kind === "strategy.competitors") {
    output.push({
      type: "web_search_call",
      id: `ws_${entry.id}`,
      status: "completed",
      action: {
        type: "search",
        query: "office bread delivery",
        sources: COMPETITORS.map((item) => ({ type: "url", url: item.url, title: item.name })),
      },
    });
  }
  if (kind.startsWith("strategy.")) output.unshift(...THOUGHTS.map((text, index) => reasoningItem(entry, index, text)));
  output.push({
    type: "message",
    id: `msg_${entry.id}`,
    role: "assistant",
    status: "completed",
    content: [{ type: "output_text", text: JSON.stringify(value), annotations: [] }],
  });
  return {
    ...envelope(entry, "completed"),
    output,
    usage: {
      input_tokens: 1200,
      output_tokens: 400,
      total_tokens: 1600,
      input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
      output_tokens_details: { reasoning_tokens: 0 },
    },
  };
}
/** Embel's thoughts on a Strategy reply: reasoning summaries, as OpenAI writes them with `reasoning.summary`. */
const THOUGHTS = [
  "**Reading the brief**\n\nFake provider thought one.",
  "**Comparing options**\n\nFake provider thought two.",
];
const reasoningItem = (entry, index, text) => ({
  type: "reasoning",
  id: `rs_${entry.id}_${index}`,
  summary: [{ type: "summary_text", text }],
});
/** A response's events as OpenAI streams them: created, the thoughts (one delta each), then the end. */
function streamEvents(entry) {
  const events = [{ type: "response.created", response: envelope(entry, "queued") }];
  if (entry.kind.startsWith("strategy."))
    THOUGHTS.forEach((text, index) =>
      events.push({
        type: "response.reasoning_summary_text.delta",
        item_id: `rs_${entry.id}_${index}`,
        output_index: index,
        summary_index: 0,
        delta: text,
      }),
    );
  return events.map((event, index) => ({ ...event, sequence_number: index }));
}
function sse(res, events) {
  res.writeHead(200, { "content-type": "text/event-stream", "x-request-id": `req_fake_${++sequence}` });
  for (const event of events) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
}
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function envelope(entry, status) {
  return {
    id: entry.id,
    object: "response",
    created_at: Math.floor(entry.createdAt / 1000),
    status,
    background: true,
    model: entry.request.model,
    service_tier: "default",
    error: null,
    incomplete_details: null,
    output: [],
    usage: null,
  };
}
function current(entry) {
  if (entry.final) return entry.final;
  if (Date.now() - entry.createdAt < WORK_MS) return envelope(entry, "in_progress");
  if (entry.scriptedFailure) {
    entry.final = {
      ...envelope(entry, "failed"),
      error: { code: "server_error", message: "fake provider: scripted failure" },
    };
    return entry.final;
  }
  try {
    entry.final = completedBody(entry);
  } catch (error) {
    console.error(`fake-openai: ${entry.kind} failed: ${error.message}`);
    entry.final = {
      ...envelope(entry, "failed"),
      error: { code: "server_error", message: "fake provider could not answer" },
    };
  }
  return entry.final;
}

// Claude ------------------------------------------------------------------------------
/** The same request in the shape the replies above read, and its kind. */
function claudeWork(request) {
  const input = request.messages.map(({ role, content }) => ({ role, content }));
  if (request.output_config?.format?.schema?.properties?.candidates)
    return { kind: "claude.naming", value: () => namingReply({ input: input[0].content }) };
  const { purpose, stage } = JSON.parse(input[0].content).currentTurn;
  return {
    kind: `claude.strategy.${purpose === "message" ? "message" : stage}`,
    value: () => strategyReply({ input }),
  };
}
/** The content blocks of a reply, each with the deltas that write it. */
function claudeBlocks(request, value) {
  const blocks = [];
  if (request.thinking?.display === "summarized")
    blocks.push([
      { type: "thinking", thinking: "", signature: "" },
      { type: "thinking_delta", thinking: "**Weighing the brief**\n\nFake Claude thought." },
      { type: "signature_delta", signature: "ZmFrZQ==" },
    ]);
  if (request.tools?.some((tool) => tool.name === "web_search"))
    blocks.push(
      [
        { type: "server_tool_use", id: "srvtoolu_fake", name: "web_search", input: {} },
        { type: "input_json_delta", partial_json: '{"query":"office bread delivery"}' },
      ],
      [
        {
          type: "web_search_tool_result",
          tool_use_id: "srvtoolu_fake",
          content: COMPETITORS.map((item) => ({
            type: "web_search_result",
            url: item.url,
            title: item.name,
            encrypted_content: "ZmFrZQ==",
            page_age: null,
          })),
        },
      ],
    );
  blocks.push([
    { type: "text", text: "" },
    { type: "text_delta", text: JSON.stringify(value) },
  ]);
  return blocks;
}
async function claudeMessage(res, request) {
  const { kind, value } = claudeWork(request);
  const outcome = nextOutcome(kind);
  if (outcome === "http500" || outcome === "http400") return providerError(res, outcome);
  count(kind);
  const searches = request.tools ? 1 : 0;
  const send = (event) => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  res.writeHead(200, { "content-type": "text/event-stream", "request-id": `req_fake_${++sequence}` });
  send({
    type: "message_start",
    message: {
      id: `msg_fake${Date.now().toString(36)}${(++sequence).toString(36)}`,
      type: "message",
      role: "assistant",
      model: request.model,
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: {
        input_tokens: 1200,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
        output_tokens: 1,
      },
    },
  });
  if (outcome === "failed") return res.destroy();
  for (const [index, [content_block, ...deltas]] of claudeBlocks(request, value()).entries()) {
    if (content_block.type === "text") await pause(WORK_MS);
    if (res.destroyed) return void stats.cancelled++;
    send({ type: "content_block_start", index, content_block });
    for (const delta of deltas) send({ type: "content_block_delta", index, delta });
    send({ type: "content_block_stop", index });
  }
  send({
    type: "message_delta",
    delta: { stop_reason: "end_turn", stop_sequence: null },
    usage: { output_tokens: 400, server_tool_use: { web_search_requests: searches, web_fetch_requests: 0 } },
  });
  send({ type: "message_stop" });
  res.end();
}

// Images ------------------------------------------------------------------------------
/** A black mark on a transparent square: it passes the Logo raster checks (1024 x 1024, no color). */
async function logoPng(n) {
  const r = 160 + (n % 6) * 30,
    x = 512 + ((n % 3) - 1) * 60;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><circle cx="${x}" cy="440" r="${r}" fill="#000"/>` +
    `<rect x="${300 + (n % 4) * 20}" y="760" width="${424 - (n % 4) * 40}" height="${60 + (n % 5) * 10}" fill="#000"/></svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}
/** An opaque full-color board. */
async function boardPng(n) {
  const [primary, accent] = PALETTES[n % PALETTES.length];
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><rect width="1024" height="1024" fill="#FFFFFF"/>` +
    `<rect x="64" y="64" width="560" height="560" fill="${primary}"/><circle cx="800" cy="300" r="150" fill="${accent}"/>` +
    `<rect x="64" y="700" width="896" height="80" fill="#111111"/><rect x="64" y="820" width="600" height="40" fill="${accent}"/></svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}
async function imageFields(request, body) {
  if (String(request.headers["content-type"] ?? "").startsWith("application/json"))
    return JSON.parse(body.toString("utf8"));
  const form = await new Response(body, { headers: { "content-type": request.headers["content-type"] } }).formData();
  return Object.fromEntries([...form.entries()].filter(([, value]) => typeof value === "string"));
}

// Server ------------------------------------------------------------------------------
const json = (res, status, value) => {
  res.writeHead(status, { "content-type": "application/json", "x-request-id": `req_fake_${++sequence}` });
  res.end(JSON.stringify(value));
};
async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://127.0.0.1"),
      path = url.pathname,
      body = await readBody(req);
    if (req.method === "GET" && path === "/__health") return json(res, 200, { ok: true });
    if (req.method === "GET" && path === "/__stats") return json(res, 200, stats);
    if (req.method === "POST" && path === "/__reset") {
      scripts.clear();
      return json(res, 200, { ok: true });
    }
    if (req.method === "POST" && path === "/__script") {
      const { kind, outcomes } = JSON.parse(body.toString("utf8"));
      if (typeof kind !== "string" || !Array.isArray(outcomes) || !outcomes.every((item) => OUTCOMES.has(item)))
        return json(res, 400, { error: { message: "fake-openai: kind and outcomes expected" } });
      scripts.set(kind, [...(scripts.get(kind) ?? []), ...outcomes]);
      return json(res, 200, { ok: true });
    }
    if (req.method === "POST" && path === "/v1/messages")
      return await claudeMessage(res, JSON.parse(body.toString("utf8")));
    if (req.method === "POST" && path === "/v1/responses/input_tokens")
      return json(res, 200, { object: "response.input_tokens", input_tokens: 1200 });
    if (req.method === "POST" && path === "/v1/responses") {
      const request = JSON.parse(body.toString("utf8"));
      const kind = classify(request),
        outcome = nextOutcome(kind);
      if (outcome === "http500" || outcome === "http400") return providerError(res, outcome);
      const entry = {
        id: `resp_fake${Date.now().toString(36)}${(++sequence).toString(36)}`,
        request,
        kind,
        createdAt: Date.now(),
        final: null,
        scriptedFailure: outcome === "failed",
      };
      responses.set(entry.id, entry);
      count(entry.kind);
      if (entry.kind !== "brief.files" && sawAttachedFiles(request)) count(`${entry.kind}+attachedFiles`);
      if (request.stream === true) {
        sse(res, streamEvents(entry).slice(0, 1));
        return res.end();
      }
      return json(res, 200, envelope(entry, "queued"));
    }
    const match = /^\/v1\/responses\/(resp_[A-Za-z0-9_-]+)(\/cancel)?$/u.exec(path);
    if (match) {
      const entry = responses.get(match[1]);
      if (!entry) return json(res, 404, { error: { message: "No such response", type: "invalid_request_error" } });
      if (match[2] && req.method === "POST") {
        if (!entry.final) {
          entry.final = envelope(entry, "cancelled");
          stats.cancelled++;
        }
        return json(res, 200, entry.final);
      }
      if (req.method === "GET" && url.searchParams.get("stream") === "true") {
        if (entry.request.stream !== true)
          return json(res, 400, { error: { message: "Response was not created with stream=true" } });
        const after = Number(url.searchParams.get("starting_after") ?? "-1");
        const events = streamEvents(entry);
        sse(
          res,
          events.filter((event) => event.sequence_number > after),
        );
        // Stays open while the response works, as OpenAI's stream does, then ends with it.
        while (current(entry).status === "in_progress" && !res.destroyed) await pause(100);
        const final = current(entry);
        const type =
          final.status === "completed"
            ? "response.completed"
            : final.status === "cancelled"
              ? "response.cancelled"
              : "response.failed";
        if (!res.destroyed)
          res.write(
            `event: ${type}\ndata: ${JSON.stringify({ type, sequence_number: events.length, response: final })}\n\n`,
          );
        return res.end();
      }
      if (req.method === "GET") return json(res, 200, current(entry));
    }
    if (req.method === "POST" && (path === "/v1/images/generations" || path === "/v1/images/edits")) {
      const fields = await imageFields(req, body);
      const board = fields.background === "opaque";
      const outcome = nextOutcome(board ? "image.board" : "image.logo");
      if (outcome) return providerError(res, outcome === "failed" ? "http400" : outcome);
      const n = board ? stats.images.board++ : stats.images.logo++;
      const png = await (board ? boardPng(n) : logoPng(n));
      return json(res, 200, {
        created: Math.floor(Date.now() / 1000),
        background: fields.background,
        output_format: "png",
        quality: fields.quality,
        size: "1024x1024",
        data: [{ b64_json: png.toString("base64") }],
        usage: {
          input_tokens: 50,
          output_tokens: 1000,
          total_tokens: 1050,
          input_tokens_details: { text_tokens: 50, image_tokens: 0 },
        },
      });
    }
    stats.unknown++;
    json(res, 404, {
      error: { message: `fake-openai: unsupported ${req.method} ${path}`, type: "invalid_request_error" },
    });
  } catch (error) {
    console.error("fake-openai:", error);
    json(res, 500, { error: { message: "fake provider error", type: "server_error" } });
  }
});
server.listen(PORT, "127.0.0.1", () => console.log(`fake-openai listening on http://127.0.0.1:${PORT}`));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.close(() => process.exit(0)));
