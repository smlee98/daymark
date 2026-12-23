import { useRef, useState } from "react";
import type { ApiError } from "@/lib/api";

export function useAction() {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; error?: boolean }>();
  async function run(action: () => Promise<void>, message: string) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setFeedback(undefined);
    try {
      await action();
      setFeedback({ message });
    } catch (cause) {
      const error = cause as ApiError;
      setFeedback({
        error: true,
        message: error.status && error.status < 500 && error.status !== 422
          ? error.message : "변경하지 못했어요. 입력값과 연결 상태를 확인하고 다시 시도해 주세요.",
      });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { busy, feedback, run, clearFeedback: () => setFeedback(undefined) };
}
