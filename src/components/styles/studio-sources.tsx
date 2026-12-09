"use client";

import { useEffect, useId, useRef, useState, type DragEvent } from "react";
import { Button, IconButton } from "@/components/ui/button";
import { Icon, type IconName } from "@/components/ui/icon";
import { useLeave } from "@/components/ui/leave";
import { InlineMessage } from "@/components/ui/message";
import { canPreviewAsset } from "@/components/assets/account-assets-client";
import { groupLibrary } from "@/components/assets/asset-labels";
import { AssetPreview } from "@/components/assets/asset-preview";
import { useAssetLibrary } from "@/components/assets/use-asset-library";
import { useAccountSession, type VerifiedAccount } from "@/components/workspace/account-session";
import type { StockColour, StockOrientation } from "@/domain/custom-styles";
import { UNSPLASH_HOME_URL } from "@/domain/stock-images";
import {
  STOCK_CATEGORIES,
  StockSearchError,
  stockQuery,
  type StockCategory,
  type StockFailure,
  type StockSource,
} from "./stock-source";
import type { BoardImage, ImageCredit, SourceImage, StudioStep } from "./studio-state";
import styles from "./studio.module.css";

export type SourceTab = "stock" | "library" | "upload";
export const DRAG_TYPE = "application/x-embel-style-image";
/** Typing pauses this long before a search goes out: the Unsplash key allows a limited number an hour. */
const STOCK_SEARCH_DELAY_MS = 450;

const TABS: { id: SourceTab; label: string; icon: IconName }[] = [
  { id: "stock", label: "Stock", icon: "search" },
  { id: "library", label: "Library", icon: "library" },
  { id: "upload", label: "Upload", icon: "upload" },
];

const ORIENTATIONS: { value: StockOrientation | null; label: string }[] = [
  { value: null, label: "Any" },
  { value: "landscape", label: "Landscape" },
  { value: "portrait", label: "Portrait" },
  { value: "squarish", label: "Square" },
];
const COLOURS: { value: StockColour | null; label: string; swatch?: string }[] = [
  { value: null, label: "Any" },
  { value: "black_and_white", label: "Black and white", swatch: "linear-gradient(135deg, #191919 50%, #ffffff 50%)" },
  { value: "black", label: "Black", swatch: "#191919" },
  { value: "white", label: "White", swatch: "#ffffff" },
  { value: "yellow", label: "Yellow", swatch: "#e2bd3f" },
  { value: "orange", label: "Orange", swatch: "#d9843b" },
  { value: "red", label: "Red", swatch: "#c4453c" },
  { value: "purple", label: "Purple", swatch: "#7a4fa3" },
  { value: "magenta", label: "Magenta", swatch: "#b8407f" },
  { value: "green", label: "Green", swatch: "#5b8a4c" },
  { value: "teal", label: "Teal", swatch: "#3f8a86" },
  { value: "blue", label: "Blue", swatch: "#3d6aa8" },
];
const KINDS = [
  { value: null, label: "Any" },
  { value: "photos", label: "Photos" },
  { value: "illustrations", label: "Illustrations" },
] as const;
type Kind = (typeof KINDS)[number]["value"];
type Filters = { orientation: StockOrientation | null; color: StockColour | null; kind: Kind };
const NO_FILTERS: Filters = { orientation: null, color: null, kind: null };

/** The left panel: where images come from on the Moodboard step, a summary of the board on the other steps. */
export function StudioSources({
  step,
  collapsed,
  onCollapse,
  onExpand,
  tab,
  onTab,
  board,
  uploads,
  searchStock,
  onAdd,
  onFiles,
  onEditBoard,
}: {
  step: StudioStep;
  collapsed: boolean;
  onCollapse: () => void;
  onExpand: () => void;
  tab: SourceTab;
  onTab: (tab: SourceTab) => void;
  board: readonly BoardImage[];
  uploads: readonly SourceImage[];
  searchStock: StockSource;
  onAdd: (image: SourceImage) => void;
  onFiles: (files: File[]) => void;
  onEditBoard: () => void;
}) {
  const onBoard = new Set(board.map((image) => image.key));
  if (collapsed)
    return (
      <aside className={styles.sources} data-collapsed="" aria-label="Images">
        <div className={styles.strip}>
          <IconButton icon="panel-left-open" label="Expand panel" size="sm" onClick={onExpand} />
          {step === "board" && (
            <>
              <span className={styles.stripRule} aria-hidden="true" />
              {TABS.map((item) => (
                <IconButton
                  key={item.id}
                  icon={item.icon}
                  label={item.label}
                  size="sm"
                  onClick={() => {
                    onTab(item.id);
                    onExpand();
                  }}
                />
              ))}
            </>
          )}
        </div>
      </aside>
    );

  if (step !== "board")
    return (
      <aside className={styles.sources} aria-label="Moodboard">
        <div className={styles.summary}>
          <div className={styles.summaryHead}>
            <h2 className={styles.summaryTitle}>Moodboard</h2>
            <span className={styles.muted}>
              {board.length} {board.length === 1 ? "image" : "images"}
            </span>
            <IconButton icon="panel-left-close" label="Collapse panel" size="sm" onClick={onCollapse} />
          </div>
          <ul className={styles.miniBoard} aria-label="Images on the board">
            {board.map((image) => (
              <li key={image.id}>
                {/* eslint-disable-next-line @next/next/no-img-element -- Library blobs, uploads and Unsplash addresses (hotlinked, never optimised) */}
                <img src={image.thumb} alt={image.label} style={{ background: image.colour ?? undefined }} />
              </li>
            ))}
          </ul>
          <Button size="sm" onClick={onEditBoard}>
            Edit moodboard
          </Button>
          <div className={styles.liked}>
            <h3 className={styles.likedTitle}>What you liked</h3>
            {board.some((image) => image.note) ? (
              <ul>
                {board
                  .filter((image) => image.note)
                  .map((image) => (
                    <li key={image.id}>
                      {/* eslint-disable-next-line @next/next/no-img-element -- see above */}
                      <img src={image.thumb} alt="" />
                      <span>{image.note}</span>
                    </li>
                  ))}
              </ul>
            ) : (
              <p className={styles.muted}>No notes yet. Select an image on the board and tell Embel what you like.</p>
            )}
          </div>
        </div>
      </aside>
    );

  return (
    <aside className={styles.sources} aria-label="Images">
      <div className={styles.sourcesHead}>
        <div className="e-segmented" role="tablist" aria-label="Image sources" data-tabs="">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              id={`style-source-${item.id}`}
              aria-selected={tab === item.id}
              aria-controls="style-source-panel"
              className="e-segmented__item"
              onClick={() => onTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
      <div
        className={styles.sourcePanel}
        role="tabpanel"
        id="style-source-panel"
        aria-labelledby={`style-source-${tab}`}
      >
        {tab === "stock" && <StockTab searchStock={searchStock} onBoard={onBoard} onAdd={onAdd} />}
        {tab === "library" && <LibraryTab onBoard={onBoard} onAdd={onAdd} />}
        {tab === "upload" && <UploadTab uploads={uploads} onBoard={onBoard} onAdd={onAdd} onFiles={onFiles} />}
      </div>
    </aside>
  );
}

function StockTab({
  searchStock,
  onBoard,
  onAdd,
}: {
  searchStock: StockSource;
  onBoard: ReadonlySet<string>;
  onAdd: (image: SourceImage) => void;
}) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<StockCategory>("All");
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; images?: SourceImage[]; failed?: StockFailure } | null>(null);
  const query = stockQuery(search, category);
  const requestKey = JSON.stringify([query, filters, attempt]);
  const filterId = useId();
  const filterButton = useRef<HTMLButtonElement>(null);
  const active = filters.orientation !== null || filters.color !== null || filters.kind !== null;

  useEffect(() => {
    const controller = new AbortController();
    const kindWord = filters.kind === "illustrations" ? "illustration" : "";
    const timer = window.setTimeout(() => {
      searchStock(
        { query: [query, kindWord].filter(Boolean).join(" "), orientation: filters.orientation, color: filters.color },
        controller.signal,
      ).then(
        (images) => {
          if (!controller.signal.aborted) setResult({ key: requestKey, images });
        },
        (error: unknown) => {
          if (controller.signal.aborted) return;
          setResult({ key: requestKey, failed: error instanceof StockSearchError ? error.reason : "failed" });
        },
      );
    }, STOCK_SEARCH_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [searchStock, query, filters, requestKey]);

  const current = result?.key === requestKey ? result : null;

  return (
    <>
      <div className={styles.sourceControls}>
        <label className={`e-input ${styles.search}`}>
          <Icon name="search" size="sm" muted />
          <span className="e-sr">Search stock photos</span>
          <input
            type="search"
            value={search}
            placeholder="Search stock photos"
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <div className={styles.categoryRow}>
          <div className={styles.carousel} role="group" aria-label="Categories">
            {STOCK_CATEGORIES.map((item) => (
              <button
                key={item}
                type="button"
                className={`e-chip ${styles.category}`}
                aria-pressed={category === item}
                onClick={() => setCategory(item)}
              >
                {item}
              </button>
            ))}
          </div>
          <span className="e-anchor">
            <button
              ref={filterButton}
              type="button"
              className={`e-icon-button e-icon-button--outlined e-icon-button--sm ${styles.filterButton}`}
              aria-label={active ? "Filters, some on" : "Filters"}
              title="Filters"
              aria-expanded={filtersOpen}
              aria-controls={filterId}
              data-active={active || undefined}
              onClick={() => setFiltersOpen((open) => !open)}
            >
              <Icon name="sliders-horizontal" size="sm" />
            </button>
            {filtersOpen && (
              <FilterPopover
                id={filterId}
                filters={filters}
                onChange={setFilters}
                onClose={() => {
                  setFiltersOpen(false);
                  filterButton.current?.focus();
                }}
              />
            )}
          </span>
        </div>
      </div>
      <div className={styles.sourceScroll}>
        {current?.failed ? (
          <StockFailureMessage reason={current.failed} onRetry={() => setAttempt((value) => value + 1)} />
        ) : !current ? (
          <p className={styles.muted} role="status">
            Loading images…
          </p>
        ) : current.images?.length ? (
          <>
            <p className={styles.hint}>Click an image to add it, or drag it onto the board.</p>
            <SourceGrid images={current.images} onBoard={onBoard} onAdd={onAdd} />
          </>
        ) : (
          <p className={styles.empty}>No images match that search.</p>
        )}
      </div>
    </>
  );
}

function StockFailureMessage({ reason, onRetry }: { reason: StockFailure; onRetry: () => void }) {
  if (reason === "signed_out") return <p className={styles.muted}>Sign in to search stock photos from Unsplash.</p>;
  if (reason === "unavailable") return <InlineMessage>Stock photos aren’t available right now.</InlineMessage>;
  return (
    <InlineMessage
      tone="danger"
      actions={
        <Button size="sm" onClick={onRetry}>
          Try again
        </Button>
      }
    >
      {reason === "busy"
        ? "Stock photos are busy right now. Try again in a few minutes."
        : "Stock photos couldn’t load."}
    </InlineMessage>
  );
}

function FilterPopover({
  id,
  filters,
  onChange,
  onClose,
}: {
  id: string;
  filters: Filters;
  onChange: (filters: Filters) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLeave(ref, { to: "scale", inPlace: true });
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("button")?.focus();
    const away = (event: PointerEvent) => {
      const anchor = ref.current?.parentElement;
      if (anchor && !anchor.contains(event.target as Node)) onClose();
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [onClose]);
  return (
    <div
      ref={ref}
      id={id}
      role="dialog"
      aria-label="Filters"
      className={`e-popover ${styles.filters}`}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          event.preventDefault();
          onClose();
        }
      }}
    >
      <FilterGroup
        label="Orientation"
        options={ORIENTATIONS}
        value={filters.orientation}
        onPick={(orientation) => onChange({ ...filters, orientation })}
      />
      <FilterGroup
        label="Colour"
        options={COLOURS}
        value={filters.color}
        onPick={(color) => onChange({ ...filters, color })}
      />
      <FilterGroup
        label="Kind"
        options={KINDS}
        value={filters.kind}
        onPick={(kind) => onChange({ ...filters, kind })}
      />
      <div className={styles.filterActions}>
        <Button size="sm" variant="quiet" onClick={() => onChange(NO_FILTERS)}>
          Clear
        </Button>
        <Button size="sm" variant="primary" onClick={onClose}>
          Done
        </Button>
      </div>
    </div>
  );
}

function FilterGroup<T extends string | null>({
  label,
  options,
  value,
  onPick,
}: {
  label: string;
  options: readonly { value: T; label: string; swatch?: string }[];
  value: T;
  onPick: (value: T) => void;
}) {
  return (
    <fieldset className={styles.filterGroup}>
      <legend>{label}</legend>
      <div>
        {options.map((option) => (
          <button
            key={option.label}
            type="button"
            className={`e-chip ${styles.filterChip}`}
            aria-pressed={value === option.value}
            aria-label={option.swatch ? option.label : undefined}
            title={option.swatch ? option.label : undefined}
            data-swatch={option.swatch ? "" : undefined}
            onClick={() => onPick(option.value)}
          >
            {option.swatch ? <span className={styles.swatch} style={{ background: option.swatch }} /> : option.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function LibraryTab({ onBoard, onAdd }: { onBoard: ReadonlySet<string>; onAdd: (image: SourceImage) => void }) {
  const { session } = useAccountSession();
  if (session.status !== "ready")
    return (
      <div className={styles.sourceScroll}>
        <p className={styles.empty}>
          {session.status === "checking" ? "Loading your Library…" : "Sign in to add pictures from your Library."}
        </p>
      </div>
    );
  return (
    <LibraryPictures
      key={`${session.userId}:${session.generation}`}
      account={session}
      onBoard={onBoard}
      onAdd={onAdd}
    />
  );
}

function LibraryPictures({
  account,
  onBoard,
  onAdd,
}: {
  account: VerifiedAccount;
  onBoard: ReadonlySet<string>;
  onAdd: (image: SourceImage) => void;
}) {
  const library = useAssetLibrary(account, { tab: "all_generations" });
  const [search, setSearch] = useState("");
  const [reading, setReading] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const pictures = (library.page?.items ?? []).filter(
    (item) => item.displayedVersion && canPreviewAsset(item.displayedVersion),
  );
  const entries = groupLibrary(pictures, Boolean(library.page) && !library.page?.nextCursor).flatMap(
    (brand) => brand.entries,
  );
  const words = search.trim().toLowerCase();
  const shown = words
    ? entries.filter((entry) => `${entry.name} ${entry.item.project.title}`.toLowerCase().includes(words))
    : entries;

  async function add(entry: (typeof entries)[number]) {
    const key = `library:${entry.item.asset.id}`;
    if (reading) return;
    setReading(key);
    setFailed(null);
    try {
      const preview = await library.client.preview(entry.item.displayedVersion!);
      if (!preview) throw new Error("No preview");
      let blob: Blob;
      try {
        blob = await (await fetch(preview.url)).blob();
      } finally {
        preview.release();
      }
      const src = URL.createObjectURL(blob);
      const size = await imageSize(src);
      onAdd({
        key,
        origin: "library",
        src,
        thumb: src,
        ...size,
        label: `${entry.name}, ${entry.item.project.title}`,
        detail: `${entry.item.project.title} · Branding`,
        colour: null,
        credit: null,
        stock: null,
        assetVersionId: entry.item.displayedVersion!.versionId,
      });
    } catch {
      setFailed(`${entry.name} of ${entry.item.project.title} couldn’t be added. Try again.`);
    } finally {
      setReading(null);
    }
  }

  return (
    <>
      <div className={styles.sourceControls}>
        <label className={`e-input ${styles.search}`}>
          <Icon name="search" size="sm" muted />
          <span className="e-sr">Search your Library</span>
          <input
            type="search"
            value={search}
            placeholder="Search your Library"
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
      </div>
      <div className={styles.sourceScroll} aria-busy={library.status === "loading"}>
        {failed && (
          <InlineMessage tone="danger">
            <span role="alert">{failed}</span>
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
          <p className={styles.muted} role="status">
            Loading your Library…
          </p>
        )}
        {library.page && !entries.length && !library.page.nextCursor && (
          <p className={styles.empty}>
            No pictures in your Library yet. Logo concepts, direction boards and brand images you make appear here.
          </p>
        )}
        {library.page && entries.length > 0 && !shown.length && (
          <p className={styles.empty}>No pictures match that search.</p>
        )}
        {shown.length > 0 && <p className={styles.hint}>Pictures made in your brands. Click one to add it.</p>}
        <ul className={styles.grid}>
          {shown.map((entry) => {
            const key = `library:${entry.item.asset.id}`;
            const added = onBoard.has(key);
            return (
              <li key={key}>
                <button
                  type="button"
                  className={styles.tile}
                  aria-label={`${added ? "On the board" : "Add to board"}: ${entry.name}, ${entry.item.project.title}`}
                  aria-busy={reading === key || undefined}
                  disabled={Boolean(reading)}
                  onClick={() => void add(entry)}
                >
                  <span className={styles.tileImage}>
                    <AssetPreview
                      version={entry.item.displayedVersion}
                      client={library.client}
                      retryable={false}
                      label=""
                    />
                    {added && <AddedMark />}
                  </span>
                  <span className={styles.tileName}>{entry.name}</span>
                  <span className={styles.tileDetail}>{entry.item.project.title}</span>
                </button>
              </li>
            );
          })}
        </ul>
        {library.page?.nextCursor && (
          <Button size="sm" disabled={library.busy} onClick={() => void library.loadMore()}>
            Load more
          </Button>
        )}
      </div>
    </>
  );
}

function UploadTab({
  uploads,
  onBoard,
  onAdd,
  onFiles,
}: {
  uploads: readonly SourceImage[];
  onBoard: ReadonlySet<string>;
  onAdd: (image: SourceImage) => void;
  onFiles: (files: File[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  function drop(event: DragEvent) {
    event.preventDefault();
    setOver(false);
    onFiles([...event.dataTransfer.files]);
  }
  return (
    <div className={styles.sourceScroll}>
      <div
        className={styles.dropzone}
        data-over={over || undefined}
        onDragOver={(event) => {
          if (![...event.dataTransfer.types].includes("Files")) return;
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
      >
        <Icon name="upload" size="lg" />
        <span className={styles.dropTitle}>Drop images here</span>
        <span className={styles.muted}>
          Photos, posters, packaging, anything with a look you like. PNG, JPEG or WebP.
        </span>
        <Button size="sm" onClick={() => input.current?.click()}>
          Choose images
        </Button>
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          multiple
          hidden
          onChange={(event) => {
            onFiles([...(event.target.files ?? [])]);
            event.target.value = "";
          }}
        />
      </div>
      {uploads.length > 0 && <SourceGrid images={uploads} onBoard={onBoard} onAdd={onAdd} />}
    </div>
  );
}

function SourceGrid({
  images,
  onBoard,
  onAdd,
}: {
  images: readonly SourceImage[];
  onBoard: ReadonlySet<string>;
  onAdd: (image: SourceImage) => void;
}) {
  return (
    <ul className={styles.grid}>
      {images.map((image) => {
        const added = onBoard.has(image.key);
        return (
          <li key={image.key}>
            <button
              type="button"
              draggable
              className={styles.tile}
              aria-label={`${added ? "On the board" : "Add to board"}: ${image.label}`}
              onClick={() => onAdd(image)}
              onDragStart={(event) => {
                event.dataTransfer.setData(DRAG_TYPE, JSON.stringify(image));
                event.dataTransfer.effectAllowed = "copy";
              }}
            >
              <span className={styles.tileImage} style={{ background: image.colour ?? undefined }}>
                {/* eslint-disable-next-line @next/next/no-img-element -- Library blobs, uploads and Unsplash addresses (hotlinked, never optimised) */}
                <img src={image.thumb} alt="" draggable={false} loading="lazy" />
                {added && <AddedMark />}
              </span>
            </button>
            {image.credit && <UnsplashCredit credit={image.credit} className={styles.tileCredit} />}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Unsplash asks for "Photo by NAME on Unsplash", linked, wherever a photo is shown: over a photo in the list while it
 * is pointed at or focused, and under the selected photo on the board.
 */
export function UnsplashCredit({ credit, className }: { credit: ImageCredit; className?: string }) {
  return (
    <p className={className}>
      Photo by{" "}
      <a href={credit.profileUrl} target="_blank" rel="noreferrer">
        {credit.name}
      </a>{" "}
      on{" "}
      <a href={UNSPLASH_HOME_URL} target="_blank" rel="noreferrer">
        Unsplash
      </a>
    </p>
  );
}

function AddedMark() {
  return (
    <span className={styles.added} aria-hidden="true">
      <Icon name="check" size="sm" />
    </span>
  );
}

/** The natural size of a picture at an address the page can read. */
export function imageSize(src: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth || 800, height: image.naturalHeight || 600 });
    image.onerror = () => reject(new Error("Unreadable image"));
    image.src = src;
  });
}
