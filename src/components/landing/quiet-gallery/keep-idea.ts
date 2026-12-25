import { createLocalDraft, updateLocalDraft } from "@/components/workspace/local-drafts";
import { readPromptRecoveryState, rememberPromptForSignIn } from "@/components/workspace/prompt-recovery";
import { initialConversation } from "@/domain/conversation";

/**
 * Keeps the idea typed on the landing page the way Home keeps an unsent prompt (prompt-recovery.ts), so it is waiting
 * in Home's reply box after signing up. Begin again in the same tab and the same draft is changed, not a second one
 * made. False when this browser can't keep it: storage is blocked, or 50 unsaved projects are already here.
 */
export function keepIdea(idea: string): boolean {
  const description = idea.trim();
  try {
    const kept = readPromptRecoveryState();
    if (kept && !kept.locked && !kept.draft.ownerId) {
      if (kept.draft.description !== description)
        updateLocalDraft(kept.draft.id, {
          description,
          example: false,
          conversation: initialConversation(description, kept.draft.createdAt),
        });
      return true;
    }
    const id = createLocalDraft({
      title: "",
      scope: "complete_brand",
      description,
      suppliedName: "",
      namingNotes: "",
      identityNotes: "",
      example: false,
    });
    if (!id) return false;
    rememberPromptForSignIn(id);
    return true;
  } catch {
    return false;
  }
}
