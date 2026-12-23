import { EmptyList } from "@/components/shared/list-state";
import { EyeOff, Inbox } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { api, AUTH_CHANGED } from "@/lib/api";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

interface Item {
  share_id: string;
  owner_name: string;
  title?: string | null;
  summary?: string;
  work_date?: string;
}

export default function ReceivedSection() {
  const [lists, setLists] = useState<{ visible: Item[]; hidden: Item[] }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);

  const load = useCallback((mutation?: (signal: AbortSignal) => Promise<unknown>) => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    const url = "/shares/received?kind=summary";
    const options = { signal, cache: "no-store" } as const;
    const fetchLists = () => Promise.all([
      api<Item[]>(url, options),
      api<Item[]>(url + "&hidden=true", options),
    ]);
    const response = mutation ? mutation(signal).then(fetchLists) : fetchLists();
    void response.then(([visible, hidden]) => {
      if (!signal.aborted) setLists({ visible, hidden });
    }).catch(() => {
      if (!signal.aborted) {
        setLists(undefined);
        setError(mutation ? "공유 항목을 변경하지 못했어요." : "공유 목록을 불러오지 못했어요.");
      }
    }).finally(() => {
      if (!signal.aborted) {
        request.current = null;
        setBusy(false);
      }
    });
  }, []);

  function run(mutation?: (signal: AbortSignal) => Promise<unknown>) {
    if (request.current) return;
    setBusy(true);
    setError("");
    void load(mutation);
  }

  useEffect(() => {
    function reload() {
      request.current?.abort();
      request.current = null;
      setLists(undefined);
      setBusy(true);
      setError("");
      void load();
    }
    void load();
    window.addEventListener(AUTH_CHANGED, reload);
    return () => {
      request.current?.abort();
      request.current = null;
      window.removeEventListener(AUTH_CHANGED, reload);
    };
  }, [load]);

  const title = "공유받은 업무";
  if (error) return <div className="wm-settings"><Alert variant="destructive" className="grid gap-2">
    {error}
    <Button type="button" variant="outline" className="justify-self-start" onClick={() => void run()}>다시 시도</Button>
  </Alert></div>;
  if (!lists || (!lists.visible.length && !lists.hidden.length)) return null;

  function row(item: Item, hidden: boolean) {
    return <article key={item.share_id} className="grid min-w-0 items-start gap-3 border-t py-4 sm:grid-cols-[minmax(0,1fr)_auto]">
      <div className="grid min-w-0 gap-1.5 [overflow-wrap:anywhere]">
        <p className="flex flex-wrap gap-x-3 text-st11 text-muted-foreground">
          <span>{item.owner_name}</span>
          {item.work_date && <time dateTime={item.work_date}>{item.work_date}</time>}
        </p>
        {item.title && <h4 className="text-t6 font-semibold">{item.title}</h4>}
        <p className="whitespace-pre-wrap text-st11 text-body">{item.summary || "내용이 없어요."}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={() => void run(signal =>
          api("/shares/" + encodeURIComponent(item.share_id) + "/hidden", {
            method: "PATCH", signal, body: JSON.stringify({ hidden: !hidden }),
          }))}>{hidden ? "다시 보기" : "숨기기"}</Button>
      </div>
    </article>;
  }

  return <section aria-label={title} className="wm-settings grid min-w-0 gap-3 border-t py-4">
    <Tabs defaultValue="received" className="min-w-0">
      <TabsList variant="line" aria-label={title}>
        <TabsTrigger value="received">받은 업무 {lists.visible.length}</TabsTrigger>
        <TabsTrigger value="hidden">숨긴 항목 {lists.hidden.length}</TabsTrigger>
      </TabsList>
      <TabsContent value="received" className="min-w-0">
        {lists.visible.length ? lists.visible.map(item => row(item, false)) :
          <EmptyList icon={Inbox} message="표시할 공유 항목이 없어요." />}
      </TabsContent>
      <TabsContent value="hidden" className="min-w-0">
        {lists.hidden.length ? lists.hidden.map(item => row(item, true)) :
          <EmptyList icon={EyeOff} message="숨긴 항목이 없어요." />}
      </TabsContent>
    </Tabs>
  </section>;
}
