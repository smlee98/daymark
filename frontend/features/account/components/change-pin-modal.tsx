import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useId, useRef, useState, type FormEvent, type RefObject } from "react";

import { api, getJwt, saveJwt, type ApiError } from "@/lib/api";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";

export default function ChangePinModal({ onClose, menuTrigger }: {
  onClose: () => void;
  menuTrigger: RefObject<HTMLButtonElement | null>;
}) {
  const opener = useRef<HTMLElement | null>(null);
  const id = useId();
  const [oldPin, setOldPin] = useState("");
  const [newPin, setNewPin] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const session = useRef(getJwt());

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || done) return;
    if (!session.current || getJwt() !== session.current) {
      setError("로그인 정보가 바뀌었어요. 다시 로그인한 뒤 시도하세요.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await api<{ access_token: string }>("/auth/change-pin", {
        method: "POST", body: JSON.stringify({ old_pin: oldPin, new_pin: newPin }),
      });
      if (!result.access_token || session.current !== getJwt()) {
        setError("로그인 정보를 확인할 수 없어요. 다시 로그인해 주세요.");
        return;
      }
      saveJwt(result.access_token);
      setDone(true);
    } catch (ex) {
      setError((ex as ApiError).status === 429
        ? "요청이 너무 많아요. 잠시 후 다시 시도해 주세요."
        : "PIN을 변경하지 못했어요. 현재 PIN과 연결 상태를 확인하세요.");
    } finally {
      setBusy(false);
      setOldPin("");
      setNewPin("");
    }
  }

  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
    <DialogContent showCloseButton={false} className="sm:max-w-sm"
      onOpenAutoFocus={() => { opener.current = document.activeElement as HTMLElement | null; }}
      onCloseAutoFocus={event => {
        event.preventDefault();
        // Changing breakpoints while this dialog is open remounts the navigation.
        const target = opener.current?.isConnected ? opener.current : menuTrigger.current;
        target?.focus({ preventScroll: true });
      }}>
      <DialogHeader>
        <DialogTitle>PIN 변경</DialogTitle>
        <DialogDescription>현재 PIN을 확인한 뒤 새 PIN을 설정하세요.</DialogDescription>
      </DialogHeader>
      {done ? <>
        <p role="status">PIN이 변경되었습니다.</p>
        <Button type="button" onClick={onClose}>닫기</Button>
      </> : <form className="grid min-w-0 gap-4" onSubmit={submit}>
        {error && <Alert variant="destructive">{error}</Alert>}
        <FieldGroup className="gap-4">
          <Field>
            <FieldLabel htmlFor={id+"-old"}>현재 PIN</FieldLabel>
            <Input id={id+"-old"} type="password" inputMode="numeric" autoComplete="current-password"
              required maxLength={6} pattern="[0-9]{6}" disabled={busy} value={oldPin}
              onChange={event => setOldPin(event.target.value.replace(/\D/g, ""))} />
          </Field>
          <Field>
            <FieldLabel htmlFor={id+"-new"}>새 PIN (숫자 6자리)</FieldLabel>
            <Input id={id+"-new"} type="password" inputMode="numeric" autoComplete="new-password"
              required maxLength={6} pattern="[0-9]{6}" disabled={busy} value={newPin}
              onChange={event => setNewPin(event.target.value.replace(/\D/g, ""))} />
          </Field>
        </FieldGroup>
        <div className="grid grid-cols-2 gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>취소</Button>
          <Button type="submit" aria-busy={busy} disabled={busy || oldPin.length !== 6 || newPin.length !== 6}>변경</Button>
        </div>
      </form>}
    </DialogContent>
  </Dialog>;
}
