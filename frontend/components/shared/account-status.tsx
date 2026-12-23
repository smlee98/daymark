import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

export default function AccountStatus({ loading }: { loading: boolean }) {
  return <div className="wm-settings mx-auto max-w-xl p-6">
    {loading ? <p role="status" className="text-st11 text-body">계정을 확인하고 있어요.</p> :
      <Alert variant="destructive" className="grid gap-3">
        <p>계정 정보를 확인하지 못했어요. 연결 상태를 확인하고 다시 시도해 주세요.</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={() => window.location.reload()}>계정 다시 확인</Button>
          <Button variant="outline" asChild><Link href="/login">로그인 화면으로</Link></Button>
        </div>
      </Alert>}
  </div>;
}
