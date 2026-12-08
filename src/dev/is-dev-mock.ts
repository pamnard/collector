/**
 * DevMock is for unit/RTL tests only. Product UI runs inside Tauri against
 * the supervised domain host.
 */
export function isDevMock(): boolean {
  if (import.meta.env.VITE_DEV_MOCK === "0") {
    return false;
  }
  if (import.meta.env.VITE_DEV_MOCK === "1") {
    return true;
  }
  // Vitest / jsdom unit tests run under Vite MODE=test without a live host.
  return import.meta.env.MODE === "test";
}
