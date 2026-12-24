import { createLocalDraft } from "@/components/workspace/local-drafts";
import { rememberPromptForSignIn } from "@/components/workspace/prompt-recovery";

/** Leaves the idea where Embel's Home looks for it: in this browser's storage, never in the address. Home puts it back
 * in its box for people who are signed in and for people who still have to sign up. */
export function keepIdea(idea: string) {
  const description = idea.trim();
  if (!description) return;
  try {
    const draft = createLocalDraft({
      title: "",
      scope: "complete_brand",
      description,
      suppliedName: "",
      namingNotes: "",
      identityNotes: "",
      example: false,
    });
    if (draft) rememberPromptForSignIn(draft);
  } catch {
    // Without browser storage Home still opens, with an empty box.
  }
}

/** Opens Embel's Home with the idea already in its box. */
export function startBrand(idea: string) {
  keepIdea(idea);
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full page load, see app-link.tsx
  window.location.assign("/");
}
