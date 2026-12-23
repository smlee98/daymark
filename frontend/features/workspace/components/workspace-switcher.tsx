import { useRef, useState } from "react";
import { Building2, ChevronsUpDown, Plus, UserRound } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { roleNames } from "@/features/organization/types";

export type Workspace = { id: string; name: string; kind: "personal" | "organization"; role: string; has_archive?: boolean };

export function WorkspaceSwitcher({ active, spaces, navigate, join, trigger }: {
  trigger: React.RefObject<HTMLButtonElement | null>; join: () => void;
  active: Workspace;
  spaces: Workspace[];
  navigate: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const nextAction = useRef<"navigate" | "join" | null>(null);
  const Icon = active.kind === "personal" ? UserRound : Building2;
  function choose(id: string) {
    nextAction.current = id !== active.id ? "navigate" : null;
    setOpen(false);
    if (nextAction.current === "navigate") navigate(id);
  }

  return <Popover modal open={open} onOpenChange={next => {
    if (next) nextAction.current = null;
    setOpen(next);
  }}>
    <PopoverTrigger asChild>
      <Button ref={trigger} type="button" variant="ghost" aria-label={"공간 전환: " + active.name}
        className="h-auto min-h-11 min-w-0 max-w-full shrink gap-1 px-1 text-st11 md:max-w-lg md:gap-2 md:px-2 md:text-t6">
        <Icon className="hidden size-4 shrink-0 text-muted-foreground sm:block" aria-hidden />
        <span className="truncate" title={active.name}>{active.name}</span>
        {active.kind === "organization" && <span className="hidden text-t7 font-medium text-muted-foreground lg:inline">{roleNames[active.role] ?? active.role}</span>}
        <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      </Button>
    </PopoverTrigger>
    <PopoverContent aria-label="공간 선택" align="start" collisionPadding={12}
      className="w-80 max-w-[calc(100vw-24px)] p-0"
      onEscapeKeyDown={event => { if (event.isComposing || event.keyCode === 229) event.preventDefault(); }}
      onCloseAutoFocus={event => {
        // Do not stack two modal focus scopes while the popover is animating out.
        if (nextAction.current) event.preventDefault();
        if (nextAction.current === "join") join();
        nextAction.current = null;
      }}>
      <Command label="공간 이름 검색" vimBindings={false} filter={(_, search, keywords) =>
        keywords?.[0]?.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()) ? 1 : 0}>
        <CommandInput placeholder="공간 이름 검색" />
        <CommandList label="전환할 공간"
          className="max-h-[min(20rem,calc(var(--radix-popover-content-available-height)-6rem))] overscroll-contain">
          <CommandEmpty>일치하는 공간이 없어요.</CommandEmpty>
          <CommandGroup heading="내 공간">
            {spaces.map(space => {
              const SpaceIcon = space.kind === "personal" ? UserRound : Building2;
              const current = active.id === space.id;
              return <CommandItem key={space.id} value={space.id} keywords={[space.name]} data-checked={current} onSelect={choose}
                className="min-h-11 gap-3">
                <SpaceIcon className="size-4 shrink-0" aria-hidden />
                <span className="min-w-0 [overflow-wrap:anywhere]">{space.name}</span>
                {current && <span className="sr-only">현재 공간</span>}
              </CommandItem>;
            })}
          </CommandGroup>
        </CommandList>
      </Command>
      <div className="border-t p-1">
        <Button variant="ghost" className="min-h-11 w-full justify-start gap-3" aria-haspopup="dialog"
          onClick={() => { nextAction.current = "join"; setOpen(false); }}>
          <Plus aria-hidden />조직 만들기 및 참여
        </Button>
      </div>
    </PopoverContent>
  </Popover>;
}
