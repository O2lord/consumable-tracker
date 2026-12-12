import { requirePermission } from "@/server/auth/session";
import { LabelCheck } from "./LabelCheck";

export const metadata = { title: "Label check" };

export default async function LabelCheckPage() {
  await requirePermission("check_labels");
  return (
    <div className="flex flex-col gap-4">
      <h1 className="sr-only">Label check</h1>
      <LabelCheck />
    </div>
  );
}
