import { redirect } from "next/navigation";

/** Requests now live on the one Transfers page. */
export default function RequestsPage() {
  redirect("/store/transfers?tab=requests");
}
