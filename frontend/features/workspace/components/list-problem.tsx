import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

export function ListProblem({ message, retry }: { message: string; retry: () => void }) {
  return <Alert variant="destructive" className="flex flex-wrap items-center justify-between gap-2">
    <span>{message}</span>
    <Button type="button" variant="outline" onClick={retry}>다시 시도</Button>
  </Alert>;
}
