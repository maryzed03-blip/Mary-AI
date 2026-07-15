const BROWSER_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  "Accept-Language": "en-US,en;q=0.9",
};

// Whisper's API limit is 25MB — stay comfortably under it.
export const MAX_MEDIA_BYTES = 24 * 1024 * 1024;

export async function fetchHtml(
  url: string,
  extraHeaders: Record<string, string> = {},
): Promise<{ html: string; finalUrl: string }> {
  const res = await fetch(url, {
    headers: { ...BROWSER_HEADERS, ...extraHeaders },
    redirect: "follow",
  });
  if (!res.ok) throw new Error(`Αποτυχία ανάκτησης σελίδας (HTTP ${res.status}).`);
  return { html: await res.text(), finalUrl: res.url };
}

export async function downloadBinary(url: string, referer: string): Promise<Buffer> {
  const res = await fetch(url, { headers: { ...BROWSER_HEADERS, Referer: referer } });
  if (!res.ok) throw new Error(`Αποτυχία λήψης βίντεο (HTTP ${res.status}).`);
  const arrBuf = await res.arrayBuffer();
  if (arrBuf.byteLength > MAX_MEDIA_BYTES) {
    throw new Error("Το βίντεο είναι πολύ μεγάλο για μεταγραφή (όριο ~25MB).");
  }
  return Buffer.from(arrBuf);
}

export function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}
