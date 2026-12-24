/**
 * Keeps a sentence the visitor made their own for after they sign up, the way Home keeps an unsent prompt: a draft in
 * this browser, marked to continue. Nothing is sent. Loaded on the click, so the page itself stays light. If the
 * browser can't store it, signing up still works; the idea has to be typed again.
 */
export async function carryIdea(description: string): Promise<boolean> {
  try {
    const [{ createLocalDraft }, { rememberPromptForSignIn }] = await Promise.all([
      import("@/components/workspace/local-drafts"),
      import("@/components/workspace/prompt-recovery"),
    ]);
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
