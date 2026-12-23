import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { api, type ApiError } from "@/lib/api";
import { workspaceHref } from "@/lib/workspace-item";
import { isRecordUuid, legacyTabHref, legacyRecordKinds, type LegacyRecordTab } from "@/lib/workspace-navigation";

type LegacyDetail = { title?: string | null; summary?: string; description?: string | null };
type Result = "pending" | "missing" | "error" | LegacyDetail;

export default function LegacyRecordLink({ tab, id, returnSpace, children }: {
  tab: LegacyRecordTab; returnSpace?: string; id: string | null; children: ReactNode;
}) {
  const router = useRouter();
  const [result, setResult] = useState<Result>(id ? "pending" : "missing");

  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    const { signal } = controller;
    const options: RequestInit = { signal, cache: "no-store" };
    const kind = legacyRecordKinds[tab];
    const status = (error: unknown) => (error as ApiError | undefined)?.status;
    async function resolve() {
      try {
        const located = await api<{ workspace_id: string }>("/workspaces/locate/" + kind + "/" + id, options);
        if (signal.aborted) return;
        if (!isRecordUuid(located?.workspace_id) || !id) {
          setResult("error");
          return;
        }
        router.replace(workspaceHref(located.workspace_id, { kind, id }));
      } catch (error) {
        if (signal.aborted) return;
        if (status(error) !== 404) {
          setResult("error");
          return;
        }
        try {
          const record = await api<LegacyDetail>("/" + tab + "/" + id, options);
          if (!signal.aborted) setResult(record && typeof record === "object" ? record : "missing");
        } catch (fallback) {
          if (!signal.aborted) setResult([403, 404].includes(status(fallback) ?? 0) ? "missing" : "error");
        }
      }
    }
    void resolve();
    return () => controller.abort();
  }, [id, router, tab]);

  if (result === "pending") {
    return <p role="status" className="py-4 text-st11 text-body">기록을 열 수 있는 곳을 확인하고 있어요.</p>;
  }
  const shown = typeof result === "object";
  const content = shown ? (tab === "summaries" ? result.summary : result.description) : null;
  return <>
    <section aria-label="기존 기록 링크" className="wm-settings mb-6 grid min-w-0 gap-3 border-b pb-4">
      {shown ? <>
        <h2 className="m-0 break-words text-t4 font-semibold">{result.title || "제목 없는 기록"}</h2>
        {content && <p className="whitespace-pre-wrap break-words text-body">{content}</p>}
      </> : <Alert role="status">{result === "error"
        ? "기록을 확인하지 못했어요. 잠시 후 다시 시도하거나 계정 기록 목록을 확인해 주세요."
        : "이 링크의 기록을 열 수 없어요. 계정 기록 목록을 확인해 주세요."}</Alert>}
      <Button asChild variant="outline" className="justify-self-start">
        <Link href={legacyTabHref(tab, returnSpace)}>계정 기록 목록 보기</Link>
      </Button>
    </section>
    {children}
  </>;
}
