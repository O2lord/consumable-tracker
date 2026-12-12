import { requirePermission } from "@/server/auth/session";
import { LabelCheck } from "@/app/(app)/store/label-check/LabelCheck";

export const metadata = { title: "Label check" };

/** The Lab section's Label check: the same page as Store and Outlet, opened from the Lab menu. */
export default async function LabLabelCheckPage() {
  await requirePermission("check_labels");
  return (
    <div className="flex flex-col gap-4">
      <h1 className="sr-only">Label check</h1>
      <LabelCheck />
    </div>
  );
}
