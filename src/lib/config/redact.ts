export type Redactor = (text: string) => string;

/** Removes each secret, and for URLs also the host and path, in plain and URL-encoded form. */
export function createRedactor(secrets: (string | undefined)[]): Redactor {
  const parts = new Set<string>();
  for (const secret of secrets) {
    if (!secret) continue;
    const pieces = [secret];
    if (URL.canParse(secret)) {
      const url = new URL(secret);
      pieces.push(url.href, url.host, url.hostname, url.pathname, ...url.pathname.split("/"), url.search.slice(1), url.username, url.password);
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
