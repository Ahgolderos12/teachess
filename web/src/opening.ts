import type { NavigateFunction } from "react-router-dom";

import type { AnalysisResult, Job } from "./types";

/** What goes with the address of a game that has just arrived. */
export interface Arrival {
  play?: boolean; // on the board, also if its analysis ends before the page opens
  job?: Job<AnalysisResult> | null; // the one that analyses it
}

/** Opens a game that has just arrived: it is played on the board while it is analysed. */
export function openNewGame(navigate: NavigateFunction, gameId: number, job: Job | null) {
  const running = job?.status === "queued" || job?.status === "running";
  const state: Arrival = { play: true, job: running ? (job as Job<AnalysisResult>) : null };
  navigate(`/games/${gameId}`, { state });
}
