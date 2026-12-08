/**
 * Startup smoke capture for packaged release smoke.
 * Rust `smoke_mark_ready` writes a marker only when COLLECTOR_SMOKE_DIR is set.
 */

import { invoke, isTauri } from "@tauri-apps/api/core";

const lines: string[] = [];
let active = false;

function record(kind: string, detail: string): void {
  lines.push(`[${new Date().toISOString()}] ${kind}: ${detail}`);
}

function formatErrorDetail(value: unknown): string {
  if (value && typeof value === "object" && "issues" in value) {
    const issues = (value as { issues?: unknown }).issues;
    if (Array.isArray(issues) && issues.length > 0) {
      try {
        return `ZodError ${JSON.stringify(issues)}`;
      } catch {
        return "ZodError (unserializable issues)";
      }
    }
  }
  if (value instanceof Error) {
    return value.message || value.name;
  }
  return String(value);
}

function attachGlobalHandlers(): void {
  window.addEventListener("error", (event) => {
    record(
      "window.error",
      formatErrorDetail(event.error) || event.message || "unknown",
    );
  });

  window.addEventListener("unhandledrejection", (event) => {
    record("unhandledrejection", formatErrorDetail(event.reason));
  });

  const originalError = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    record("console.error", args.map(String).join(" "));
    originalError(...args);
  };
}

export function isStartupSmokeActive(): boolean {
  return active;
}

export async function markSmokeUiReady(detail: {
  width: number;
  height: number;
  selector: string;
}): Promise<void> {
  if (!active || !isTauri()) {
    return;
  }
  await invoke("smoke_mark_ready", {
    detail: JSON.stringify(detail),
  });
}

export async function setupStartupSmokeCapture(): Promise<void> {
  attachGlobalHandlers();
  lines.length = 0;
  // Always try the smoke command in Tauri; Rust no-ops without COLLECTOR_SMOKE_DIR.
  active = isTauri();
}
