import { requirePermission } from "@/server/auth/session";
import { DashboardView, type DashboardQuery } from "@/components/dashboard/DashboardView";

export const metadata = { title: "Dashboard" };

// The location dashboard: always the location the person is working at, whatever their role. The view across every location
// is the Overview under Admin (/admin/overview).
export default async function DashboardPage({ searchParams }: { searchParams: Promise<DashboardQuery> }) {
  const session = await requirePermission("view_dashboard");
  return <DashboardView session={session} query={await searchParams} basePath="/dashboard" scope="location" />;
}
