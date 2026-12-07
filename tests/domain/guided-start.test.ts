import { afterEach, describe, expect, it, vi } from "vitest";
import { promptProjectInput } from "@/domain/guided-start";
import { guidedOpenTurn, parseGuidedInterview } from "@/domain/guided-interview";
import { initialGuidedContext } from "@/components/workspace/guided-interview-client";
import { createAccountInput } from "@/components/workspace/project-draft-adapter";
import { projectStartDraft } from "@/components/workspace/project-start-draft";

const NOW = "2026-12-07T08:00:00.000Z";

/** Identifiers are random; number them in order of appearance so two saves can be compared. */
function normalized(value: unknown) {
  const ids = new Map<string, string>();
  return JSON.parse(
    JSON.stringify(value).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, (id) => {
      if (!ids.has(id)) ids.set(id, `id-${ids.size}`);
      return ids.get(id)!;
    }),
  );
}

describe("starting a brand from one prompt (iPhone app)", () => {
  afterEach(() => vi.useRealTimers());

  it("saves exactly what the website's Home saves when competitor research can start", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW));
    const prompt = "  A neighborhood coffee shop that roasts its own beans  ";
    const website = createAccountInput(
      projectStartDraft({ scope: "complete_brand", description: prompt.trim(), example: false, ownerId: "owner" }),
    );
    website.context = initialGuidedContext(website.context, 1, NOW);
    expect(normalized(promptProjectInput(prompt, NOW))).toEqual(normalized(website));
  });

  it("leaves competitor research as the open turn at revision 1", () => {
    const input = promptProjectInput("A skincare studio", NOW);
    const turn = guidedOpenTurn(parseGuidedInterview(input.context));
    expect(turn).toMatchObject({ stage: "competitors", purpose: "research", inputRevision: 1 });
    expect(input.context.description).toBe("A skincare studio");
    expect(input.context.intake.conversation?.find((event) => event.kind === "user_message")).toMatchObject({
      text: "A skincare studio",
    });
  });
});
