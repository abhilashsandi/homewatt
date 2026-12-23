"use client";

import { Select } from "radix-ui";
import type { WeekRange } from "@/lib/report/types";
import { weekLabel } from "./format";

type Props = { weeks: WeekRange[]; value: string; onChange: (start: string) => void };

export function WeekPicker({ weeks, value, onChange }: Props) {
  return (
    <Select.Root value={value} onValueChange={onChange}>
      <Select.Trigger aria-label="Week" className="inline-flex h-10 items-center gap-2 rounded-md border border-rule bg-paper px-3 text-sm hover:bg-panel">
        <Select.Value />
        <Select.Icon aria-hidden className="text-muted">▾</Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content position="popper" sideOffset={4} className="z-10 max-h-80 overflow-hidden rounded-md border border-rule bg-paper shadow-lg">
          <Select.Viewport className="p-1">
            {weeks.map((week) => (
              <Select.Item key={week.start} value={week.start} className="cursor-default rounded px-3 py-2 text-sm data-highlighted:bg-accent data-highlighted:text-paper data-highlighted:outline-hidden">
                <Select.ItemText>{weekLabel(week)}</Select.ItemText>
              </Select.Item>
            ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}
