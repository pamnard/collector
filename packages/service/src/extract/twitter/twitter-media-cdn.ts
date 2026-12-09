/** Only CDN hosts — never t.co / x.com photo pages (HTML, not bytes). */
export function isTwitterMediaCdnUrl(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  return host === "pbs.twimg.com" || host.endsWith(".twimg.com");
}
