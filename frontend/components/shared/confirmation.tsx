"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { AUTH_CHANGED } from "@/lib/api";

type Question = { message: string; trigger: HTMLElement | null };

// Keep each confirmation local to the screen that owns the pending operation.
export function useConfirmation() {
  const [question, setQuestion] = useState<Question | null>(null);
  const pending = useRef<((accepted: boolean) => void) | null>(null);

  const finish = useCallback((accepted: boolean) => {
    const resolve = pending.current;
    if (!resolve) return;
    pending.current = null;
    setQuestion(null);
    resolve(accepted);
  }, []);

  useEffect(() => {
    const cancel = () => finish(false);
    window.addEventListener(AUTH_CHANGED, cancel);
    return () => {
      window.removeEventListener(AUTH_CHANGED, cancel);
      pending.current?.(false);
      pending.current = null;
    };
  }, [finish]);

  const ask = useCallback((message: string) => {
    if (pending.current) return Promise.resolve(false);
    const active = document.activeElement;
    return new Promise<boolean>(resolve => {
      pending.current = resolve;
      setQuestion({ message, trigger: active instanceof HTMLElement ? active : null });
    });
  }, []);

  const dialog = question && (
    <AlertDialog open onOpenChange={open => { if (!open) finish(false); }}>
      <AlertDialogContent onCloseAutoFocus={event => {
        event.preventDefault();
        if (question.trigger?.isConnected) question.trigger.focus({ preventScroll: true });
      }}>
        <AlertDialogHeader>
          <AlertDialogTitle>작업 확인</AlertDialogTitle>
          <AlertDialogDescription className="whitespace-pre-line break-keep text-body [overflow-wrap:anywhere]">
            {question.message}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>취소</AlertDialogCancel>
          <AlertDialogAction onClick={() => finish(true)}>확인</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  return { ask, dialog };
}
