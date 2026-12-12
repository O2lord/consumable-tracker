import { StockPageView, type StockSearchParams } from "@/app/(app)/store/stock/StockPageView";

export const metadata = { title: "Stock here" };

/** The Lab section's Stock: the same page as Store and Outlet (stock and stock counts at the location being worked at). */
export default function LabStockPage({ searchParams }: { searchParams: Promise<StockSearchParams> }) {
  return <StockPageView searchParams={searchParams} basePath="/lab/stock" />;
}
