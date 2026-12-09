"use client";
import { useId, useState, type ReactNode } from "react";
import { Button, IconButton } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/feedback";
import { NoCreditsNote } from "@/components/logo-creation/credits-in-place";
import type { ProjectNameEntry } from "@/domain/project-naming";
import { NAMING_RUN_TARGET } from "@/domain/naming-generation";
import type { NamingFeed } from "./use-naming-feed";
import { nameIsLong, nameStyle, nameStylesById, nameStyleVars, useNameFontClasses } from "./name-style";
import styles from "./naming-chat.module.css";
import tiles from "./name-style.module.css";
import { counted } from "@/components/ui/text";
import { arrivalProps, useArrivals } from "@/components/ui/arrivals";

/** Names shown at once; "Show 40 more names" reveals the next ones. The engine writes 100 names a run. */
export const NAMES_PAGE = 40;

/**
 * The Name step's work: every name as a tile in its own typeface and colours (name-style.tsx), as many across as
 * fit. The whole tile is the choice (a radio, visually hidden; the ring alone shows the chosen one); the heart and
 * Details are small buttons on the tile. Choosing marks the name; Send in the reply box moves on.
 */
export function NamingFeedResults({
  entries,
  feed,
  selectedId,
  strategyKey,
  pending,
  blocked,
  onRetain,
  onSelect,
  onInspect,
  manual,
  styleKeys,
}: {
  entries: readonly ProjectNameEntry[];
  /** Each name's style by candidate id (`nameStylesById` of these entries), shared with its details. */
  styleKeys?: ReadonlyMap<string, string>;
  feed: NamingFeed;
  selectedId?: string;
  strategyKey: string;
  pending: boolean;
  blocked: boolean;
  onRetain: (entry: ProjectNameEntry, field: "favorite" | "saved") => void;
  onSelect: (entry: ProjectNameEntry) => void;
  onInspect: (entry: ProjectNameEntry) => void;
  /** The "Add your own name" form, when names can be added. */
  manual?: ReactNode;
}) {
  const group = useId();
  const fonts = useNameFontClasses();
  const [onlySaved, setOnlySaved] = useState(false);
  const [limit, setLimit] = useState(NAMES_PAGE);
  const [manualOpen, setManualOpen] = useState(false);
  const kept = (entry: ProjectNameEntry) => entry.retention.favorite || entry.retention.saved;
  const savedCount = entries.filter(kept).length;
  const list = onlySaved ? entries.filter(kept) : entries;
  const shown = list.slice(0, limit);
  const run = feed.state?.feed?.run;
  const writing = feed.status.kind === "active" || feed.status.kind === "starting";
  // While names are being written, the rest of the page shows their final shape.
  const coming = writing ? Math.max(0, run ? run.target - run.savedCount : NAMING_RUN_TARGET) : 0;
  const skeletons = onlySaved ? 0 : Math.max(0, Math.min(limit, entries.length + coming) - shown.length);
  const hidden = list.length - shown.length;
  // Names that replace their placeholders while the person watches fade in as one short wave. Names that were
  // already saved, and those Show more or the Saved filter bring into view, are simply there.
  const arrivals = useArrivals(
    entries.map((entry) => entry.candidate.id),
    writing,
  );
  // Styles follow the whole list, so a name keeps its style while Saved is on.
  const keys = styleKeys ?? nameStylesById(entries);
  return (
    <section className={styles.names} aria-label="Naming exploration">
      <div className={styles.namesHead}>
        <h2 id="project-naming-results-heading" tabIndex={-1}>
          Which name feels right?
        </h2>
        {entries.length > 0 && (
          <div className="e-segmented" role="group" aria-label="Show">
            <button
              type="button"
              className="e-segmented__item"
              aria-pressed={!onlySaved}
              onClick={() => setOnlySaved(false)}
            >
              All {entries.length}
            </button>
            <button
              type="button"
              className="e-segmented__item"
              aria-pressed={onlySaved}
              onClick={() => setOnlySaved(true)}
            >
              Saved {savedCount}
            </button>
          </div>
        )}
      </div>
      {onlySaved && !savedCount ? (
        <div className={styles.namesEmpty}>
          <p>No saved names yet.</p>
          <div>
            <Button size="sm" onClick={() => setOnlySaved(false)}>
              Show {entries.length === 1 ? "the 1 name" : `all ${entries.length} names`}
            </Button>
          </div>
        </div>
      ) : (
        (shown.length > 0 || skeletons > 0) && (
          <div
            className={`${tiles.grid} ${fonts}`}
            role="radiogroup"
            aria-label="Names"
            aria-busy={writing || undefined}
          >
            {shown.map((entry) => (
              <NameCard
                key={entry.candidate.id}
                group={group}
                entry={entry}
                styleKey={keys.get(entry.candidate.id)}
                arrival={arrivals.get(entry.candidate.id)}
                selected={selectedId === entry.candidate.id}
                earlierContext={entry.candidate.strategyKey !== strategyKey}
                pending={pending}
                blocked={blocked}
                onFavorite={() => onRetain(entry, "favorite")}
                onSelect={() => onSelect(entry)}
                onInspect={() => onInspect(entry)}
              />
            ))}
            {Array.from({ length: skeletons }, (_, index) => (
              <div
                key={`skeleton-${index}`}
                className={`${tiles.tile} ${tiles.skeleton}`}
                data-name-skeleton
                aria-hidden
              >
                <Skeleton width={60} />
              </div>
            ))}
          </div>
        )
      )}
      {shown.length > 0 && (
        <p className={tiles.previewNote}>
          These styles are previews to help you compare names. Your logo is drawn later, in the Logo step.
        </p>
      )}
      <div className={styles.namesActions}>
        <Button
          icon={writing ? undefined : "refresh"}
          loading={writing}
          disabled={!feed.canMore || blocked}
          onClick={() => void feed.more()}
        >
          Suggest more names
        </Button>
        {manual && (
          <Button icon="plus" aria-expanded={manualOpen} onClick={() => setManualOpen((open) => !open)}>
            Add your own name
          </Button>
        )}
        {hidden > 0 && (
          <Button icon="chevron-down" onClick={() => setLimit((value) => value + NAMES_PAGE)}>
            Show {counted(Math.min(NAMES_PAGE, hidden), "more name", "more names")}
          </Button>
        )}
      </div>
      {manual && manualOpen && <div>{manual}</div>}
    </section>
  );
}

function NameCard({
  group,
  entry,
  styleKey,
  arrival,
  selected,
  earlierContext,
  pending,
  blocked,
  onFavorite,
  onSelect,
  onInspect,
}: {
  group: string;
  entry: ProjectNameEntry;
  styleKey?: string;
  /** Its place in the batch it arrived with, when it arrived while the person waited (`useArrivals`). */
  arrival?: number;
  selected: boolean;
  earlierContext: boolean;
  pending: boolean;
  blocked: boolean;
  onFavorite: () => void;
  onSelect: () => void;
  onInspect: () => void;
}) {
  const { candidate, retention } = entry;
  const style = nameStyle(styleKey, candidate.value);
  // A name too long for its tile shows its first lines; the whole name is in the tooltip and in its details.
  const long = nameIsLong(style, candidate.value);
  const arriving = arrivalProps(arrival);
  return (
    <div
      id={`project-name-${candidate.id}`}
      className={`${tiles.surface} ${tiles.tile}${arriving ? ` ${arriving.className}` : ""}`}
      style={{ ...nameStyleVars(style, candidate.value, "tile"), ...arriving?.style }}
      data-name-style={style.key}
      data-name-long={long || undefined}
      data-selected={selected || undefined}
      data-favorite={retention.favorite || undefined}
    >
      <label className={tiles.hit} title={long ? candidate.value : undefined}>
        <input
          type="radio"
          className={tiles.radio}
          name={group}
          value={candidate.id}
          checked={selected}
          disabled={pending || blocked}
          onChange={onSelect}
        />
        <span className={`e-name-card__name ${tiles.word}`} translate="no">
          {candidate.value}
        </span>
        {retention.saved && <span className="e-sr"> · Saved</span>}
        {earlierContext && <span className={tiles.note}>Earlier strategy</span>}
      </label>
      <div className={tiles.actions}>
        <IconButton
          size="sm"
          icon="heart"
          variant="on-artwork"
          label={`${retention.favorite ? "Unfavorite" : "Favorite"} ${candidate.value}`}
          pressed={retention.favorite}
          tooltip={false}
          disabled={pending}
          onClick={onFavorite}
        />
        <IconButton
          size="sm"
          icon="info"
          variant="on-artwork"
          label={`Details for ${candidate.value}`}
          aria-haspopup="dialog"
          tooltip={false}
          onClick={onInspect}
        />
      </div>
    </div>
  );
}

/** Generation status in plain words for the chat: progress (with Stop), Stopped, a failure with Try again, or
 * unavailable. `stopInReplyBox` leaves Stop to the reply box. At 0 credits the note other steps show follows it. */
export function NamingFeedStatus(props: { feed: NamingFeed; blocked: boolean; stopInReplyBox?: boolean }) {
  const { feed } = props;
  // The out-of-credits message already says it; a run still working needs no note yet.
  const said = ["active", "starting", "stopping"].includes(feed.status.kind) || feed.status.kind === "error";
  return (
    <>
      <NamingRunStatus {...props} />
      {feed.noCredits && !said && <NoCreditsNote periodEnd={feed.creditsPeriodEnd} />}
    </>
  );
}
function NamingRunStatus({
  feed,
  blocked,
  stopInReplyBox = false,
}: {
  feed: NamingFeed;
  blocked: boolean;
  stopInReplyBox?: boolean;
}) {
  const status = feed.status;
  switch (status.kind) {
    case "idle":
      return null;
    case "active":
      return (
        <div className="e-progress">
          <div className="e-progress__row">
            <p className="e-progress__status">{status.message}</p>
            {!stopInReplyBox && (
              <button className="text-link" type="button" disabled={!feed.canStop} onClick={() => void feed.stop()}>
                Stop
              </button>
            )}
          </div>
          <div className="e-progress__track" aria-hidden="true" />
          {status.note && <p className="e-muted">{status.note}</p>}
          {status.stopUnconfirmed && (
            <div role="alert">
              <p>{status.stopUnconfirmed}</p>
              <button
                type="button"
                className="button secondary small"
                disabled={blocked}
                onClick={() => void feed.retry()}
              >
                Try again
              </button>
            </div>
          )}
        </div>
      );
    case "starting":
    case "stopping":
    case "stopped":
      return status.note ? (
        <>
          <p>{status.message}</p>
          <p className="e-muted">{status.note}</p>
        </>
      ) : (
        <p>{status.message}</p>
      );
    case "unavailable":
      return (
        <div className="project-naming-notice" role="status">
          <p>{status.message}</p>
          <button type="button" className="text-link" disabled={blocked} onClick={() => void feed.refresh()}>
            Check again
          </button>
        </div>
      );
    case "failed":
    case "error":
      return (
        <div role="alert">
          <p>{status.message}</p>
          {status.retry !== false && !(status.kind === "failed" && feed.startRefused) && (
            <button
              type="button"
              className="button secondary small"
              disabled={blocked}
              onClick={() => void feed.retry()}
            >
              Try again
            </button>
          )}
        </div>
      );
  }
}
