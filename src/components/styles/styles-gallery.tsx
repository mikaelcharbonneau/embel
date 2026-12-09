"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Button, IconButton } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { TextField } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import { Menu } from "@/components/ui/menu";
import { InlineMessage } from "@/components/ui/message";
import { useToast } from "@/components/ui/toast";
import { useAccountSession } from "@/components/workspace/account-session";
import { STYLE_NAME_MAX_LENGTH, type CustomStyleSummary } from "@/domain/custom-styles";
import { CustomStyleStudio } from "./custom-style-studio";
import { deleteStyle, duplicateStyle, listStyles, saveStyleChanges } from "./style-api";
import styles from "./styles-gallery.module.css";
import { shortened } from "@/components/ui/text";

/** null while loading. */
type Listing = { styles: CustomStyleSummary[] } | "failed" | null;

/**
 * The Styles page: the workspace's custom styles, a placeholder for Embel's own library, and a card to create one.
 * `/styles/new` shows the page with the Create a custom style screen open over it; `/styles/<id>` opens a saved one.
 */
export function StylesGallery({ creating = false, openStyleId }: { creating?: boolean; openStyleId?: string }) {
  const router = useRouter();
  const { session } = useAccountSession();
  const account = session.status === "ready" ? session : null;
  const [listing, setListing] = useState<Listing>(null);
  const [attempt, setAttempt] = useState(0);
  const reload = useCallback(() => {
    setListing((current) => (current && typeof current === "object" ? current : null));
    setAttempt((value) => value + 1);
  }, []);
  const studioOpen = creating || Boolean(openStyleId);

  useEffect(() => {
    // The list waits while a style is open: closing it comes back here and loads what was just saved.
    if (!account || studioOpen) return;
    const controller = new AbortController();
    listStyles(controller.signal).then(
      (result) => setListing(result),
      () => {
        if (!controller.signal.aborted) setListing("failed");
      },
    );
    return () => controller.abort();
  }, [account, studioOpen, attempt]);

  const saved = account && listing && typeof listing === "object" ? listing.styles : [];
  return (
    <div className={`e-container e-page ${styles.page}`}>
      <header className="e-page-header">
        <h1 className="text-title-lg">Styles</h1>
      </header>
      {account && listing === "failed" && (
        <InlineMessage
          tone="danger"
          actions={
            <Button size="sm" icon="rotate-ccw" onClick={reload}>
              Try again
            </Button>
          }
        >
          Your styles couldn’t be loaded. Check your connection and try again.
        </InlineMessage>
      )}
      <ul
        className={`e-grid-cards ${styles.grid}`}
        aria-label="Styles"
        aria-busy={account && listing === null ? true : undefined}
      >
        {saved.map((style) => (
          <li key={style.id}>
            <StyleCard style={style} onChanged={reload} />
          </li>
        ))}
        <li>
          <article className={`e-card ${styles.card}`} aria-labelledby="style-placeholder-title">
            <div className={`e-card__media ${styles.media}`} aria-hidden="true">
              <span className={styles.specimen}>Aa</span>
              <span className={`${styles.swatches} ${styles.placeholderSwatches}`}>
                <span />
                <span />
                <span />
                <span />
              </span>
            </div>
            <div className="e-card__body">
              <h2 id="style-placeholder-title" className="e-card__title">
                Style name
              </h2>
              <p className={`e-card__next ${styles.line}`}>A short description of the style goes here.</p>
            </div>
          </article>
        </li>
        <li>
          <Link href="/styles/new" className={`e-card e-card--interactive ${styles.card} ${styles.create}`}>
            <span className={styles.plus} aria-hidden="true">
              <Icon name="plus" />
            </span>
            <span className="e-card__title">Create a custom style</span>
            <span className={`e-card__next ${styles.line}`}>Build a moodboard and turn it into rules.</span>
          </Link>
        </li>
      </ul>
      {studioOpen && (
        <CustomStyleStudio
          key={openStyleId ?? "new"}
          styleId={openStyleId}
          onClose={() => router.replace("/styles", { scroll: false })}
        />
      )}
    </div>
  );
}

function StyleCard({ style, onChanged }: { style: CustomStyleSummary; onChanged: () => void }) {
  const toast = useToast();
  const [dialog, setDialog] = useState<"rename" | "delete" | null>(null);
  const [duplicating, setDuplicating] = useState(false);
  const titleId = `style-${style.id}-title`;

  async function duplicate() {
    if (duplicating) return;
    setDuplicating(true);
    try {
      await duplicateStyle(style.id, crypto.randomUUID(), new AbortController().signal);
      toast(`“${style.name}” duplicated.`);
      onChanged();
    } catch {
      toast(`“${style.name}” couldn’t be duplicated. Try again.`);
    } finally {
      setDuplicating(false);
    }
  }

  return (
    <article className={`e-card e-card--interactive ${styles.card}`} aria-labelledby={titleId}>
      <div className={`e-card__media ${styles.media}`} aria-hidden="true">
        {style.coverUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- an Unsplash address or Embel's private image route
          <img className={styles.cover} src={style.coverUrl} alt="" />
        ) : (
          <span className={styles.specimen}>Aa</span>
        )}
        {style.palette.length > 0 && (
          <span className={styles.swatches}>
            {style.palette.slice(0, 5).map((colour, index) => (
              <span key={`${colour.hex}-${index}`} style={{ background: colour.hex }} />
            ))}
          </span>
        )}
      </div>
      <div className="e-card__body">
        <div className={styles.row}>
          <h2 id={titleId} className="e-card__title">
            <Link className="e-card__link" href={`/styles/${style.id}`}>
              {style.name}
            </Link>
          </h2>
          <div className="e-card__action">
            <Menu
              label={`Actions for ${style.name}`}
              items={[
                { kind: "action", label: "Rename", icon: "pencil", onSelect: () => setDialog("rename") },
                { kind: "action", label: "Duplicate", icon: "copy", onSelect: () => void duplicate() },
                { kind: "separator" },
                { kind: "action", label: "Delete", icon: "trash", danger: true, onSelect: () => setDialog("delete") },
              ]}
              trigger={(props) => (
                <IconButton
                  {...props}
                  icon="menu"
                  label={`Style options for ${style.name}`}
                  size="sm"
                  tooltip={false}
                />
              )}
            />
          </div>
        </div>
        <p className={`e-card__next ${styles.line}`}>
          {style.status === "draft" ? "Draft · custom style" : style.description || "Custom style"}
        </p>
      </div>
      {dialog === "rename" && (
        <RenameStyleDialog
          style={style}
          onClose={() => setDialog(null)}
          onRenamed={() => {
            setDialog(null);
            onChanged();
          }}
        />
      )}
      {dialog === "delete" && (
        <DeleteStyleDialog
          style={style}
          onClose={() => setDialog(null)}
          onDeleted={() => {
            setDialog(null);
            toast(`“${style.name}” deleted.`);
            onChanged();
          }}
        />
      )}
    </article>
  );
}

function RenameStyleDialog({
  style,
  onClose,
  onRenamed,
}: {
  style: CustomStyleSummary;
  onClose: () => void;
  onRenamed: () => void;
}) {
  const [value, setValue] = useState(style.name);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const formId = `style-rename-${style.id}`;

  useEffect(() => {
    const input = form.current?.querySelector("input");
    input?.focus();
    input?.select();
  }, []);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    const name = value.trim();
    if (!name) {
      setFieldError("Enter a name.");
      return;
    }
    if (name === style.name) return onClose();
    setSaving(true);
    setFailed(false);
    try {
      // A rename is one field; it saves whatever the latest revision is.
      await saveStyleChanges(style.id, { expectedRevision: null, style: { name } }, new AbortController().signal);
      onRenamed();
    } catch {
      setFailed(true);
      setSaving(false);
    }
  }

  return (
    <Dialog
      size="sm"
      title="Rename style"
      busy={saving}
      onClose={() => {
        if (!saving) onClose();
      }}
      footer={
        <>
          <Button disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form={formId} loading={saving}>
            {failed ? "Try again" : "Save name"}
          </Button>
        </>
      }
    >
      <form ref={form} id={formId} noValidate onSubmit={(event) => void save(event)}>
        <TextField
          label="Style name"
          value={value}
          maxLength={STYLE_NAME_MAX_LENGTH}
          autoComplete="off"
          error={fieldError ?? undefined}
          readOnly={saving}
          onChange={(event) => {
            setValue(event.target.value);
            if (fieldError) setFieldError(null);
          }}
        />
      </form>
      {failed && (
        <InlineMessage tone="danger">
          <p>The name couldn’t be saved. Check your connection and try again.</p>
        </InlineMessage>
      )}
    </Dialog>
  );
}

function DeleteStyleDialog({
  style,
  onClose,
  onDeleted,
}: {
  style: CustomStyleSummary;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [deleting, setDeleting] = useState(false);
  const [failed, setFailed] = useState(false);

  async function remove() {
    if (deleting) return;
    setDeleting(true);
    setFailed(false);
    try {
      await deleteStyle(style.id, new AbortController().signal);
      onDeleted();
    } catch {
      setFailed(true);
      setDeleting(false);
    }
  }

  return (
    <Dialog
      size="sm"
      title={<>Delete “{shortened(style.name)}”?</>}
      description="Its moodboard, notes and rules are deleted for everyone in this workspace. This can’t be undone."
      busy={deleting}
      onClose={() => {
        if (!deleting) onClose();
      }}
      footer={
        <>
          <Button data-dialog-focus="" disabled={deleting} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger-filled" loading={deleting} onClick={() => void remove()}>
            {failed ? "Try again" : "Delete style"}
          </Button>
        </>
      }
    >
      {failed && (
        <InlineMessage tone="danger">
          <p>The style couldn’t be deleted. Check your connection and try again.</p>
        </InlineMessage>
      )}
    </Dialog>
  );
}
