import type { ComponentProps, ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Item, ItemActions, ItemContent, ItemGroup } from "@/components/ui/item";

export function AccountRecordList({ children }: { children: ReactNode }) {
  return <ItemGroup className="min-w-0 gap-0 wm-item-rows border-y border-line">{children}</ItemGroup>;
}

export function AccountRecordRow({ title, metadata, selected, action, ...button }: {
  title: string;
  metadata?: ReactNode;
  selected: boolean;
  action?: ReactNode;
} & Pick<ComponentProps<typeof Button>, "aria-label" | "disabled" | "onClick">) {
  return <Item role="listitem" className="min-w-0 flex-nowrap gap-1 px-0 py-1">
    <ItemContent className="min-w-0">
      <Button type="button" variant={selected ? "secondary" : "ghost"} aria-pressed={selected}
        className="h-auto min-h-14 w-full min-w-0 flex-col items-start gap-1 whitespace-normal px-3 py-2.5 text-left"
        title={title} {...button}>
        <span className="block w-full text-t6 font-semibold leading-snug [overflow-wrap:anywhere]">{title}</span>
        {metadata && <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-st11 font-normal text-body [overflow-wrap:anywhere]">{metadata}</span>}
      </Button>
    </ItemContent>
    {action && <ItemActions className="shrink-0">{action}</ItemActions>}
  </Item>;
}
