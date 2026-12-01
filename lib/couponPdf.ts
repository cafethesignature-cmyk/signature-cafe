/* Browser-only: draws a coupon on a canvas and wraps the picture in a one-page PDF.
   No PDF library — a JPEG can go into a PDF as-is (DCTDecode), so the file is just
   a handful of objects around the image bytes. */

export type CouponCardData = {
  code: string;
  percent: number;
  minOrder: number;
  expiresAt: string | null;
  shopName: string;
  customerName?: string;
  /** shown on the card when the coupon is locked to this customer */
  lockedTo?: string;
  link?: string;
  /** logo to print on the card (defaults to the built-in logo) */
  logo?: string;
};

const W = 1200;
const H = 680;

const ddmmyyyy = (d: string) => {
  const [y, m, day] = d.split("-").map(Number);
  return `${day}/${m}/${y}`;
};
const rs = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function fit(g: CanvasRenderingContext2D, text: string, font: (px: number) => string, start: number, maxW: number) {
  let px = start;
  g.font = font(px);
  while (px > 14 && g.measureText(text).width > maxW) g.font = font((px -= 2));
}

/* A premium gift card: an onyx ticket with a fine gold frame, the shop's logo, serif type,
   the code in a gold-dashed box, and a gold tear-off stub. Colours default to Onyx & gold. */
export function drawCoupon(d: CouponCardData, logo?: HTMLImageElement | null): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d")!;
  const serif = (px: number, w = 600, it = false) => `${it ? "italic " : ""}${w} ${px}px Georgia, "Times New Roman", serif`;
  const sans = (px: number, w = 700) => `${w} ${px}px "Segoe UI", system-ui, -apple-system, Roboto, Arial, sans-serif`;
  const mono = (px: number) => `700 ${px}px ui-monospace, "SF Mono", Consolas, "Courier New", monospace`;
  const GOLD = "#c9a24a", GOLD_DEEP = "#9a7420", CREAM = "#f6f1e2", INK = "#0d0d0d";
  const spaced = (t: string, sp: number) => t.split("").join(String.fromCharCode(8202).repeat(sp));

  g.fillStyle = CREAM;
  g.fillRect(0, 0, W, H);

  // ticket
  const x = 40, y = 40, w = W - 80, h = H - 80, stub = 330;
  roundRect(g, x, y, w, h, 34);
  const bg = g.createRadialGradient(x + w * 0.3, y, 40, x + w * 0.3, y + h * 0.6, w * 0.8);
  bg.addColorStop(0, "#2a241a");
  bg.addColorStop(1, INK);
  g.fillStyle = bg;
  g.fill();
  // gold stub on the right
  g.save();
  roundRect(g, x, y, w, h, 34);
  g.clip();
  const sg = g.createLinearGradient(x + w - stub, y, x + w, y + h);
  sg.addColorStop(0, "#d8b45c");
  sg.addColorStop(0.55, GOLD);
  sg.addColorStop(1, GOLD_DEEP);
  g.fillStyle = sg;
  g.fillRect(x + w - stub, y, stub, h);
  g.restore();
  // fine gold frame inside the dark part
  g.strokeStyle = "rgba(201,162,74,.55)";
  g.lineWidth = 2;
  roundRect(g, x + 18, y + 18, w - stub - 36, h - 36, 22);
  g.stroke();
  // perforation notches + dashed tear line
  g.fillStyle = CREAM;
  for (const ny of [y, y + h]) {
    g.beginPath();
    g.arc(x + w - stub, ny, 24, 0, Math.PI * 2);
    g.fill();
  }
  g.strokeStyle = "rgba(13,13,13,.35)";
  g.lineWidth = 3;
  g.setLineDash([10, 12]);
  g.beginPath();
  g.moveTo(x + w - stub, y + 40);
  g.lineTo(x + w - stub, y + h - 40);
  g.stroke();
  g.setLineDash([]);

  // left side
  const lx = x + 70;
  const lw = w - stub - 140;
  g.textBaseline = "alphabetic";
  let top = y + 70;
  if (logo && logo.naturalWidth) {
    const lh = 78, lwid = Math.min(lw * 0.5, (logo.naturalWidth / logo.naturalHeight) * lh);
    g.drawImage(logo, lx, top - 8, lwid, (lwid / logo.naturalWidth) * logo.naturalHeight);
    top += 92;
  } else {
    g.fillStyle = GOLD;
    fit(g, spaced(d.shopName.toUpperCase(), 2), (px) => serif(px, 600), 28, lw);
    g.fillText(spaced(d.shopName.toUpperCase(), 2), lx, top + 18);
    top += 50;
  }
  g.fillStyle = "rgba(246,241,226,.85)";
  const gift = d.customerName ? `A gift for ${d.customerName}` : "A gift for you";
  fit(g, gift, (px) => serif(px, 400, true), 34, lw);
  g.fillText(gift, lx, top + 20);

  const og = g.createLinearGradient(lx, top + 40, lx, top + 170);
  og.addColorStop(0, "#e7c877");
  og.addColorStop(1, GOLD_DEEP);
  g.fillStyle = og;
  fit(g, `${d.percent}% OFF`, (px) => serif(px, 700), 136, lw);
  g.fillText(`${d.percent}% OFF`, lx, top + 160);

  // code box
  const by = top + 190;
  roundRect(g, lx, by, lw, 92, 16);
  g.fillStyle = "rgba(201,162,74,.08)";
  g.fill();
  g.strokeStyle = "rgba(201,162,74,.8)";
  g.lineWidth = 2.5;
  g.setLineDash([12, 9]);
  g.stroke();
  g.setLineDash([]);
  g.fillStyle = "#f3dc9c";
  fit(g, spaced(d.code, 1), mono, 58, lw - 60);
  g.textAlign = "center";
  g.fillText(spaced(d.code, 1), lx + lw / 2, by + 64);
  g.textAlign = "left";

  const rules = [
    d.minOrder ? `On orders of ${rs(d.minOrder)} or more` : "On any order",
    d.expiresAt ? `Valid till ${ddmmyyyy(d.expiresAt)}` : "No expiry",
    d.lockedTo ? `Only for ${d.lockedTo}` : "",
  ].filter(Boolean);
  g.fillStyle = "rgba(246,241,226,.7)";
  g.font = sans(22, 500);
  g.fillText(rules.join("   ·   "), lx, by + 132);

  // stub
  const sx = x + w - stub / 2;
  g.textAlign = "center";
  g.fillStyle = INK;
  g.font = sans(20, 800);
  g.fillText(spaced("GIFT COUPON", 3), sx, y + 110);
  g.font = serif(150, 700);
  g.fillText("%", sx, y + 290);
  g.font = serif(26, 400, true);
  ["Show this code", "at billing to enjoy", "your discount"].forEach((t, i) => g.fillText(t, sx, y + 380 + i * 36));
  g.font = sans(17, 600);
  g.fillStyle = "rgba(13,13,13,.7)";
  g.fillText("Applies to the item subtotal", sx, y + h - 40);
  g.textAlign = "left";
  return c;
}

/** The shop logo for the card, or null if it can't be loaded (the shop name is printed instead). */
async function loadLogo(src = "/logo.png"): Promise<HTMLImageElement | null> {
  try {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = src;
    await img.decode();
    return img;
  } catch {
    return null;
  }
}

const enc = new TextEncoder();

/** A one-page PDF holding a JPEG. Page is the picture's shape, sized in points. */
function jpegToPdf(jpeg: Uint8Array, pw: number, ph: number, iw: number, ih: number): Blob {
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let len = 0;
  const push = (b: Uint8Array | string) => {
    const u = typeof b === "string" ? enc.encode(b) : b;
    parts.push(u);
    len += u.length;
  };
  const obj = (n: number, body: () => void) => {
    offsets[n] = len;
    push(`${n} 0 obj\n`);
    body();
    push("\nendobj\n");
  };
  const content = `q ${pw} 0 0 ${ph} 0 0 cm /Im0 Do Q`;

  push("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  obj(1, () => push("<< /Type /Catalog /Pages 2 0 R >>"));
  obj(2, () => push("<< /Type /Pages /Kids [3 0 R] /Count 1 >>"));
  obj(3, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`));
  obj(4, () => {
    push(`<< /Type /XObject /Subtype /Image /Width ${iw} /Height ${ih} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`);
    push(jpeg);
    push("\nendstream");
  });
  obj(5, () => push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
  const xref = len;
  push(`xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`);
  push(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
  return new Blob(parts as BlobPart[], { type: "application/pdf" });
}

export async function couponPdf(d: CouponCardData): Promise<File> {
  const c = drawCoupon(d, await loadLogo(d.logo));
  const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("Couldn't draw the coupon."))), "image/jpeg", 0.92));
  const jpeg = new Uint8Array(await blob.arrayBuffer());
  const pdf = jpegToPdf(jpeg, Math.round(W * 0.5), Math.round(H * 0.5), W, H);
  return new File([pdf], `coupon-${d.code}.pdf`, { type: "application/pdf" });
}

export function downloadFile(f: File) {
  const url = URL.createObjectURL(f);
  const a = document.createElement("a");
  a.href = url;
  a.download = f.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** Opens the share sheet with the PDF where the browser supports it.
    Returns "shared", "downloaded" (no share sheet — the file was saved instead) or "cancelled". */
export async function sharePdf(f: File, text: string): Promise<"shared" | "downloaded" | "cancelled"> {
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (nav.share && nav.canShare?.({ files: [f] })) {
    try {
      await nav.share({ files: [f], text, title: f.name });
      return "shared";
    } catch (e) {
      if ((e as Error).name === "AbortError") return "cancelled";
    }
  }
  downloadFile(f);
  return "downloaded";
}
