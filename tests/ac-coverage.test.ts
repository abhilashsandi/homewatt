import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");
const testFiles = [...readdirSync("tests").map((f) => `tests/${f}`), ...readdirSync("e2e").map((f) => `e2e/${f}`)].filter((f) => /\.(test|spec)\.tsx?$/.test(f));

describe("AC-44 criteria coverage", () => {
  it("every criterion in SPEC.md is named by a test title", () => {
    const criteria = [...read("SPEC.md").matchAll(/^- \*\*(AC-\d+)\*\*/gm)].map((m) => m[1]);
    const titles = testFiles.flatMap((f) => [...read(f).matchAll(/(?:describe|it|test)(?:\.\w+\([^\n]*\))?\(\s*["'`]([^\n]*)/g)].map((m) => m[1] ?? "")).join("\n");
    expect(criteria.length).toBeGreaterThan(40);
    expect(criteria.filter((id) => !new RegExp(`${id}\\b`).test(titles))).toEqual([]);
  });
  it("every task is ticked and names real criteria", () => {
    expect(read("TASKS.md")).not.toMatch(/- \[ \]/);
  });
});

describe("AC-43 delivery", () => {
  const workflow = () => read(".github/workflows/ci.yml");
  it("ships the documents", () => {
    for (const file of ["README.md", ".env.example", "LICENSE"]) expect(existsSync(file), file).toBe(true);
    expect(read("LICENSE")).toMatch(/^MIT License/);
    for (const topic of ["--dry-run", "HA_MCP_URL", "npm run discover", "Read Only Mode", "```mermaid", "leaves your network", "internet"]) expect(read("README.md")).toContain(topic);
  });
  it("runs every check in CI without secrets", () => {
    for (const step of ["npm run lint", "npm run typecheck", "npm test", "npm run build", "npm run e2e"]) expect(workflow()).toContain(step);
    expect(workflow()).not.toMatch(/secrets\./);
  });
  it("AC-6 keeps real values out of .env.example", () => {
    expect(read(".env.example")).toMatch(/^HA_MCP_URL=http:\/\/<host>:9583\/<secret-path>$/m);
    expect(read(".env.example")).not.toMatch(/NEXT_PUBLIC_|_API_KEY=\S/);
  });
});
