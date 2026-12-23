import { useState, type FormEvent, type ReactNode } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { WorkspaceDialog } from "@/components/shared/workspace-dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { useAction } from "@/features/organization/hooks/use-management";

export function Feedback({ value }: { value: ReturnType<typeof useAction>["feedback"] }) {
  if (!value) return null;
  return value.error
    ? <Alert variant="destructive">{value.message}</Alert>
    : <p role="status" className="text-st11 text-body">{value.message}</p>;
}

export function Resource<T>({ query, children }: { query: UseQueryResult<T>; children: (data: T) => ReactNode }) {
  if (query.isPending) return <p role="status" className="text-st11 text-body">불러오는 중이에요.</p>;
  if (query.isError) {
    return (
      <Alert variant="destructive" className="flex flex-wrap items-center justify-between gap-2">
        불러오지 못했어요. <Button type="button" variant="outline" size="lg" onClick={() => void query.refetch()}>다시 시도</Button>
      </Alert>
    );
  }
  return <>{children(query.data)}</>;
}

export function EntryForm({ id, label, button, maxLength, submit, success, dialogTitle, children, onClose }: {
  id: string; label: string; button: string; maxLength: number;
  submit: (value: string) => Promise<void>; success: string;
  dialogTitle?: string; children?: (close: () => void) => ReactNode; onClose?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const { busy, feedback, run, clearFeedback } = useAction();

  function close() {
    setOpen(false);
    setValue("");
    onClose?.();
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!value.trim()) return;
    void run(async () => {
      await submit(value.trim());
      setValue("");
      if (dialogTitle && !children) setOpen(false);
    }, success);
  }

  const form = (
    <form className="grid min-w-0 gap-3" onSubmit={save} aria-busy={busy}>
      <FieldGroup className="gap-3">
        <Field>
          <FieldLabel htmlFor={id}>{label}</FieldLabel>
          <Input id={id} data-initial-focus={dialogTitle ? true : undefined} value={value}
            onChange={(event) => setValue(event.target.value)} maxLength={maxLength}
            autoComplete="off" spellCheck={false} required disabled={busy} />
        </Field>
        <div className="flex justify-end border-t border-line pt-3">
          <Button type="submit" disabled={busy || !value.trim()} aria-busy={busy}>{button}</Button>
        </div>
      </FieldGroup>
      <Feedback value={open || !dialogTitle ? feedback : undefined} />
    </form>
  );
  if (!dialogTitle) return form;
  return <>
    <Button type="button" variant="outline" className="justify-self-start" aria-haspopup="dialog"
      onClick={() => { clearFeedback(); setOpen(true); }}>{dialogTitle}</Button>
    {open && <WorkspaceDialog title={dialogTitle} busy={busy} close={close}>
      <div className="grid min-w-0 gap-4">{form}{children?.(close)}</div>
    </WorkspaceDialog>}
  </>;
}

export function Section({ title, description, actions, children }: {
  title: string; description: string; actions?: ReactNode; children: ReactNode;
}) {
  return (
    <section aria-label={title} className="mb-6 grid min-w-0 gap-4">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-3">
        <div className="grid min-w-0 gap-1">
          <h2 className="text-t4 font-semibold">{title}</h2>
          <p className="text-st11 text-body">{description}</p>
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </header>
      {children}
    </section>
  );
}
