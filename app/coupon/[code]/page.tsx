import type { Metadata } from "next";
import { couponForPage } from "@/lib/ops";
import { couponStatus, rupee } from "@/lib/money";
import { CouponDownload } from "./CouponDownload";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your gift coupon", robots: { index: false } };

const ddmmyyyy = (d: string) => {
  const [y, m, day] = d.split("-").map(Number);
  return `${String(day).padStart(2, "0")}/${String(m).padStart(2, "0")}/${y}`;
};

const DEAD = { expired: "This coupon has expired.", exhausted: "This coupon has been fully used.", paused: "This coupon is paused right now." } as const;

/* The page a customer lands on from the WhatsApp link: a premium gift card and one button to save it as a PDF.
   Colours come from the theme tokens, so it follows Settings → Theme colours. */
export default async function CouponPage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ n?: string }> }) {
  const { code } = await params;
  const name = ((await searchParams).n ?? "").trim().slice(0, 40);
  const found = await couponForPage(code);

  if (!found) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center p-6 text-center" style={{ background: "var(--cocoa)", color: "var(--cream)" }}>
        <p style={{ fontFamily: "var(--hand)", fontSize: 30, color: "var(--cherry-lite)" }}>Oh no</p>
        <h1 style={{ fontFamily: "var(--display)", fontSize: 32, fontWeight: 600 }}>Coupon not found</h1>
        <p className="mt-2 max-w-sm text-[14px] opacity-70">This coupon doesn&apos;t exist any more.</p>
      </div>
    );
  }

  const { coupon: c, shopName, logoUrl } = found;
  const logo = logoUrl || "/logo.png";
  const st = couponStatus({ ...c, id: "", restricted: c.restricted, audience: c.audience, phones: [], sent: 0, createdAt: 0 });
  const rules = [c.minOrder ? `On orders of ${rupee(c.minOrder)} or more` : "On any order", c.expiresAt ? `Valid till ${ddmmyyyy(c.expiresAt)}` : "No expiry", c.audience === "loyalty" ? "For loyalty members only" : c.audience === "regular" ? "For non-loyalty customers only" : "", c.restricted ? "Only for the mobile number it was sent to" : ""].filter(Boolean);
  const gold = "var(--cherry-lite)";
  const line = "color-mix(in srgb, var(--cherry-lite) 45%, transparent)";

  return (
    <div
      className="flex min-h-screen flex-col items-center justify-center px-4 py-10"
      style={{ background: "radial-gradient(ellipse 80% 60% at 50% 0%, color-mix(in srgb, var(--cherry-lite) 18%, transparent), transparent 70%), var(--cream)" }}
    >
      <div className="relative w-full max-w-md overflow-hidden rounded-[28px] shadow-[0_30px_60px_-25px_rgba(0,0,0,.55)]" style={{ background: "radial-gradient(ellipse at 30% 0%, var(--cocoa-3), var(--cocoa) 70%)", color: "var(--cream)" }}>
        {/* fine gold frame */}
        <div className="pointer-events-none absolute inset-3 rounded-[20px]" style={{ border: `1px solid ${line}` }} />
        <div className="relative px-8 pb-7 pt-9 text-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={logo} alt={shopName} style={{ height: 64, width: "auto", maxWidth: "80%", objectFit: "contain", margin: "0 auto 14px", display: "block" }} />
          <p style={{ fontFamily: "var(--hand)", fontSize: 30, lineHeight: 1.1, color: gold }}>{name ? `A gift for ${name}` : "A gift for you"}</p>
          <div className="mx-auto my-4 flex items-center justify-center gap-3" style={{ color: gold }} aria-hidden="true">
            <span style={{ width: 54, height: 1, background: `linear-gradient(90deg, transparent, ${gold})` }} />✦<span style={{ width: 54, height: 1, background: `linear-gradient(90deg, ${gold}, transparent)` }} />
          </div>
          <p style={{ fontFamily: "var(--display)", fontSize: 72, fontWeight: 700, lineHeight: 0.95, background: "linear-gradient(180deg, #ecd28a, var(--cherry))", WebkitBackgroundClip: "text", backgroundClip: "text", color: "transparent" }}>{c.percent}% OFF</p>
          <p className="mt-2 text-[12px] font-semibold uppercase tracking-[0.3em] opacity-60">at {shopName}</p>
        </div>

        {/* tear line with notches */}
        <div className="relative h-6">
          <span className="absolute -left-3 top-0 h-6 w-6 rounded-full" style={{ background: "var(--cream)" }} />
          <span className="absolute -right-3 top-0 h-6 w-6 rounded-full" style={{ background: "var(--cream)" }} />
          <span className="absolute inset-x-6 top-1/2 border-t-2 border-dashed" style={{ borderColor: line }} />
        </div>

        <div className="relative px-8 pb-8 pt-5 text-center">
          <p className="text-[11px] font-bold uppercase tracking-[0.35em] opacity-60">Your code</p>
          <div className="mt-2 rounded-2xl py-3.5 font-mono text-[30px] font-bold tracking-[0.18em]" style={{ border: `2px dashed ${line}`, background: "color-mix(in srgb, var(--cherry-lite) 8%, transparent)", color: "#f3dc9c" }}>
            {c.code}
          </div>
          <ul className="mt-5 space-y-1.5 text-[13.5px] opacity-75">
            {rules.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
          <p className="mt-5 text-[13px] italic opacity-80" style={{ fontFamily: "var(--display)", fontSize: 17 }}>
            Show this code at billing to enjoy your discount.
          </p>
        </div>
      </div>

      {st !== "active" && <p className="mt-4 rounded-xl bg-amber-50 px-4 py-2 text-[13px] font-semibold text-amber-800">{DEAD[st]}</p>}

      <div className="mt-6 w-full max-w-md">
        <CouponDownload data={{ code: c.code, percent: c.percent, minOrder: c.minOrder, expiresAt: c.expiresAt, shopName, customerName: name || undefined, lockedTo: c.restricted ? name || "the number it was sent to" : undefined, logo }} />
      </div>
    </div>
  );
}
