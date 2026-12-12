import { requirePermission } from "@/server/auth/session";
import { DashboardView, type DashboardQuery } from "@/components/dashboard/DashboardView";

export const metadata = { title: "Overview" };

// The dashboard across every location, for roles that may see them all ("See the dashboard for every location").
// The location dashboard at /dashboard is the same cards for just the location the person is working at.
export default async function OverviewPage({ searchParams }: { searchParams: Promise<DashboardQuery> }) {
  const session = await requirePermission("dashboard_all_locations");
  return <DashboardView session={session} query={await searchParams} basePath="/admin/overview" scope="all" />;
}
