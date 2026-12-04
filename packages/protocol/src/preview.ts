import { type Static, Type } from "typebox";

export const PreviewLogLevelSchema = Type.Union([
  Type.Literal("log"),
  Type.Literal("warn"),
  Type.Literal("error"),
  Type.Literal("network"),
]);
export type PreviewLogLevel = Static<typeof PreviewLogLevelSchema>;

export const PreviewLogEntrySchema = Type.Object({
  id: Type.String({ minLength: 1 }),
  timestamp: Type.Number(),
  level: PreviewLogLevelSchema,
  message: Type.String(),
  source: Type.Optional(Type.String()),
  lineNumber: Type.Optional(Type.Integer({ minimum: 0 })),
  stack: Type.Optional(Type.String()),
});
export type PreviewLogEntry = Static<typeof PreviewLogEntrySchema>;

export const PreviewBoundsSchema = Type.Object({
  x: Type.Integer({ minimum: 0 }),
  y: Type.Integer({ minimum: 0 }),
  width: Type.Integer({ minimum: 0 }),
  height: Type.Integer({ minimum: 0 }),
  visible: Type.Boolean(),
});
export type PreviewBounds = Static<typeof PreviewBoundsSchema>;

export const PreviewNavigateRequestSchema = Type.Object({
  url: Type.String({ minLength: 1 }),
});
export type PreviewNavigateRequest = Static<typeof PreviewNavigateRequestSchema>;

export const PreviewStateSnapshotSchema = Type.Object({
  open: Type.Boolean(),
  url: Type.String(),
  loading: Type.Boolean(),
  title: Type.String(),
  loadError: Type.Union([Type.String(), Type.Null()]),
  logs: Type.Array(PreviewLogEntrySchema),
  errorCount: Type.Integer({ minimum: 0 }),
});
export type PreviewStateSnapshot = Static<typeof PreviewStateSnapshotSchema>;

/** Format captured preview console/network errors into a concise debugging prompt for the AI agent. */
export function buildPreviewErrorPrompt(snapshot: PreviewStateSnapshot): string {
  const errorEntries = snapshot.logs.filter(
    (entry) => entry.level === "error" || entry.level === "network" || entry.level === "warn",
  );
  const recent = (errorEntries.length > 0 ? errorEntries : snapshot.logs).slice(-15);
  const lines = recent.map((entry) => {
    const loc =
      entry.source && entry.lineNumber
        ? ` (${entry.source}:${entry.lineNumber})`
        : entry.source
          ? ` (${entry.source})`
          : "";
    return `- [${entry.level.toUpperCase()}] ${entry.message}${loc}`;
  });
  const sections: string[] = [
    `Fix the runtime errors captured in Live Preview (${snapshot.url || "about:blank"}):`,
  ];
  if (snapshot.loadError) {
    sections.push(`Load failure: ${snapshot.loadError}`);
  }
  if (lines.length > 0) {
    sections.push(`Captured console / network logs:\n${lines.join("\n")}`);
  }
  sections.push(
    "Inspect the relevant source files, fix the root cause cleanly, and verify there are no remaining TypeScript or runtime errors.",
  );
  return sections.join("\n\n");
}
