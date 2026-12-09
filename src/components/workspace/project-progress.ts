"use client";

import { createContext, useContext } from "react";
/** The open project's next step, provided by the project workspace so
 * its pages can tell where the project stands without reading it again. */
export type ProjectProgress = {
  projectId: string;
  nextHref: string | null;
  /** True until the project's saved logo and direction work has been read once: `nextHref` is then still a guess
   * (the earliest step it could be), and the conversation waits instead of showing that step. */
  pending?: boolean;
};
export const ProjectProgressContext = createContext<ProjectProgress | null>(null);
export function useProjectProgress() {
  return useContext(ProjectProgressContext);
}
