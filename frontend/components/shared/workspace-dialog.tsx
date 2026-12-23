import { useRef, type ReactNode, type RefObject } from "react";
import { X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

// Mounted only while open. Form drafts belong to the screen, not the portal.
export function WorkspaceDialog({ title, children, close, busy, returnTo }: {
  title: string;
  children: ReactNode;
  close: () => void;
  busy?: boolean;
  returnTo?: RefObject<HTMLButtonElement | null>;
}) {
  const opener = useRef<HTMLElement | null>(null);
  return <Dialog open onOpenChange={open => { if (!open && !busy) close(); }}>
    <DialogContent showCloseButton={false} aria-describedby={undefined}
      className="flex min-w-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-xl"
      onOpenAutoFocus={event => {
        const active = document.activeElement;
        opener.current = active instanceof HTMLElement ? active : null;
        const input = (event.target as HTMLElement).querySelector<HTMLElement>("[data-initial-focus]");
        if (input) {
          event.preventDefault();
          input.focus({ preventScroll: true });
        }
      }}
      onCloseAutoFocus={event => {
        event.preventDefault();
        const trigger = returnTo?.current ?? opener.current;
        if (trigger?.isConnected) trigger.focus({ preventScroll: true });
      }}
      onEscapeKeyDown={event => { if (busy || event.isComposing) event.preventDefault(); }}
      onInteractOutside={event => { if (busy) event.preventDefault(); }}>
      <DialogHeader className="flex-row items-center justify-between gap-3 border-b px-5 py-4 sm:px-6">
        <DialogTitle className="text-t4 font-bold">{title}</DialogTitle>
        <DialogClose asChild>
          <Button type="button" size="icon" variant="ghost" disabled={busy} aria-label={title + " 닫기"}>
            <X aria-hidden="true" />
          </Button>
        </DialogClose>
      </DialogHeader>
      <div className="min-h-0 min-w-0 overflow-y-auto overscroll-contain px-5 py-5 sm:px-6">{children}</div>
    </DialogContent>
  </Dialog>;
}
