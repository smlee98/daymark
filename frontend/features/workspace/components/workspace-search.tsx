import { workKinds } from "@/features/workspace/lib/record";
import { useEffect, useRef, useState, type RefObject } from "react";
import { useQuery } from "@tanstack/react-query";
import { Search, X } from "lucide-react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";
import { roleNames } from "@/features/organization/types";
import { api } from "@/lib/api";
import { workspaceHref, type WorkspaceTarget } from "@/lib/workspace-item";


type SearchResult = {
  items: (WorkspaceTarget & { title: string })[];
  members: { user_id: string; name: string; role: string }[];
};

export function WorkspaceSearch({ base, workspaceName, workspaceId, visit }: {
  visit: (href: string) => void;
  base: string; workspaceName: string; workspaceId: string;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const destination = useRef<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.repeat || event.altKey || event.shiftKey ||
          !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k") return;
      event.preventDefault();
      if (document.querySelector(':is([role="dialog"], [role="alertdialog"], [role="listbox"]):not([data-state="closed"])')) return;
      setOpen(true);
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);

  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild>
      <Button ref={trigger} type="button" variant="ghost" aria-keyshortcuts="Control+k Meta+k"
        aria-label="공간 검색 열기" title="공간 검색"
        className="size-10 gap-2 px-0 transition-colors sm:w-40 sm:justify-start sm:bg-muted sm:px-3 lg:w-64">
        <Search size={16} aria-hidden />
        <span className="hidden sm:inline">공간 검색</span>
        <Kbd aria-hidden className="ml-auto hidden lg:inline-flex">Ctrl / ⌘ K</Kbd>
      </Button>
    </DialogTrigger>
    <DialogContent showCloseButton={false}
      className="top-[min(10dvh,7rem)] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-xl"
      onEscapeKeyDown={event => { if (event.isComposing || event.keyCode === 229) event.preventDefault(); }}
      onOpenAutoFocus={event => {
        if (input.current) {
          event.preventDefault();
          input.current.focus({ preventScroll: true });
        }
      }}
      onCloseAutoFocus={event => {
        event.preventDefault();
        trigger.current?.focus({ preventScroll: true });
        const href = destination.current;
        destination.current = null;
        if (href) visit(href);
      }}>
      <header className="flex min-w-0 items-center justify-between gap-3 border-b px-4 py-2">
        <div className="flex min-w-0 items-baseline gap-3">
          <DialogTitle className="shrink-0 text-base">공간 검색</DialogTitle>
          <DialogDescription className="truncate" title={workspaceName}>{workspaceName}</DialogDescription>
        </div>
        <DialogClose asChild>
          <Button type="button" variant="ghost" size="icon" aria-label="공간 검색 닫기">
            <X aria-hidden />
          </Button>
        </DialogClose>
      </header>
      {open && <SearchResults base={base} input={input} onSelect={item => {
        destination.current = workspaceHref(workspaceId, item);
        setOpen(false);
      }} />}
    </DialogContent>
  </Dialog>;
}

function SearchResults({ base, onSelect, input }: {
  base: string; onSelect: (item: WorkspaceTarget) => void; input: RefObject<HTMLInputElement | null>;
}) {
  const [draft, setDraft] = useState("");
  const [submitted, setSubmitted] = useState("");
  const [composing, setComposing] = useState(false);
  const term = draft.trim();
  const enabled = !!term && !composing && submitted === term;
  const path = base + "/search?" + new URLSearchParams({ q: term });

  useEffect(() => {
    if (!term || composing) return;
    const timer = window.setTimeout(() => setSubmitted(term), 200);
    return () => window.clearTimeout(timer);
  }, [term, composing]);

  const query = useQuery({
    // Track the live term so leaving it also cancels the previous query.
    queryKey: [path], enabled, gcTime: 0, staleTime: 0, refetchOnMount: "always",
    retry: false, queryFn: ({ signal }) => api<SearchResult>(path, { signal, cache: "no-store" }),
  });
  const result = enabled && query.isSuccess && !query.isFetching ? query.data : undefined;
  const failed = enabled && !query.isFetching && query.isError;

  return <Command shouldFilter={false} label="검색어" vimBindings={false} className="min-h-0">
    <div className="p-2">
      <CommandInput ref={input} value={draft} maxLength={100} placeholder="제목, 내용, 구성원 이름"
        onValueChange={setDraft} onCompositionStart={() => setComposing(true)}
        onCompositionEnd={event => {
          setDraft(event.currentTarget.value);
          setComposing(false);
        }} />
    </div>
    <div className="min-h-0 max-h-[min(45dvh,calc(90dvh-10rem))] overflow-y-auto overscroll-contain px-2 pb-2">
      <CommandList label="업무 검색 결과" className="max-h-none overflow-visible">
        {result?.items.length ? <CommandGroup heading="업무">
          {result.items.map(item => <CommandItem key={item.kind + ":" + item.id} value={item.kind + ":" + item.id}
            className="min-h-11 whitespace-normal"
            onSelect={() => onSelect(item)}>
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <span className="text-muted-foreground">{workKinds[item.kind]} · </span>{item.title}
            </span>
          </CommandItem>)}
        </CommandGroup> : result && <CommandEmpty>일치하는 업무가 없어요.</CommandEmpty>}
      </CommandList>
      {result && <>
        <p role="status" className="sr-only">업무 {result.items.length}건 · 구성원 {result.members.length}명</p>
        {!!result.members.length && <section className="border-t px-2 pb-1 pt-2">
          <h3 className="text-t7 font-medium text-muted-foreground">구성원</h3>
          <ul aria-label="구성원 검색 결과" className="mt-1">
            {result.members.map(member => <li key={member.user_id} className="min-w-0 py-2 [overflow-wrap:anywhere]">
              {member.name} · <span className="text-muted-foreground">{roleNames[member.role] ?? member.role}</span>
            </li>)}
          </ul>
        </section>}
      </>}
      {!term && <p className="px-2 py-4 text-muted-foreground">이 공간에서 찾을 업무나 구성원 이름을 입력하세요.</p>}
      {term && !result && !failed && <p role="status" className="px-2 py-4 text-muted-foreground">검색 중…</p>}
      {failed && <Alert variant="destructive" className="flex flex-wrap items-center justify-between gap-2">
        검색 결과를 불러오지 못했어요.
        <Button type="button" variant="outline" size="sm" onClick={() => {
          input.current?.focus({ preventScroll: true });
          void query.refetch();
        }}>다시 시도</Button>
      </Alert>}
    </div>
    <footer aria-hidden className="hidden items-center gap-3 border-t px-4 py-2 text-xs text-muted-foreground sm:flex">
      <span><Kbd>↑</Kbd> <Kbd>↓</Kbd> 이동</span>
      <span><Kbd>Enter</Kbd> 열기</span>
      <span className="ml-auto"><Kbd>Esc</Kbd> 닫기</span>
    </footer>
  </Command>;
}
