"use client";

import { cn } from "@/lib/utils";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

export function ViewFilter<Value extends string>({ label, value, choices, disabled, className, onValueChange }: {
  label: string;
  value: Value;
  choices: ReadonlyArray<readonly [Value, string]>;
  disabled?: boolean;
  className?: string;
  onValueChange: (value: Value) => void;
}) {
  return (
    <ToggleGroup type="single" aria-label={label} value={value} disabled={disabled}
      spacing={1} className={cn("w-full flex-wrap sm:w-fit", className)}
      onValueChange={next => {
        const choice = choices.find(([key]) => key === next);
        if (choice && next !== value) onValueChange(choice[0]);
      }}>
      {choices.map(([key, title]) => (
        <ToggleGroupItem key={key} value={key} className="min-h-10 flex-1 sm:flex-initial">{title}</ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
