import type { ReactNode } from "react";
import { ScrollArea } from "@/components/ui/scroll-area";

export function PageScroll({ children }: { children: ReactNode }) {
  return <ScrollArea className="wm-page-scroll">
    <div className="wm-page-flow">{children}</div>
  </ScrollArea>;
}

export function PanelScroll({ children }: { children: ReactNode }) {
  return <ScrollArea className="wm-panel-scroll">{children}</ScrollArea>;
}
