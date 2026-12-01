"use client";

import { useState } from "react";
import { couponPdf, downloadFile, type CouponCardData } from "@/lib/couponPdf";

export function CouponDownload({ data }: { data: CouponCardData }) {
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      downloadFile(await couponPdf(data));
    } finally {
      setBusy(false);
    }
  };
  return (
    <button
      type="button"
      onClick={save}
      disabled={busy}
      className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl text-[15px] font-bold tracking-wide shadow-[0_14px_28px_-14px_rgba(0,0,0,.5)] transition hover:brightness-110 disabled:opacity-60"
      style={{ background: "linear-gradient(135deg, #d8b45c, var(--cherry))", color: "var(--cocoa)" }}
    >
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 3v12m0 0-5-5m5 5 5-5M5 21h14" />
      </svg>
      {busy ? "Preparing your coupon…" : "Download PDF"}
    </button>
  );
}
