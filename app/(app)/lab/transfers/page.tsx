import TransfersView from "@/app/(app)/store/transfers/TransfersView";

export const metadata = { title: "Transfers" };

/**
 * The Lab section's Transfers: the same page as Store and Outlet (requests, and receiving what is sent to the lab by
 * scanning the slip), without "Start transfer". A lab asks for stock and receives it; the store sends it.
 */
export default function LabTransfersPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; page?: string; status?: string; type?: string; from?: string; to?: string }>;
}) {
  return <TransfersView searchParams={searchParams} basePath="/lab/transfers" canStart={false} />;
}
