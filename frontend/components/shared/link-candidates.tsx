import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";

export function LinkCandidates({ label, items, selected, onSelect, disabled }: {
  label: string;
  items: { id: string; name: string }[];
  selected: string;
  onSelect: (id: string) => void;
  disabled: boolean;
}) {
  return <Command label={label} vimBindings={false} className="min-w-0 border bg-background">
    <CommandInput data-initial-focus placeholder={label} onValueChange={() => onSelect("")} disabled={disabled} />
    <CommandList label="연결 후보" className="max-h-[min(14rem,28dvh)] overscroll-contain">
      <CommandEmpty>검색 결과가 없어요.</CommandEmpty>
      {items.map(({ id, name }) => <CommandItem key={id} value={id} keywords={[name]}
        data-checked={id === selected} disabled={disabled}
        className="min-h-11 whitespace-normal" onSelect={() => onSelect(id)}>
        <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
      </CommandItem>)}
    </CommandList>
  </Command>;
}

export function LinkActions({ selection, busy, cancel, confirm }: {
  selection?: string; busy: boolean; cancel: () => void; confirm: () => void;
}) {
  return <div className="flex min-w-0 flex-wrap items-center justify-end gap-2 border-t pt-3">
    {selection && <p role="status" className="mr-auto min-w-0 text-st11 text-body [overflow-wrap:anywhere]">선택: {selection}</p>}
    <Button type="button" variant="outline" disabled={busy} onClick={cancel}>취소</Button>
    <Button type="button" disabled={busy || !selection} aria-busy={busy} onClick={confirm}>연결</Button>
  </div>;
}
