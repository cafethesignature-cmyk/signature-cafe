import BillingPage from "../../_ui/BillingPage";

export const metadata = { title: "Billing" };

export default async function Page({ searchParams }: PageProps<"/admin/billing">) {
  const { tab, resume } = await searchParams;
  const sessionId = typeof tab === "string" ? tab : undefined;
  const resumeId = typeof resume === "string" ? resume : undefined;
  return <BillingPage key={sessionId ?? "none"} sessionId={sessionId} resumeId={resumeId} />;
}
