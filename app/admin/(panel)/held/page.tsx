import HeldPage from "../../_ui/HeldPage";

export const metadata = { title: "Held bills" };

/* Admin and staff both open this: it lists the bills parked with Hold in Billing. */
export default function Page() {
  return <HeldPage />;
}
