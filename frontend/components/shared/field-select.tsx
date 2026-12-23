"use client";

import { useState, type ComponentProps, type ReactNode } from "react";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

// Radix reserves "" for clearing the selection. A selectable "none" is a
// separate choice for optional fields such as assignee and milestone.
function encode(value: string) {
  return value === "" ? "__none__" : "value:" + value;
}

export function Choice({ value, children, disabled }: {
  value: string | number; children: ReactNode; disabled?: boolean;
}) {
  const raw = String(value);
  return <SelectItem value={encode(raw)} data-value={raw || "__none__"} disabled={disabled}>
    {children}
  </SelectItem>;
}

type FieldSelectProps = Omit<ComponentProps<typeof SelectTrigger>, "value" | "onChange" | "defaultValue"> & {
  value?: string | number;
  defaultValue?: string;
  onValueChange: (value: string) => void;
  required?: boolean;
  placeholder?: ReactNode;
};

export function FieldSelect({
  name, value, defaultValue = "", onValueChange, disabled, required, children, placeholder,
  className, ...trigger
}: FieldSelectProps) {
  const [local, setLocal] = useState(defaultValue);
  const raw = String(value ?? local);
  return (
    <Select value={raw === "" && placeholder != null ? "" : encode(raw)}
      disabled={disabled} required={required}
      onValueChange={key => {
        const next = key === "__none__" ? "" : key.slice("value:".length);
        if (value === undefined) setLocal(next);
        onValueChange(next);
      }}>
      <SelectTrigger className={cn("w-full min-w-0", className)} data-selected-value={raw} {...trigger}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent position="popper" onKeyDown={event => {
        // Radix already selected the option. Do not also click a newly focused dialog button.
        if (event.key === "Enter") event.preventDefault();
      }}>
        <SelectGroup>{children}</SelectGroup>
      </SelectContent>
      {name && <input type="hidden" name={name} value={raw} disabled={disabled} />}
    </Select>
  );
}
