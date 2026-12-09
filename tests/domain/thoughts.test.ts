import { describe, expect, it } from "vitest";
import {
  addThoughtEvent,
  latestRunThoughts,
  liveThoughts,
  thoughtDurationLabel,
  thoughtPart,
  thoughtsFromResponse,
  thoughtSeconds,
  type LiveThoughtText,
} from "../../src/domain/thoughts";

describe("Embel's thoughts", () => {
  it("reads a summary's bold heading, also while it is still being written", () => {
    expect(thoughtPart("**Comparing brands**\n\nLooking at **three** rivals.")).toEqual({
      title: "Comparing brands",
      text: "Looking at three rivals.",
    });
    expect(thoughtPart("**Comparing bra")).toEqual({ title: "Comparing bra", text: "" });
    expect(thoughtPart("Just text")).toEqual({ title: null, text: "Just text" });
    expect(thoughtPart("  \n ")).toBeNull();
  });
  it("collects the reasoning summaries of a reply and ignores everything else", () => {
    expect(
      thoughtsFromResponse({
        output: [
          { type: "reasoning", summary: [{ type: "summary_text", text: "**Plan**\nFirst step." }] },
          { type: "message", content: [{ type: "output_text", text: "Not a thought" }] },
        ],
      }),
    ).toEqual({ version: 1, parts: [{ title: "Plan", text: "First step." }] });
    expect(thoughtsFromResponse({ output: [] })).toBeNull();
    expect(thoughtsFromResponse("nope")).toBeNull();
  });
  it("shows the last attempt that saved thoughts", () => {
    const one = { version: 1, parts: [{ title: null, text: "first" }] };
    const two = { version: 1, parts: [{ title: null, text: "second" }] };
    expect(
      latestRunThoughts([
        { key: "thoughts.2", output: two },
        { key: "thoughts.1", output: one },
        { key: "result", output: {} },
        { key: "thoughts.3", output: { version: 2 } },
      ]),
    ).toEqual(two);
    expect(latestRunThoughts([])).toBeNull();
  });
  it("labels how long Embel thought", () => {
    expect(thoughtSeconds("2026-12-09T10:00:00Z", "2026-12-09T10:00:12.4Z")).toBe(12);
    expect(thoughtSeconds("2026-12-09T10:00:00Z", null)).toBeNull();
    expect(thoughtDurationLabel(1)).toBe("Thought for 1 second");
    expect(thoughtDurationLabel(12)).toBe("Thought for 12 seconds");
    expect(thoughtDurationLabel(125)).toBe("Thought for 2 minutes");
    expect(thoughtDurationLabel(null)).toBe("Thought");
  });
  it("builds thoughts from live events, one per summary, in the order they started", () => {
    const texts: LiveThoughtText[] = [];
    const delta = (item: string, index: number, value: string) =>
      addThoughtEvent(texts, {
        type: "response.reasoning_summary_text.delta",
        data: { item_id: item, summary_index: index, delta: value },
      });
    expect(delta("rs_1", 0, "**Read")).toBe(true);
    expect(liveThoughts(texts)).toEqual({ version: 1, parts: [{ title: "Read", text: "" }] });
    delta("rs_1", 0, "ing**\nThe brief.");
    delta("rs_1", 1, "Second");
    expect(
      addThoughtEvent(texts, {
        type: "response.reasoning_summary_text.done",
        data: { item_id: "rs_1", summary_index: 1, text: "Second thought." },
      }),
    ).toBe(true);
    expect(addThoughtEvent(texts, { type: "response.output_text.delta", data: { delta: "x" } })).toBe(false);
    expect(liveThoughts(texts)).toEqual({
      version: 1,
      parts: [
        { title: "Reading", text: "The brief." },
        { title: null, text: "Second thought." },
      ],
    });
    expect(liveThoughts([])).toBeNull();
  });
});
