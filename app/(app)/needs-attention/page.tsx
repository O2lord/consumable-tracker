import { requireSession } from "@/server/auth/session";
import { NeedsAttentionList } from "./NeedsAttentionList";

export const metadata = { title: "Needs attention" };

export default async function NeedsAttentionPage() {
  await requireSession();
  return (
    <div className="flex flex-col gap-6">
      <h1 className="sr-only">Needs attention</h1>
      <NeedsAttentionList />
    </div>
  );
}
