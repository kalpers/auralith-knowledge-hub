import { formatLogLine } from "@/infrastructure/logging/logger";

/**
 * Hocuspocus prints errors to the console itself, and an error's text can hold page content. This
 * writes each as one log line without its text. The logger's own lines pass through unchanged.
 */
export function makeConsoleSafe(): void {
  const write = console.error.bind(console);
  const safe = (...values: unknown[]) => {
    const [first] = values;
    if (values.length === 1 && typeof first === "string" && first.startsWith('{"time":')) {
      write(first);
      return;
    }
    const error = values.find((value) => value instanceof Error);
    write(formatLogLine("error", "Collaboration library message", { error }));
  };
  console.error = safe;
  console.warn = safe;
}
