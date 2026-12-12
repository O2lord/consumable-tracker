import { redirect } from "next/navigation";

/** Receiving now lives on the one Transfers page. */
export default function ReceivePage() {
  redirect("/store/transfers?tab=incoming");
}
