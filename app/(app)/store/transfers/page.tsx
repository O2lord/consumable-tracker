import TransfersView from "./TransfersView";

export const metadata = { title: "Transfers" };

export default function TransfersPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; page?: string; status?: string; type?: string; from?: string; to?: string }>;
}) {
  return <TransfersView searchParams={searchParams} />;
}
