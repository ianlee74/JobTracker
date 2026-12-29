/** A bug report or feature request for JobTracker itself, which becomes a GitHub issue (main/feedback.ts). */
export interface Report {
  type: "bug" | "feature";
  title: string;
  details: string;
}
