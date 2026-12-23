"use client";

import { Collapsible } from "radix-ui";
import { useState } from "react";
import type { NarrativeView } from "@/lib/report/types";

const button = "inline-flex h-9 items-center rounded-md border border-rule px-3 text-sm hover:bg-panel";

function CopyButton({ text }: { text: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState("failed");
    }
    setTimeout(() => setState("idle"), 2500);
  };
  return (
    <>
      <button type="button" onClick={copy} className={button}>
        Copy YAML
      </button>
      <span role="status" className="text-sm text-muted">
        {state === "copied" ? "Copied" : state === "failed" ? "Copying failed. Select the text instead." : ""}
      </span>
    </>
  );
}

export function Suggestions({ items }: { items: NarrativeView["suggestions"] }) {
  if (!items.length) return <p className="text-muted">Nothing to suggest this week.</p>;
  return (
    <ul className="grid gap-6">
      {items.map((s) => (
        <li key={s.title}>
          <h3 className="font-medium">{s.title}</h3>
          <p className="mt-1 max-w-prose text-muted">{s.why}</p>
          <Collapsible.Root className="mt-3">
            <div className="flex flex-wrap items-center gap-3">
              <Collapsible.Trigger className={`${button} group`}>
                <span className="group-data-[state=open]:hidden">Show YAML</span>
                <span className="hidden group-data-[state=open]:inline">Hide YAML</span>
              </Collapsible.Trigger>
              <CopyButton text={s.yaml} />
            </div>
            <Collapsible.Content>
              {/* Scrollable, so it must be reachable by keyboard. */}
              <pre tabIndex={0} aria-label={`YAML for ${s.title}`} className="mt-3 overflow-x-auto rounded-md bg-panel p-4 font-mono text-sm">
                {s.yaml}
              </pre>
            </Collapsible.Content>
          </Collapsible.Root>
        </li>
      ))}
    </ul>
  );
}
