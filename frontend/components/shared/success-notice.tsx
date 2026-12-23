import { CircleCheck } from "lucide-react";
import { Alert } from "@/components/ui/alert";

export function SuccessNotice({ children }: { children: string }) {
  return <Alert role="status" className="border-transparent bg-accent px-3 py-2 text-accent-foreground">
    <CircleCheck aria-hidden="true" />
    <p className="break-keep text-t7 font-medium">{children}</p>
  </Alert>;
}
