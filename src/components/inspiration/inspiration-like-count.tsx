"use client";

import { useEffect } from "react";
import { inspirationLikeCount } from "@/domain/inspiration";
import type { VerifiedAccount } from "@/components/workspace/account-session";
import { useInspiration } from "./use-inspiration";
import { useInspirationCatalog } from "./use-inspiration-catalog";

/** Reads a project's saved Inspiration likes (whole brands and their parts) for the folded Inspiration entry in the
 * chat, while the gallery itself is not on screen. Renders nothing. Images of your own are counted by the gallery. */
export function InspirationLikeCount({
  account,
  projectId,
  onCount,
}: {
  account: VerifiedAccount;
  projectId: string;
  onCount: (count: number) => void;
}) {
  const { overview } = useInspiration(account, projectId);
  const catalog = useInspirationCatalog(overview);
  const count = overview
    ? overview.choices
        .filter((choice) => catalog.shows(choice.referenceId))
        .reduce((total, choice) => total + inspirationLikeCount(choice), 0)
    : null;
  useEffect(() => {
    if (count !== null) onCount(count);
  }, [count, onCount]);
  return null;
}
