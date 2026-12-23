// Looks for text from the private home config in tracked files, or in the whole history.
// Run `npx tsx scripts/privacy.ts` to scan files and every commit.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { z } from "zod";

const loose = z.object({
  devices: z.array(
    z.object({
      label: z.string().optional(),
      entityId: z.string().optional(),
      previous: z.array(z.object({ entityId: z.string() })).default([]),
      gaps: z.array(z.object({ note: z.string().optional() })).default([]),
    }),
  ),
});

type Term = { kind: "entity ID" | "label" | "note"; device: number; pattern: RegExp };
type Leak = { path: string; kind: Term["kind"]; device: number };

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const anywhere = (s: string) => new RegExp(escape(s), "i");
const wholeWord = (s: string) => new RegExp(`(?<![\\p{L}\\p{N}_])${escape(s)}(?![\\p{L}\\p{N}_])`, "iu");

export function privateTerms(config: unknown): Term[] {
  return loose.parse(config).devices.flatMap((d, device) => {
    const ids = [d.entityId, ...d.previous.map((p) => p.entityId)].filter((v) => v !== undefined);
    return [
      ...ids.flatMap((id) => [anywhere(id), wholeWord(id.split(".").at(-1) ?? id)].map((pattern) => ({ kind: "entity ID" as const, device, pattern }))),
      ...(d.label ? [{ kind: "label" as const, device, pattern: wholeWord(d.label) }] : []),
      ...d.gaps.flatMap((g) => (g.note ? [{ kind: "note" as const, device, pattern: anywhere(g.note) }] : [])),
    ];
  });
}

/** Reports where and what kind, by device number, so the report itself leaks nothing. */
export function findLeaks(terms: Term[], files: { path: string; text: string }[]): Leak[] {
  return files.flatMap(({ path, text }) =>
    terms.filter((t) => t.pattern.test(`${path}\n${text}`)).map(({ kind, device }) => ({ path, kind, device })),
  );
}

const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 29 });

export const trackedFiles = () =>
  git("ls-files", "--cached", "--others", "--exclude-standard", "-z")
    .split("\0")
    .filter((path) => path && existsSync(path))
    .map((path) => ({ path, text: readFileSync(path, "utf8") }));

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const terms = privateTerms(JSON.parse(readFileSync("homewatt.config.local.json", "utf8")));
  const commits = git("rev-list", "--all").trim().split("\n");
  const history = commits.map((c) => ({ path: c.slice(0, 7), text: git("show", "--text", "--format=%B", c) }));
  const leaks = findLeaks(terms, [...trackedFiles(), ...history]);
  console.log(leaks.length ? leaks : `Clean: ${terms.length} private terms, ${commits.length} commits checked.`);
  process.exitCode = leaks.length ? 1 : 0;
}
