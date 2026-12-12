import { redirect } from "next/navigation";
import { requirePermission } from "@/server/auth/session";
import { BottleSearch } from "./BottleSearch";

export const metadata = { title: "Bottle history" };

export default async function BottleSearchPage({ searchParams }: { searchParams: Promise<{ serial?: string }> }) {
  await requirePermission("view_reports");
  const { serial } = await searchParams;
  if (serial?.trim()) redirect(`/reports/bottle/${encodeURIComponent(serial.trim().toUpperCase())}`);

  return (
    <div className="flex max-w-md flex-col gap-4">
      <h1 className="sr-only">Bottle history</h1>
      <BottleSearch />
    </div>
  );
}
