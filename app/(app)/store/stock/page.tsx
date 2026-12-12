import { StockPageView, type StockSearchParams } from "./StockPageView";

export const metadata = { title: "Stock here" };

export default function StockPage({ searchParams }: { searchParams: Promise<StockSearchParams> }) {
  return <StockPageView searchParams={searchParams} />;
}
