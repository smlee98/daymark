import { Checkbox } from "@/components/ui/checkbox";
import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { ArrowRight, FolderInput } from "lucide-react";

import { EmptyList, ListLoading } from "@/components/shared/list-state";
import { WorkspaceDialog } from "@/components/shared/workspace-dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { ListProblem } from "@/features/workspace/components/list-problem";
import { RelatedRecords } from "@/features/workspace/components/related-records";
import { useSpaceList } from "@/hooks/use-space-list";
import { errorText } from "@/features/workspace/lib/error-text";
import { approvedRecipients, personalReviewBundle, reviewedRecipients, sharedReviewBundle,
  type Reviewed, type ReviewedRecipient, type ReviewHold } from "@/features/workspace/lib/legacy-review";
import { kinds, recordKey } from "@/features/workspace/lib/record";
import { api } from "@/lib/api";

export function LegacyReview({ base, organizationName, refreshRecords }: {
  base: string; organizationName?: string; refreshRecords: () => Promise<void>;
}) {
  const shared = organizationName !== undefined;
  const path = base + (shared ? "/shared-review" : "/review");
  const [selected, setSelected] = useState<Reviewed>();
  const [allowPrivate, setAllowPrivate] = useState(false);
  const [imported, setImported] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const review = useSpaceList<Reviewed>(path);
  const holds = useSpaceList<ReviewHold>(path + "/holds", shared);
  function refresh() {
    return Promise.all([review.refetch(), refreshRecords(), ...(shared ? [holds.refetch()] : [])]);
  }
  const move = useMutation({
    mutationFn: (item: Reviewed) => {
      const recipients = reviewedRecipients(item);
      const grouped = shared ? sharedReviewBundle(item, recipients) : undefined;
      const personalBundle = shared ? undefined : personalReviewBundle(item);
      if (item.blocked || personalBundle === null || (shared && (!recipients.length || grouped === null))) {
        throw new Error("이전할 기록을 확인하지 못했어요.");
      }
      if (grouped?.bundle.some(ref => ref.private) && !allowPrivate) throw new Error("나만 보는 기록의 이전을 확인해 주세요.");
      const payload = grouped ? {
        bundle: grouped.bundle.map(({ kind, id, title, recipients, private: privateRecord }) =>
          ({ kind, id, title, recipients: approvedRecipients(recipients), ...(privateRecord ? { private: true } : {}) })),
        link_ids: grouped.link_ids,
      } : shared ? {
        title: item.title,
        ...(recipients.length > 1
          ? { recipients: approvedRecipients(recipients) }
          : approvedRecipients(recipients)[0]),
      } : personalBundle ?? {};
      return api(path + "/" + item.kind + "/" + item.id, { method: "POST", body: JSON.stringify(payload) });
    },
    onSuccess: async () => {
      await refresh();
      setSelected(undefined);
      setImported(true);
      heading.current?.focus();
    },
  });
  const needsReview = move.error && "status" in move.error && (move.error.status === 404 || move.error.status === 409);
  function cancel() {
    setSelected(undefined);
    move.reset();
  }
  function reloadReview() {
    cancel();
    void refresh();
  }
  const hasHolds = shared && !!holds.data?.length;

  return (
    <section aria-labelledby="review-heading" className="flex min-h-0 min-w-0 flex-col gap-2">
      <h2 ref={heading} tabIndex={-1} id="review-heading" className="flex min-h-10 items-center text-t5 font-semibold outline-none">
        {shared ? "공유 기록 가져오기" : "개인 기록 가져오기"}
      </h2>
      {imported && <p role="status" className="text-st11 text-body">{shared ? "선택한 조직으로 옮겼어요." : "개인 공간으로 옮겼어요."} 계정 기록 목록에는 더 이상 표시되지 않아요.</p>}
      <ScrollArea className="wm-collection">
        {review.isError ? <ListProblem message="검토 목록을 불러오지 못했어요." retry={() => void review.refetch()} /> :
          review.isPending ? <ListLoading>검토 목록을 확인하고 있어요.</ListLoading> :
          review.data.length ? <ul className="m-0 grid min-w-0 list-none divide-y border-y border-line p-0">
            {review.data.map((item) => {
              const name = item.title || "제목 없는 기록";
              const key = recordKey(item);
              const active = selected && recordKey(selected) === key ? selected : undefined;
              const personalBundle = shared ? undefined : personalReviewBundle(active ?? item);
              const bundle = personalBundle?.bundle ?? [];
              const recipients = shared ? reviewedRecipients(active ?? item) : [];
              const grouped = shared ? sharedReviewBundle(active ?? item, recipients) : undefined;
              const mixed = grouped?.bundle.some((ref) => ref.private);
              const blocked = item.blocked || personalBundle === null || (shared && (!recipients.length || grouped === null));
              return <li key={key} className="flex min-w-0 flex-wrap items-center gap-3 py-3">
                <div className="grid min-w-0 flex-[1_1_12rem] gap-1">
                  <p className="text-t7 text-muted-foreground">{kinds[item.kind]}</p>
                  <p className="text-t6 font-semibold [overflow-wrap:anywhere]">{name}</p>
                  {blocked ? <p className="text-st11 text-body">{item.blocked && item.reason || "관련 데이터가 있어 지금은 옮길 수 없어요."}</p>
                    : grouped ? <p className="text-st11 text-body">연결된 공유 기록 {grouped.bundle.length}건</p>
                    : shared && <p className="text-st11 text-body">기존 공유 대상 {recipients.length}명</p>}
                </div>
                {!blocked && <Button type="button" variant="outline" size="sm" aria-haspopup="dialog"
                  disabled={move.isPending || review.isFetching} aria-label={name + " 이전 검토"} onClick={event => {
                    opener.current = event.currentTarget;
                    setImported(false);
                    setAllowPrivate(false);
                    move.reset();
                    setSelected(item);
                  }}>이전 검토 <ArrowRight aria-hidden /></Button>}
                {!blocked && active && <WorkspaceDialog title={name + " 이전 확인"} returnTo={opener} busy={move.isPending} close={cancel}>
                  <div className="grid min-w-0 gap-4">
                    <p className="break-words">{grouped
                      ? `연결된 공유 기록 ${grouped.bundle.length}건을 ${organizationName} 조직으로 함께 옮길까요? 기록마다 기존 공유 대상만 볼 수 있어요.`
                      : shared
                      ? `${organizationName} 조직으로 옮길까요? 기존 공유 대상 ${recipients.length}명만 나와 함께 볼 수 있어요.`
                      : bundle.length ? `연결된 기록 ${bundle.length}건을 개인 공간에 나만 보기로 함께 옮길까요?` : "이 기록을 개인 공간에 나만 보기로 옮길까요?"} 계정 기록 목록에서는 보이지 않아요.</p>
                    <p className="text-st11 text-body">남아 있는 댓글·즐겨찾기·알림도 함께 옮겨요. 기존 상세 주소는 열리지 않고, 이전은 되돌릴 수 없어요.</p>
                    {!shared && <p className="text-st11 text-body">이미 생성된 보고서에는 사본이 남아 있을 수 있어요.</p>}
                    {grouped ? <ul aria-label="함께 이전할 공유 기록" className="m-0 grid list-none gap-2 p-0">
                      {grouped.bundle.map((ref) => <li key={recordKey(ref)} className="grid min-w-0 gap-2 border-t pt-2">
                        <p className="break-words font-semibold">{kinds[ref.kind]}: {ref.title || "제목 없는 기록"}</p>
                        {ref.private ? <p className="text-st11 text-body">나만 보기 · {organizationName} 조직 내 (개인 공간 아님)</p> :
                          <ReviewRecipients recipients={ref.recipients} />}
                      </li>)}
                    </ul> : shared ? <ReviewRecipients recipients={recipients} /> :
                      !!bundle.length && <RelatedRecords items={bundle} label="함께 이전할 기록" />}
                    {mixed && <Label className="flex items-center gap-2">
                      <Checkbox className="size-4 shrink-0" checked={allowPrivate} disabled={move.isPending}
                        onCheckedChange={event => setAllowPrivate((event === true))} />
                      나만 보는 기록도 선택한 조직으로 옮기는 데 동의해요.
                    </Label>}
                    <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
                      <Button data-initial-focus type="button" variant="outline" disabled={move.isPending} onClick={cancel}>이전 취소</Button>
                      {needsReview
                        ? <Button type="button" onClick={reloadReview}>검토 목록 새로고침</Button>
                        : <Button type="button" disabled={move.isPending || (mixed && !allowPrivate)} onClick={() => move.mutate(active)}>
                          {grouped ? "공유 대상 유지하고 묶음 이전" : shared ? "지정 사용자 유지하고 이전" : bundle.length ? "묶음 이전" : "나만 보기로 이전"}
                        </Button>}
                    </div>
                    {move.isError && <p role="alert">{errorText(move.error, "옮기지 못했어요. 새로고침 후 다시 시도해 주세요.")}</p>}
                  </div>
                </WorkspaceDialog>}
              </li>;
            })}
          </ul> : shared && holds.isPending ? <ListLoading>보류된 기록을 확인하고 있어요.</ListLoading>
            : !hasHolds && !holds.isError && <EmptyList icon={FolderInput} message="가져올 기록이 없어요." />}
        {shared && (holds.isError ? <ListProblem message="이전 보류 사유를 불러오지 못했어요." retry={() => void holds.refetch()} /> :
          holds.data?.length ? <div className="mt-4 grid gap-2 border-t pt-3">
            <p className="font-semibold">이전이 보류된 기록</p>
            <ul aria-label="이전이 보류된 기록" className="m-0 grid list-none gap-2 p-0">
              {holds.data.map(record => <li key={recordKey(record)} className="break-words text-st11 text-body">
                <span className="font-semibold">{record.title || "제목 없는 기록"}</span>: {record.reason}
              </li>)}
            </ul>
          </div> : null)}
      </ScrollArea>
    </section>
  );
}

function ReviewRecipients({ recipients }: { recipients: ReviewedRecipient[] }) {
  return <div className="grid min-w-0 gap-1 text-st11 text-body">
    <p className="font-semibold">기존 공유 대상</p>
    <ul aria-label="기존 공유 대상" className="m-0 grid list-none gap-1 p-0">
      {recipients.map(({ recipient_id, recipient_name, hidden }) => (
        <li key={recipient_id} className="flex min-w-0 flex-wrap gap-x-2">
          <span className="break-words">{recipient_name || "이름 없는 계정"}</span>
          <span className="break-all" aria-label={"공유 대상 계정 ID " + recipient_id}>{recipient_id}</span>
          {hidden && <span>숨김 유지</span>}
        </li>
      ))}
    </ul>
  </div>;
}
