import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { WorkspaceTarget } from "@/lib/workspace-item";

const labels = { task: "할 일", issue: "이슈", summary: "업무일지", goal: "목표" };

export function WorkDetailDialog({ target, close, opener, fallback, children }: {
  target: WorkspaceTarget; close: () => void; children: ReactNode;
  opener: RefObject<HTMLElement | null>; fallback: RefObject<HTMLHeadingElement | null>;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  const key = target.kind + ":" + target.id;
  useEffect(() => { title.current?.focus({ preventScroll: true }); }, [key]);

  return <Dialog open onOpenChange={open => { if (!open) close(); }}>
    <DialogContent aria-describedby={undefined} showCloseButton={false}
      className="flex min-w-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
      onEscapeKeyDown={event => { if (event.isComposing || event.keyCode === 229) event.preventDefault(); }}
      onOpenAutoFocus={event => { event.preventDefault(); title.current?.focus({ preventScroll: true }); }}
      onCloseAutoFocus={event => {
        event.preventDefault();
        const trigger = opener.current;
        if (trigger?.isConnected) trigger.focus({ preventScroll: true });
        if (!trigger || document.activeElement !== trigger) fallback.current?.focus({ preventScroll: true });
      }}>
      <header className="flex min-h-14 items-center justify-between gap-3 border-b pl-5 pr-3 sm:pl-6">
        <DialogTitle ref={title} tabIndex={-1} className="text-st10 font-semibold outline-none">
          {labels[target.kind]} 상세
        </DialogTitle>
        <DialogClose asChild>
          <Button size="icon" variant="ghost" className="size-10" aria-label="상세 닫기"><X aria-hidden /></Button>
        </DialogClose>
      </header>
      <ScrollArea key={key} className="min-h-0 [&_[data-slot=scroll-area-viewport]]:max-h-[calc(90dvh-4rem)]">
        <div className="min-w-0 p-5 sm:p-6">{children}</div>
      </ScrollArea>
    </DialogContent>
  </Dialog>;
}
