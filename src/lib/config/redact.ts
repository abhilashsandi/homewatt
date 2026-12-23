export type Redactor = (text: string) => string;

/** Removes each secret, and for URLs also the host and path, in plain and URL-encoded form. */
export function createRedactor(secrets: (string | undefined)[]): Redactor {
  const parts = new Set<string>();
  for (const secret of secrets) {
    if (!secret) continue;
    const pieces = [secret];
    if (URL.canParse(secret)) {
      const url = new URL(secret);
      // Skip bare host names and short path parts: they may be ordinary words, such as "homeassistant".
      const words = [url.hostname, ...url.pathname.split("/")].filter((w) => w.length >= 8 && /[^a-z]/i.test(w));
      pieces.push(url.href, url.host, url.pathname, ...words, url.search.slice(1), url.username, url.password);
    }
    for (const piece of pieces) {
      if (piece.length < 4) continue;
      parts.add(piece);
      parts.add(encodeURIComponent(piece));
    }
  }
  // Longest first, so a full URL is replaced before its pieces.
  const ordered = [...parts].sort((a, b) => b.length - a.length);
  return (text) => ordered.reduce((out, part) => out.replaceAll(part, "[redacted]"), text);
}
