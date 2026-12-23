import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { Menu, X } from "lucide-react";
import { Daymark } from "@/components/shared/daymark";
import { Button } from "@/components/ui/button";
import { Sheet, SheetClose, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";

export function MobileNavigation({ title, open, setOpen, destination, dismissNested, children }: {
  title: string;
  open: boolean;
  setOpen: (open: boolean) => void;
  destination: RefObject<HTMLElement | null>;
  dismissNested?: () => void;
  children: ReactNode;
}) {
  // Dismissal returns to the trigger. Selecting a route instead focuses the new content.
  const dismissed = useRef(false);
  useEffect(() => {
    if (!open) return;
    const desktop = window.matchMedia("(min-width: 48rem)");
    const close = () => { if (desktop.matches) setOpen(false); };
    desktop.addEventListener("change", close);
    return () => desktop.removeEventListener("change", close);
  }, [open, setOpen]);

  return <Sheet open={open} onOpenChange={next => {
    // Escape may reach the sheet before a newly focused dialog registers its layer.
    if (!next && dismissNested) {
      dismissNested();
      return;
    }
    dismissed.current = !next;
    setOpen(next);
  }}>
    <SheetTrigger asChild>
      <Button type="button" aria-label="메뉴 열기" variant="ghost" size="icon" className="size-10 shrink-0 md:hidden">
        <Menu aria-hidden className="size-5" />
      </Button>
    </SheetTrigger>
    <SheetContent side="left" aria-describedby={undefined} showCloseButton={false}
      className="wm-settings gap-0 bg-sidebar text-sidebar-foreground data-[side=left]:w-[min(21rem,calc(100vw-2rem))]"
      onCloseAutoFocus={event => {
        if (dismissed.current) return;
        event.preventDefault();
        destination.current?.focus({ preventScroll: true });
      }}>
      <SheetHeader className="flex-row items-center gap-3 border-b py-3">
        <Daymark variant="symbol" />
        <SheetTitle className="text-t5 font-semibold">{title}</SheetTitle>
        <SheetClose asChild>
          <Button type="button" variant="ghost" size="icon" className="ml-auto size-10" aria-label="메뉴 닫기">
            <X aria-hidden />
          </Button>
        </SheetClose>
      </SheetHeader>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">{children}</div>
    </SheetContent>
  </Sheet>;
}
