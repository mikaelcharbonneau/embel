"use client";
import { useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/feedback";
import { InlineMessage } from "@/components/ui/message";
import type { VerifiedAccount } from "@/components/workspace/account-session";
import { canPreviewAsset } from "@/components/assets/account-assets-client";
import { groupLibrary, type LibraryEntry } from "@/components/assets/asset-labels";
import { AssetPreview } from "@/components/assets/asset-preview";
import { useAssetLibrary } from "@/components/assets/use-asset-library";
import type { AttachmentPolicy } from "@/domain/attachments";
import { libraryFileName, libraryImageFile } from "./library-file";

/**
 * Choosing pictures from the person's Library to attach (docs/home-prompt-inputs.md). It lists the pictures
 * made in their brands, newest brand first; chosen ones are read from the Library and handed on as files,
 * which then follow the same path as files from the device. `room` is how many more files fit.
 */
export function LibraryAttachDialog({
  account,
  policy,
  room,
  onClose,
  onPick,
}: {
  account: VerifiedAccount;
  policy: AttachmentPolicy;
  room: number;
  onClose: () => void;
  /** Adds the files to the box; what was left out is said under the box. */
  onPick: (files: File[]) => Promise<void>;
}) {
  const library = useAssetLibrary(account, { tab: "all_generations" });
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pictures = (library.page?.items ?? []).filter(
    (item) => item.displayedVersion && canPreviewAsset(item.displayedVersion),
  );
  // Numbered like the Library page ("Direction board 2") once the whole list is loaded, so pictures of one kind
  // in one brand have distinct names, for screen readers and for the attached file's name.
  const brands = groupLibrary(pictures, Boolean(library.page) && !library.page?.nextCursor);
  const entries = brands.flatMap((brand) => brand.entries);
  const full = chosen.length >= room;

  async function add() {
    const picked = entries.filter((entry) => chosen.includes(entry.item.asset.id));
    if (!picked.length || adding) return;
    setAdding(true);
    setError(null);
    try {
      const files: File[] = [];
      for (const entry of picked) {
        const file = await read(entry);
        if (!file) {
          setError(`${entry.name} of ${entry.item.project.title} couldn’t be added. Unselect it or try again.`);
          return;
        }
        files.push(file);
      }
      try {
        await onPick(files);
      } catch {
        setError("These pictures couldn’t be added. Try again.");
        return;
      }
      onClose();
    } finally {
      setAdding(false);
    }
  }
  async function read(entry: LibraryEntry): Promise<File | null> {
    try {
      const preview = await library.client.preview(entry.item.displayedVersion!);
      if (!preview) return null;
      try {
        const blob = await (await fetch(preview.url)).blob();
        return await libraryImageFile(
          blob,
          (mimeType) => libraryFileName(entry.item.project.title, entry.name, mimeType),
          policy,
        );
      } finally {
        preview.release();
      }
    } catch {
      return null;
    }
  }

  return createPortal(
    <Dialog
      title="Add from your Library"
      description={`Choose up to ${room} ${room === 1 ? "picture" : "pictures"} made in your brands.`}
      size="lg"
      busy={adding}
      onClose={onClose}
      className="library-attach"
      footer={
        <>
          <Button onClick={onClose} disabled={adding}>
            Cancel
          </Button>
          <Button variant="primary" loading={adding} disabled={!chosen.length} onClick={() => void add()}>
            {chosen.length ? `Add ${chosen.length} ${chosen.length === 1 ? "picture" : "pictures"}` : "Add"}
          </Button>
        </>
      }
    >
      <div className="library-attach__body" aria-busy={library.status === "loading"}>
        {error && (
          <InlineMessage tone="danger">
            <span role="alert">{error}</span>
          </InlineMessage>
        )}
        {library.error && (
          <InlineMessage
            tone="danger"
            actions={
              <Button size="sm" disabled={library.busy} onClick={library.refresh}>
                Try again
              </Button>
            }
          >
            {library.error}
          </InlineMessage>
        )}
        {!library.page && !library.error && (
          <p className="e-muted" role="status">
            Loading your library…
          </p>
        )}
        {library.page && !entries.length && !library.page.nextCursor && (
          <EmptyState
            icon="images"
            title="No pictures in your Library yet"
            text="Logo concepts, direction boards and brand images you make will appear here."
          />
        )}
        {brands.map((brand) => (
          <section key={brand.project.id} className="library-attach__brand" aria-label={brand.project.title}>
            <h3 className="library-section__title">{brand.project.title}</h3>
            <div className="library-attach__grid">
              {brand.entries.map((entry) => {
                const id = entry.item.asset.id,
                  selected = chosen.includes(id);
                return (
                  <div
                    key={id}
                    className="e-choice e-choice--image library-attach__tile"
                    data-selected={selected || undefined}
                    aria-disabled={(!selected && full) || undefined}
                  >
                    <AssetPreview
                      version={entry.item.displayedVersion}
                      client={library.client}
                      retryable={false}
                      label=""
                    />
                    <button
                      type="button"
                      className="e-choice__hit"
                      aria-label={`${entry.name} · ${brand.project.title}`}
                      aria-pressed={selected}
                      disabled={adding || (!selected && full)}
                      onClick={() =>
                        setChosen((previous) =>
                          previous.includes(id) ? previous.filter((value) => value !== id) : [...previous, id],
                        )
                      }
                    />
                    <span className="library-attach__name">{entry.name}</span>
                  </div>
                );
              })}
            </div>
          </section>
        ))}
        {library.page?.nextCursor && (
          <Button disabled={library.busy || adding} onClick={() => void library.loadMore()}>
            Load more
          </Button>
        )}
      </div>
    </Dialog>,
    document.body,
  );
}
