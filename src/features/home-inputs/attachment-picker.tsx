"use client";
import { useRef, useState } from "react";
import { IconButton } from "@/components/ui/button";
import type { VerifiedAccount } from "@/components/workspace/account-session";
import type { AttachmentPolicy, DraftAttachment } from "@/domain/attachments";
import { validateAttachmentSelection, type HomeAttachmentAvailability } from "./attachment-draft";
import { LibraryAttachDialog } from "./library-attach-dialog";
type AttachmentPickerProps = {
  files: readonly DraftAttachment[];
  policy: AttachmentPolicy | null;
  availability: HomeAttachmentAvailability;
  busy: boolean;
  onAdd(files: readonly File[]): Promise<void>;
  /** Shown with the reason when files need an account. */
  onSignIn?: () => void;
  /** The signed-in account whose Library can be chosen from; without it there is no Library button. */
  account?: VerifiedAccount | null;
  /** The small button, for a compact box such as the side chat's reply box. */
  size?: "md" | "sm";
};
const kinds = {
  "text/plain": "plain text",
  "application/pdf": "PDF",
  "image/png": "PNG",
  "image/jpeg": "JPEG",
} as const;
const megabytes = (bytes: number) => `${Math.floor(bytes / 1_048_576)} MB`;
/** The attach buttons of the prompt box: one press on the plus opens the device's file chooser, one press on
 * the Library button opens the person's Library to choose pictures made in their brands (signed in only).
 * Chosen files show as chips in the box (`HomeAttachmentChips`). */
export function AttachmentPicker({
  files,
  policy,
  availability,
  busy,
  onAdd,
  onSignIn,
  account = null,
  size,
}: AttachmentPickerProps) {
  const input = useRef<HTMLInputElement>(null),
    [errors, setErrors] = useState<string[]>([]),
    [reading, setReading] = useState(false),
    [explain, setExplain] = useState(false),
    [library, setLibrary] = useState(false);
  const available = availability.status === "available" && policy !== null;
  const room = policy ? policy.maxFiles - files.length : 0;
  /** Checks the files against the limits, says what was left out, and adds the rest. */
  async function accept(filesToAdd: File[], failure: string) {
    if (!available || !policy || busy || reading) return;
    const result = validateAttachmentSelection(filesToAdd, files, policy);
    setErrors(
      result.errors.map(
        (error) =>
          `${error.name}: ${
            error.code === "count"
              ? `you can add up to ${policy.maxFiles} files`
              : error.code === "mime"
                ? `this kind of file isn’t supported (use ${policy.allowedMimeTypes.map((type) => kinds[type]).join(", ")})`
                : error.code === "total_bytes"
                  ? `together the files are over ${megabytes(policy.maxTotalBytes)}`
                  : `the file is empty or over ${megabytes(policy.maxFileBytes)}`
          }.`,
      ),
    );
    if (!result.accepted.length) return;
    setReading(true);
    try {
      await onAdd(result.accepted);
    } catch {
      setErrors((previous) => [...previous, failure]);
    } finally {
      setReading(false);
    }
  }
  return (
    <>
      <input
        ref={input}
        hidden
        type="file"
        multiple
        accept={policy?.allowedMimeTypes.join(",")}
        disabled={!available || busy || reading}
        onChange={async (event) => {
          const filesToAdd = [...(event.target.files ?? [])];
          event.target.value = "";
          await accept(filesToAdd, "Some files could not be read. Your prompt and other files are kept.");
        }}
      />
      <IconButton
        className="home-attach-button"
        size={size}
        icon="plus"
        label="Add files or images"
        tooltip={false}
        title="Add files or images"
        disabled={available && (busy || reading)}
        onClick={() => {
          if (available) input.current?.click();
          else setExplain(true);
        }}
      />
      {account && available && policy && (
        <IconButton
          className="home-attach-button home-library-button"
          size={size}
          icon="images"
          label="Add from your Library"
          tooltip={false}
          title="Add from your Library"
          disabled={busy || reading || room < 1}
          onClick={() => setLibrary(true)}
        />
      )}
      {library && account && policy && (
        <LibraryAttachDialog
          key={`${account.userId}:${account.generation}`}
          account={account}
          policy={policy}
          room={room}
          onClose={() => setLibrary(false)}
          onPick={(picked) => accept(picked, "Some pictures could not be added. Your prompt and other files are kept.")}
        />
      )}
      {explain && !available && (
        <p className="home-input-note" role="status">
          {availability.status === "unavailable" ? availability.reason : "Files can’t be added right now."}
          {onSignIn && (
            <>
              {" "}
              <button className="text-link" type="button" onClick={onSignIn}>
                Sign in
              </button>
            </>
          )}
        </p>
      )}
      {errors.map((error, index) => (
        <p className="home-input-note form-error" role="alert" key={`${index}:${error}`}>
          {error}
        </p>
      ))}
    </>
  );
}
