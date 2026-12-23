import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { findLeaks, privateTerms, trackedFiles } from "../scripts/privacy";

const LOCAL = "homewatt.config.local.json";

describe("AC-2 private config never reaches a tracked file", () => {
  const terms = privateTerms({
    devices: [
      {
        label: "Kiln",
        entityId: "sensor.demo_shed_kiln_kwh",
        previous: [{ entityId: "sensor.demo_old_kiln" }],
        gaps: [{ note: "Moved the kiln outside" }],
      },
    ],
  });
  const leaks = (text: string) => findLeaks(terms, [{ path: "x.md", text }]).map((l) => l.kind);

  it("finds current and previous entity IDs, even split from their domain", () => {
    expect(leaks("id: SENSOR.demo_shed_kiln_kwh")).toContain("entity ID");
    expect(leaks("sensor.demo_old_kiln")).toContain("entity ID");
    expect(leaks("`demo_shed_kiln_kwh`")).toContain("entity ID");
  });
  it("finds labels as whole words and notes in any case", () => {
    expect(leaks("the kiln ran")).toEqual(["label"]);
    expect(leaks("the kilns ran")).toEqual([]);
    expect(leaks("moved the kiln OUTSIDE")).toContain("note");
  });
  it("does not echo the private value in what it reports", () => {
    expect(JSON.stringify(findLeaks(terms, [{ path: "x.md", text: "kiln" }]))).not.toMatch(/kiln/i);
  });

  it.skipIf(!existsSync(LOCAL))("the repository is clean", () => {
    const found = findLeaks(privateTerms(JSON.parse(readFileSync(LOCAL, "utf8"))), trackedFiles());
    expect(found, "private config text found in tracked files (reword the file, never this test)").toEqual([]);
  });
});
