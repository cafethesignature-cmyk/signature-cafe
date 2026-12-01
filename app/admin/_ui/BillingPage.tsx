"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ORDER_TYPE_LABEL, UPI_CHANNELS, type Bill, type HeldBill, type UpiChannel, type Coupon, type DiscountType, type OrderItem, type OrderType, type PayMethod } from "@/lib/types";
import { checkCoupon, computeBill, earlierParts, couponStatus, mergeItems, round2, rupee, shopToday } from "@/lib/money";
import { useAdmin, whoIs, type FloorTab } from "./Store";
import Catalog from "./Catalog";
import PrintModal from "./PrintModal";
import { Receipt, billText, parseFormat, waLink, type PrintFormat } from "./receipt";
import { Badge, Btn, Icon, Modal, WaIcon, cx, fmtTime, ago } from "./kit";
import { UpiQrCard } from "./UpiQrCard";
import { WaCompose, WaEdit, openWa } from "./WaEdit";
import { useLoyaltyState } from "./loyalty/shared";
import { pointsPerUnit } from "@/lib/loyalty/engine";
import { WelcomeStep, type Joined } from "./loyalty/notify";
import { GiftPanel, MemberStrip, RedeemBox, SavedLoyalty, earnPreview, giftEntitlements, loyaltyCalc, selectedGift, useBillOffers, useLoyaltyLookup } from "./loyalty/billing";

/* held: the hold this line was ordered after (0/missing = before any hold). skip: unticked — left out of this bill and kept for the next one. */
/** What an earlier part of this customer's order already billed, so the same items are not billed again. */
type BilledPart = { part: number; invoiceNo: string; items: { productId: string | null; name: string; qty: number }[] };
type Line = { key: number; productId: string | null; name: string; price: string; qty: number; held?: number; skip?: boolean };

const box = "rounded-[18px] border border-slate-100 bg-white p-4 shadow-[0_2px_12px_-4px_rgba(15,23,42,.1)] sm:p-5";
const lbl = "mb-1.5 block text-[11px] font-bold uppercase tracking-[0.12em] text-slate-700";
const big = "h-10 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-[14px] text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-slate-400 focus:ring-4 focus:ring-slate-100";
/* Mobiles are stored and sent as a bare 10-digit number — the country code is
   added at the wa.me link, so anything longer here is a prefix to drop, not
   part of the number. Kept in the change handler rather than maxLength so a
   pasted "+91 98765 43210" loses the prefix instead of its last two digits. */
const tenDigits = (v: string) => {
  const d = v.replace(/\D/g, "");
  const bare = d.length === 12 && d.startsWith("91") ? d.slice(2) : d.length === 11 && d.startsWith("0") ? d.slice(1) : d;
  return bare.slice(0, 10);
};
const okPhone = (p: string) => /^[6-9]\d{9}$/.test(p);
const sigOf = (f: FloorTab) => f.orders.map((o) => o.id + o.status).join("|");


/** The bill being typed. It lives outside the component, so going to another page and coming back to Billing finds
    everything as it was — it is only cleared when the bill is saved (or the cashier clears it). */
type Draft = {
  mode: "tab" | "counter"; sel: string | null; lines: Line[]; name: string; phone: string; sig: string; coupon: string; mType: DiscountType; mVal: string; extra: string; orderType: OrderType; pack: string | null; billKey: string;
  holds: number; part: number; heldId: string | null; billedBefore: BilledPart[]; orderGroup: string;
  isGst: boolean; gstPct: string; pay: PayMethod; received: string; splitCash: string; splitCard: string; splitUpi: string; upiVia: UpiChannel | ""; linkSent: boolean; lSel: string; lPts: string; addedGifts: string[];
};
let DRAFT: Draft | null = null;
/* One key per bill being rung up. A retry of the same bill reuses it (so the server never saves it twice);
   it changes once the bill is saved or the cashier clears the screen. */
const newBillKey = () => (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9_-]/g, "");

let seq = 0;
const blank = (held = 0): Line => ({ key: ++seq, productId: null, name: "", price: "", qty: 1, ...(held ? { held } : {}) });
/** Moves the line counter past keys that came back from a held bill. */
const seqPast = (keys: number[]) => {
  seq = Math.max(seq, ...keys);
};
const filled = (l: Line) => !!l.name.trim() || Number(l.price) > 0;
/** What a held bill keeps: the order and the customer. Payment is chosen again when it is resumed. */
type HeldDraft = { lines: Line[]; name: string; phone: string; orderType: OrderType; pack: string | null; coupon: string; mType: DiscountType; mVal: string; extra: string; isGst: boolean; part: number; billedBefore: BilledPart[]; orderGroup: string };
const linesOf = (f: FloorTab): Line[] => {
  const items = mergeItems(f.orders.filter((o) => o.status !== "cancelled").flatMap((o) => o.items));
  return items.length ? items.map((i) => ({ key: ++seq, productId: i.productId, name: i.name, price: String(i.price), qty: i.qty })) : [blank()];
};

export default function BillingPage({ sessionId }: { sessionId?: string }) {
  const { s, floor, act, print, now, toast, confirm } = useAdmin();
  const shop = s.settings.shopName;
  /* "Walk-ins only" and the ordering toggle both reduce POS to counter walk-ins.
     Either one on → the "Customer tab" mode and its tab picker drop out. */
  const counterOnly = s.settings.walkInsOnly || !s.settings.orderingEnabled;

  const openTabs = counterOnly ? [] : floor;
  const start = !counterOnly && sessionId ? floor.find((f) => f.session.id === sessionId) : undefined;
  const d = start ? null : DRAFT; // a bill typed earlier (a link that names a tab starts fresh)

  /* Default to Counter (walk-in). A direct link that names a tab still opens
     it in tab mode; open tabs on their own don't flip the default any more. */
  const [mode, setMode] = useState<"tab" | "counter">(counterOnly ? "counter" : start ? "tab" : d?.mode ?? "counter");
  const [sel, setSel] = useState<string | null>(start?.session.id ?? d?.sel ?? null);
  const [lines, setLines] = useState<Line[]>(() => (start ? linesOf(start) : d?.lines.length ? d.lines : [blank()]));
  const [name, setName] = useState(start?.session.customerName ?? d?.name ?? "");
  const [phone, setPhone] = useState(start?.session.customerPhone ?? d?.phone ?? "");
  const [dobEdit, setDobEdit] = useState<string | null>(null); // birthday (optional) typed here — saved for birthday offers
  const [sig, setSig] = useState(start ? sigOf(start) : d?.sig ?? "");
  const [coupon, setCoupon] = useState(start?.session.couponCode ?? d?.coupon ?? "");
  const [newCp, setNewCp] = useState<{ code: string; percent: string; minOrder: string } | null>(null);
  const [mType, setMType] = useState<DiscountType>(d?.mType ?? "amount");
  const [mVal, setMVal] = useState(d?.mVal ?? "");
  const [extra, setExtra] = useState(d?.extra ?? "");
  /* dine-in or takeaway; takeaway adds packaging — the amount from Settings unless staff type their own (pack !== null) */
  const [orderType, setOrderType] = useState<OrderType>(d?.orderType ?? "dine_in");
  const [pack, setPack] = useState<string | null>(d?.pack ?? null);
  const [firstKey] = useState(() => d?.billKey || newBillKey());
  const billKey = useRef(firstKey);
  const [isGst, setIsGst] = useState(d?.isGst ?? s.settings.gstDefault);
  /* starts at the shop rate from Settings → GST (9% by default); staff can change it for this bill */
  const [gstPct, setGstPct] = useState(d?.gstPct ?? String(s.settings.gstRate));
  const [pay, setPay] = useState<PayMethod>(d?.pay ?? "cash");
  const [received, setReceived] = useState(d?.received ?? "");
  const [splitCash, setSplitCash] = useState(d?.splitCash ?? "");
  const [splitCard, setSplitCard] = useState(d?.splitCard ?? "");
  const [splitUpi, setSplitUpi] = useState(d?.splitUpi ?? "");
  const [saveOpen, setSaveOpen] = useState(false);
  const [printFor, setPrintFor] = useState<Bill | null>(null);
  const [picker, setPicker] = useState<number | null>(null);
  const [picking, setPicking] = useState(false); // "Pick from catalog" (multi-add) modal
  const [done, setDone] = useState<Bill | null>(null);
  const [joined, setJoined] = useState<Joined | null>(null); // a customer just added to loyalty: the welcome-message step
  const [holds, setHolds] = useState(d?.holds ?? 0); // times this bill has been put on hold
  const [part, setPart] = useState(d?.part ?? 0); // parts of this customer's order already billed with the tick boxes
  const [orderGroup, setOrderGroup] = useState(d?.orderGroup ?? ""); // shared by the parts of this order, so the last bill can show the earlier ones
  const [billedBefore, setBilledBefore] = useState<BilledPart[]>(d?.billedBefore ?? []);
  const [heldId, setHeldId] = useState<string | null>(d?.heldId ?? null); // the held record this bill was resumed from
  const [addedGifts, setAddedGifts] = useState<string[]>(d?.addedGifts ?? []); // free gifts (by what entitles them) staff added to this bill
  const [busy, setBusy] = useState(false);
  // loyalty: a reward ("v:REF" voucher or "r:id" catalogue reward) and points to redeem
  // how a UPI payment reaches the shop: picked by staff, or worked out (guest's phone / the WhatsApp link we sent / the counter QR)
  const [upiVia, setUpiVia] = useState<UpiChannel | "">(d?.upiVia ?? "");
  const [linkSent, setLinkSent] = useState(d?.linkSent ?? false);
  const [lSel, setLSel] = useState(d?.lSel ?? "");
  const [lPts, setLPts] = useState(d?.lPts ?? "");
  const loyal = useLoyaltyLookup(phone, s.version);
  const offerLk = useBillOffers(s.version); // the shop's bill offers — they work for anyone, member or not
  // an active loyalty member decides which audience of coupons applies
  const member = loyal.lk?.customer?.status === "active";

  // remember the bill as it is typed, so leaving this page and coming back doesn't lose it
  useEffect(() => {
    DRAFT = { billKey: billKey.current, mode, sel, lines, name, phone, sig, coupon, mType, mVal, extra, orderType, pack, holds, part, heldId, billedBefore, orderGroup, isGst, gstPct, pay, received, splitCash, splitCard, splitUpi, upiVia, linkSent, lSel, lPts, addedGifts };
  }, [mode, sel, lines, name, phone, sig, coupon, mType, mVal, extra, orderType, pack, holds, part, heldId, billedBefore, orderGroup, isGst, gstPct, pay, received, splitCash, splitCard, splitUpi, upiVia, linkSent, lSel, lPts, addedGifts]);

  /* a customer whose birthday is already saved shows it, so staff only fill it in when it is new */
  const savedDob = useMemo(() => s.birthdays.find((b) => b.phone === phone)?.dob ?? "", [s.birthdays, phone]);
  const dob = dobEdit ?? savedDob;

  /* ---------- customer suggestions ----------
     Everyone the shop knows by mobile number — from past bills, saved birthdays and loyalty
     members. Typing in the name or mobile box lists the matches; picking one fills both in
     (and the birthday and loyalty details follow from the number). */
  const { data: loyData } = useLoyaltyState();
  type Person = { phone: string; name: string; visits: number; last: number; member: boolean; points: number };
  const people = useMemo<Person[]>(() => {
    const m = new Map<string, Person>();
    const get = (ph: string) => m.get(ph) ?? (m.set(ph, { phone: ph, name: "", visits: 0, last: 0, member: false, points: 0 }), m.get(ph)!);
    for (const b of s.bills) {
      if (b.status !== "completed" || !okPhone(b.customerPhone)) continue;
      const x = get(b.customerPhone);
      x.visits++;
      if (b.createdAt >= x.last) {
        x.last = b.createdAt;
        if (b.customerName.trim() && b.customerName !== "Walk-in customer") x.name = b.customerName.trim();
      }
    }
    for (const b of s.birthdays) if (okPhone(b.phone) && b.name.trim()) get(b.phone).name ||= b.name.trim();
    for (const c of loyData?.customers ?? []) {
      if (!okPhone(c.phone) || c.status !== "active") continue;
      const x = get(c.phone);
      x.member = true;
      x.points = c.available;
      if (c.name.trim()) x.name = c.name.trim();
    }
    return [...m.values()];
  }, [s.bills, s.birthdays, loyData]);
  const [suggest, setSuggest] = useState<"name" | "phone" | null>(null);
  const [hiP, setHiP] = useState(0);
  const matches = useMemo(() => {
    if (!suggest) return [];
    const q = suggest === "name" ? name.trim().toLowerCase() : phone;
    if (suggest === "name" ? q.length < 1 : q.length < 2) return [];
    return people
      .filter((p) => (p.phone !== phone || p.name !== name) && (suggest === "name" ? p.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(q)) || p.name.toLowerCase().startsWith(q) : p.phone.includes(q)))
      .sort((a, b) => Number(b.member) - Number(a.member) || b.last - a.last)
      .slice(0, 6);
  }, [suggest, name, phone, people]);
  const choose = (p: Person) => {
    setName(p.name);
    setPhone(p.phone);
    setLSel("");
    setLPts("");
    setDobEdit(null);
    setSuggest(null);
    setHiP(0);
  };
  const suggestKeys = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!matches.length) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHiP((h) => Math.min(matches.length - 1, h + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHiP((h) => Math.max(0, h - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      choose(matches[Math.min(hiP, matches.length - 1)]);
    } else if (e.key === "Escape") setSuggest(null);
  };
  const suggestList = (which: "name" | "phone") =>
    suggest === which && matches.length > 0 ? (
      <ul role="listbox" className={cx("absolute top-full z-30 mt-1 max-h-[300px] w-[min(400px,calc(100vw-2rem))]", which === "name" ? "left-0" : "right-0", " overflow-y-auto rounded-xl border border-slate-200 bg-white p-1 shadow-[0_18px_40px_-16px_rgba(15,23,42,.35)]")}>
        {matches.map((p, i) => (
          <li key={p.phone} role="option" aria-selected={i === hiP}>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setHiP(i)}
              onClick={() => choose(p)}
              className={cx("flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left", i === hiP ? "bg-slate-100" : "hover:bg-slate-50")}
            >
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-slate-100 text-[13px] font-bold text-slate-600">{(p.name || "?").slice(0, 1).toUpperCase()}</span>
              <span className="min-w-0 flex-1">
                <b className="block truncate text-[13.5px] text-slate-900">{p.name || "No name saved"}</b>
                <span className="block truncate text-[11.5px] text-slate-500">
                  {p.phone}
                  {p.visits ? ` · ${p.visits} bill${p.visits === 1 ? "" : "s"}` : ""}
                </span>
              </span>
              {p.member && <Badge tone="amber" className="shrink-0">Loyalty · {p.points} pts</Badge>}
            </button>
          </li>
        ))}
      </ul>
    ) : null;

  const f = mode === "tab" && sel ? floor.find((x) => x.session.id === sel) ?? null : null;
  const stale = f && sig && sigOf(f) !== sig;
  const lost = mode === "tab" && sel && !f;

  const reset = (keepMode = true) => {
    billKey.current = newBillKey();
    setUpiVia("");
    setLinkSent(false);
    setSel(null);
    setLines([blank()]);
    setName("");
    setPhone("");
    setDobEdit(null);
    setSig("");
    setCoupon("");
    setMType("amount");
    setMVal("");
    setExtra("");
    setOrderType("dine_in");
    setPack(null);
    setIsGst(s.settings.gstDefault);
    setGstPct(String(s.settings.gstRate));
    setPay("cash");
    setReceived("");
    setSplitCash("");
    setSplitCard("");
    setSplitUpi("");
    setLSel("");
    setLPts("");
    setAddedGifts([]);
    setHolds(0);
    setPart(0);
    setBilledBefore([]);
    setOrderGroup("");
    setHeldId(null);
    if (!keepMode) setMode("counter");
  };

  const pickTab = (x: FloorTab) => {
    setSel(x.session.id);
    setLines(linesOf(x));
    setName(x.session.customerName);
    setPhone(x.session.customerPhone);
    setLSel("");
    setLPts("");
    setAddedGifts([]);
    setCoupon(x.session.couponCode ?? "");
    setUpiVia("");
    setLinkSent(false);
    if (x.session.payClaimedAt) setPay("upi"); // the guest says they paid by UPI
    setSig(sigOf(x));
  };

  const createCoupon = async () => {
    if (!newCp) return;
    setBusy(true);
    const r = await act<Coupon>("coupon.save", { code: newCp.code, percent: newCp.percent, minOrder: newCp.minOrder || 0, active: true });
    setBusy(false);
    if (r.ok) {
      setCoupon(r.result.code);
      setNewCp(null);
    }
  };

  /* Points one unit of an item earns: the product's own number if the admin set one, otherwise the shop's rule */
  const ptsOf = (productId: string | null, price: number) => pointsPerUnit(s.products.find((p) => p.id === productId) ?? { id: "", category: "", price, loyaltyPoints: null }, s.loyaltyEarn);
  const setLine = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  /* ---------- totals ---------- */
  const paidItems: OrderItem[] = lines
    .filter((l) => filled(l) && !(l.skip && mode === "counter"))
    .map((l) => ({ productId: l.productId, name: l.name.trim(), price: Math.max(0, Number(l.price) || 0), qty: l.qty, ...(l.held ? { held: l.held } : {}) }));
  const filledLines = lines.filter(filled);
  const leftOver = mode === "counter" ? filledLines.filter((l) => l.skip) : []; // unticked: billed later
  /* The same item on more than one line (ordered again after a hold, or added twice by mistake): each such line is
     marked "2× on bill" so it is never billed twice without staff noticing. Keyed by menu item, else by name. */
  const itemKey = (x: { productId: string | null; name: string }) => x.productId ?? `n:${x.name.trim().toLowerCase()}`;
  const repeats = new Map<string, { lines: number; qty: number; name: string }>();
  for (const l of filledLines) {
    if (l.skip && mode === "counter") continue; // only what is being billed now
    const k = itemKey(l);
    const r = repeats.get(k) ?? { lines: 0, qty: 0, name: l.name.trim() };
    repeats.set(k, { ...r, lines: r.lines + 1, qty: r.qty + l.qty });
  }
  const twiceOf = (x: { productId: string | null; name: string; free?: boolean }) => (x.free ? null : (repeats.get(itemKey(x))?.lines ?? 0) > 1 ? repeats.get(itemKey(x))! : null);
  /* Items an earlier part of this order already billed: a line for the same item is marked so it is not billed again. */
  const billedEarlier = (x: { productId: string | null; name: string; free?: boolean }) => (x.free ? null : billedBefore.flatMap((p) => p.items.filter((i) => itemKey(i) === itemKey(x)).map((i) => ({ part: p.part, invoiceNo: p.invoiceNo, qty: i.qty, name: i.name }))));
  const alreadyBilled = [...new Map(paidItems.flatMap((i) => { const h = billedEarlier(i); return h && h.length ? [[itemKey(i), { name: i.name, hits: h }] as const] : []; })).values()];
  const repeated = [...repeats.values()].filter((r) => r.lines > 1);
  const ticking = mode === "counter" && filledLines.length > 1; // tick boxes: counter bills with more than one item (a tab is always billed whole)
  const cp = s.coupons.find((c) => c.code === coupon) ?? null;
  const paidQty = paidItems.reduce((n, i) => n + i.qty, 0);
  const packAuto = round2(paidQty ? (s.settings.packagingPer === "item" ? s.settings.packagingCharge * paidQty : s.settings.packagingCharge) : 0);
  const packAmt = orderType === "takeaway" ? Math.max(0, pack === null ? packAuto : Number(pack) || 0) : 0;
  const billIn = { items: paidItems, coupon: cp, manualType: mType, manualValue: Number(mVal) || 0, extra: Number(extra) || 0, packaging: packAmt, gst: isGst, gstPercent: Number(gstPct) || 0, phone, member };
  const base = computeBill(billIn);
  /* Free gifts: from the shop's bill offers (anyone) and the reward the customer chose. A gift is its own ₹0 line. */
  const rewardGift = selectedGift(loyal.lk, lSel);
  const ents = giftEntitlements(offerLk, paidItems, Math.max(0, base.subtotal - base.couponDiscount - base.manualDiscount), rewardGift, loyal.lk?.customer?.status === "active");
  const giftItems: OrderItem[] = ents.filter((e) => addedGifts.includes(e.key)).map((e) => ({ productId: e.productId, name: s.products.find((p) => p.id === e.productId)?.name ?? "Free gift", price: 0, qty: e.qty, free: true }));
  const items: OrderItem[] = [...paidItems, ...giftItems];
  const toggleGift = (key: string) => setAddedGifts((a) => (a.includes(key) ? a.filter((k) => k !== key) : [...a, key]));
  const chooseReward = (v: string) => {
    setLSel(v);
    const g = selectedGift(loyal.lk, v);
    // picking a free-gift reward adds its gift to the bill; clearing it takes it off again
    setAddedGifts((a) => [...a.filter((k) => !k.startsWith("reward:") && !k.startsWith("voucher:")), ...(g ? [g.key] : [])]);
  };
  const loy = loyaltyCalc({ lk: loyal.lk, sel: lSel, pts: lPts, items, products: s.products, base });
  const calc = loy.active ? computeBill({ ...billIn, rewardDiscount: loy.rewardDiscount, pointsDiscount: loy.pointsDiscount }) : base;
  const earns = earnPreview(loyal.lk, items, s.products, calc.subtotal, calc.discount);
  const recv = Number(received) || 0;
  const change = pay === "cash" && recv > 0 ? recv - calc.total : 0;

  /* ---------- asking the customer to pay by UPI ---------- */
  const upiOn = !!s.settings.upiId;
  const approved = f?.session.billApprovedAt ? { amount: f.session.approvedAmount, at: f.session.billApprovedAt } : null;
  const approveBill = () => f && act("tab.approve", { id: f.session.id, amount: calc.total });
  const withdrawBill = () => f && act("tab.unapprove", { id: f.session.id });
  /* WhatsApp message with the amount, the UPI ID and a link to the payment page (a QR + "Open my UPI app") */
  const [payDraft, setPayDraft] = useState<string | null>(null); // the pay-link message, open for editing
  const sendPayLink = async (edit = false) => {
    const amount = approved?.amount ?? calc.total;
    const w = edit ? null : window.open("about:blank", "_blank"); // opened first so the browser doesn't block it
    try {
      const r = await fetch("/api/admin/pay-link", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ amount, name }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Couldn't make the payment link.");
      const text = [
        `Hi ${(name || "there").split(" ")[0]}! 👋 Your bill at *${d.shopName}* is *${rupee(amount)}* ☕`,
        "",
        `💳 Pay by UPI: ${d.url}`,
        `🏪 Pay to: ${d.upiName}`,
        `🆔 UPI ID: ${d.upiId}`,
        ...(d.upiPhone ? [`📱 GPay number: ${d.upiPhone.slice(0, 5)} ${d.upiPhone.slice(5)}`] : []),
        `💰 Amount: ${rupee(amount)}`,
        "",
        "After paying, please show the confirmation at the counter. Thank you! 🙏",
      ].join("\n");
      if (edit) return setPayDraft(text); // staff edit it first; sending from the editor marks it as sent
      if (w) w.location.href = waLink(phone, text);
      setLinkSent(true); // if they then pay, it is recorded as paid through the WhatsApp link
    } catch (e) {
      w?.close();
      toast({ kind: "err", title: (e as Error).message });
    }
  };

  /* a split is any mix of cash, UPI and card; each box can take "the rest" in one tap */
  const sCash = Number(splitCash) || 0;
  const sUpi = Number(splitUpi) || 0;
  const sCard = Number(splitCard) || 0;
  const splitOff = round2(calc.total - sCash - sUpi - sCard);
  const splitUsed = [sCash, sUpi, sCard].filter((n) => n > 0).length;
  const upiUsed = pay === "upi" || (pay === "split" && sUpi > 0);
  const defaultVia: UpiChannel = f?.session.payClaimedAt ? "guest_phone" : linkSent ? "whatsapp_link" : "counter_qr";
  const via: UpiChannel = upiVia || defaultVia;

  const problems: string[] = [];
  if (mode === "tab" && !f) problems.push("Pick a customer with an open tab.");
  if (!paidItems.length) problems.push(leftOver.length ? "Tick at least one item to bill." : "Add at least one item.");
  if (items.some((i) => !i.name)) problems.push("Every item needs a name.");
  if (cp && calc.couponOk && !calc.couponOk.ok) problems.push(`Coupon ${cp.code}: ${calc.couponOk.reason}.`);
  if (isGst && !(gstPct !== "" && Number(gstPct) >= 0 && Number(gstPct) <= 100)) problems.push("GST should be a percentage between 0 and 100.");
  if (pay === "cash" && recv > 0 && recv < calc.total) problems.push("Amount received is less than the total.");
  if (pay === "split" && splitUsed < 2) problems.push("Split payment: enter amounts for at least two of cash, UPI and card.");
  else if (pay === "split" && splitOff !== 0) problems.push(`Split payment: the parts should add up to ${rupee(calc.total)}.`);
  if (phone && !okPhone(phone)) problems.push("Mobile should be a 10-digit number.");
  problems.push(...loy.problems);
  const ready = !problems.length && !busy;

  const complete = async (via: "wa" | "print" | "none", fmt?: PrintFormat) => {
    if (!ready) return;
    const w = via === "wa" ? window.open("about:blank", "_blank") : null;
    setBusy(true);
    const r = await act<Bill>("bill.create", {
      clientKey: billKey.current,
      source: mode,
      sessionId: f?.session.id,
      customerName: name,
      customerPhone: phone,
      items,
      couponCode: coupon || null,
      manualType: mType,
      manualValue: mVal,
      extra,
      orderType,
      packaging: packAmt,
      isGst,
      gstPercent: gstPct,
      payment: pay,
      received,
      cashAmount: splitCash,
      upiAmount: splitUpi,
      cardAmount: splitCard,
      ...(upiUsed ? { upiChannel: via } : {}),
      ...loy.payload,
      holds,
      part: leftOver.length || part ? part + 1 : 0,
      orderGroup: leftOver.length || part ? orderGroup || billKey.current : "",
    });
    setBusy(false);
    if (!r.ok) {
      w?.close();
      return;
    }
    const b = r.result;
    if (dob && okPhone(phone) && dob !== savedDob) await act("birthday.save", { phone, name, dob }); // best effort — the bill is already saved
    if (w) w.location.href = waLink(b.customerPhone, billText(b, shop, s.settings.publicUrl, earlierParts(b, s.bills)));
    if (via === "print") print(<Receipt b={b} earlier={earlierParts(b, s.bills)} shop={shop} details={s.settings} fmt={fmt} showLoyalty={s.loyaltyEarn.display.receiptSummary} />);
    setSaveOpen(false);
    setDone(b);
    if (leftOver.length) {
      /* Billed only the ticked items: the rest stay on screen for this customer's next bill. */
      const rest = leftOver.map((l) => ({ ...l, skip: false }));
      const keep = { name, phone, holds, heldId, part: part + 1, orderType, group: orderGroup || billKey.current, billed: [...billedBefore, { part: part + 1, invoiceNo: b.invoiceNo, items: items.filter((i) => !i.free).map((i) => ({ productId: i.productId, name: i.name, qty: i.qty })) }] };
      reset();
      setLines(rest);
      setName(keep.name);
      setPhone(keep.phone);
      setHolds(keep.holds);
      setPart(keep.part);
      setBilledBefore(keep.billed);
      setOrderGroup(keep.group);
      setOrderType(keep.orderType);
      if (keep.heldId) {
        setHeldId(keep.heldId);
        const draft: HeldDraft = { lines: rest, name: keep.name, phone: keep.phone, orderType: keep.orderType, pack: null, coupon: "", mType: "amount", mVal: "", extra: "", isGst: s.settings.gstDefault, part: keep.part, billedBefore: keep.billed, orderGroup: keep.group };
        await act("held.save", { id: keep.heldId, customerName: keep.name, customerPhone: keep.phone, total: rest.reduce((a, l) => a + (Number(l.price) || 0) * l.qty, 0), itemCount: rest.reduce((a, l) => a + l.qty, 0), holds: Math.max(1, keep.holds), draft });
      }
      toast({ kind: "info", title: `Part ${keep.part} billed — ${rest.length} item${rest.length === 1 ? "" : "s"} left for the next bill.` });
      return;
    }
    if (heldId) await act("held.delete", { id: heldId }); // fully billed: it leaves the held list
    reset();
  };

  /* ---------- hold ----------
     Hold parks this bill on the server (so it survives a refresh and shows on every counter) and clears the screen for
     the next customer. Resuming brings it back; anything added after that is marked as ordered after the hold. */
  const holdNow = async (): Promise<boolean> => {
    if (!filledLines.length || busy) return false;
    const draft: HeldDraft = { lines: filledLines, name, phone, orderType, pack, coupon, mType, mVal, extra, isGst, part, billedBefore, orderGroup };
    // unticked items are still part of what is held, so the shown total counts them too
    const total = leftOver.length ? round2(filledLines.reduce((a, l) => a + (Number(l.price) || 0) * l.qty, 0)) : calc.total;
    setBusy(true); // a double tap must not park the same bill twice
    const r = await act<HeldBill>("held.save", { id: heldId, customerName: name, customerPhone: phone, total, itemCount: filledLines.reduce((a, l) => a + l.qty, 0), holds: holds + 1, draft });
    setBusy(false);
    if (!r.ok) return false;
    toast({ kind: "ok", title: `On hold: ${name || phone || "Walk-in"}. Resume it from Held bills.` });
    reset();
    return true;
  };
  const resume = async (h: HeldBill) => {
    if (h.id === heldId || busy) return;
    if (filledLines.length) {
      const ok = await confirm({ title: "Hold the bill on screen?", body: `To open ${h.customerName || h.customerPhone || "this held bill"}, the bill you're working on goes on hold first.`, ok: "Hold it & open" });
      if (!ok || !(await holdNow())) return;
    }
    const dr = h.draft as Partial<HeldDraft>;
    const ls: Line[] = Array.isArray(dr.lines) && dr.lines.length ? dr.lines : [blank()];
    seqPast(ls.map((l) => l.key || 0)); // new lines must not reuse a resumed line's key
    reset();
    setMode("counter");
    setLines(ls.map((l) => ({ ...l, skip: false })));
    setName(dr.name ?? h.customerName);
    setPhone(dr.phone ?? h.customerPhone);
    setOrderType(dr.orderType === "takeaway" ? "takeaway" : "dine_in");
    setPack(dr.pack ?? null);
    setCoupon(dr.coupon ?? "");
    setMType(dr.mType === "percent" ? "percent" : "amount");
    setMVal(dr.mVal ?? "");
    setExtra(dr.extra ?? "");
    setIsGst(dr.isGst ?? s.settings.gstDefault);
    setPart(dr.part ?? 0);
    setBilledBefore(Array.isArray(dr.billedBefore) ? dr.billedBefore : []);
    setOrderGroup(dr.orderGroup ?? "");
    setHolds(h.holds);
    setHeldId(h.id);
  };
  const dropHeld = async (h: HeldBill) => {
    const ok = await confirm({ title: `Delete ${h.customerName || h.customerPhone || "this held bill"}?`, body: `Its ${h.itemCount} item${h.itemCount === 1 ? "" : "s"} (${rupee(h.total)}) are removed. Nothing has been billed.`, ok: "Delete", danger: true });
    if (!ok) return;
    const r = await act("held.delete", { id: h.id });
    if (r.ok && h.id === heldId) setHeldId(null);
  };

  const couponOptions = s.coupons.filter((c) => couponStatus(c) === "active" || c.code === coupon);

  return (
    <div className="adm-in rounded-[22px] bg-white p-4 shadow-[0_1px_3px_rgba(15,23,42,.06),0_8px_24px_-12px_rgba(15,23,42,.1)] sm:p-5">
      {/* ---------- header ---------- */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
        <div className="flex flex-wrap items-center gap-3">
          <span className="h-6 w-[4px] rounded-full bg-red-600" />
          <h1 className="adm-title text-[22px] leading-none text-slate-900">POS Billing Panel</h1>
          <span className="hidden h-5 w-px bg-slate-300 sm:block" />
          <span className="text-[13px] text-slate-500">Quick invoice generator &amp; database synced checkout</span>
        </div>
        {counterOnly ? (
          <span className="inline-flex items-center gap-2 rounded-full bg-emerald-50 px-3.5 py-1.5 text-[11.5px] font-extrabold uppercase tracking-wide text-emerald-700">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            Counter · walk-ins only
          </span>
        ) : (
          <div className="flex rounded-2xl bg-slate-100 p-1">
            {(
              [
                ["counter", "Counter (walk-in)", "bg-emerald-500"],
                ["tab", "Customer tab", "bg-red-500"],
              ] as const
            ).map(([m, t, dot]) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  if (m === mode) return;
                  setMode(m);
                  reset();
                }}
                className={cx("flex h-9 items-center gap-2 rounded-xl px-3.5 text-[12px] font-extrabold uppercase tracking-wide transition", mode === m ? "bg-white text-slate-900 shadow" : "text-slate-500 hover:text-slate-800")}
              >
                <span className={cx("h-2 w-2 rounded-full", dot)} />
                {t}
              </button>
            ))}
          </div>
        )}
      </div>

      {mode === "counter" && s.held.length > 0 && (
        <section className={cx(box, "mb-5 border-amber-200 bg-amber-50/30")}>
          <h2 className="mb-3 flex items-center gap-2.5 text-[16px] font-bold text-slate-900">
            <Icon name="clock" size={18} className="text-amber-600" /> Held bills
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[12px] font-extrabold text-amber-800">{s.held.length}</span>
          </h2>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {s.held.map((h) => {
              const open = h.id === heldId;
              return (
                <div key={h.id} className={cx("rounded-2xl border bg-white p-3", open ? "border-amber-400 ring-4 ring-amber-100" : "border-slate-200")}>
                  <div className="flex items-start justify-between gap-2">
                    <span className="min-w-0">
                      <b className="block truncate text-[15px] font-extrabold text-slate-900">{h.customerName || h.customerPhone || "Walk-in"}</b>
                      <span className="adm-num block truncate text-[11.5px] text-slate-500">
                        {h.customerName && h.customerPhone ? `${h.customerPhone} · ` : ""}
                        {h.itemCount} item{h.itemCount === 1 ? "" : "s"} · {ago(h.updatedAt, now)}
                      </span>
                    </span>
                    <span className="adm-num shrink-0 text-[15px] font-bold text-red-600">{rupee(h.total)}</span>
                  </div>
                  <div className="mt-2.5 flex items-center justify-between gap-2">
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10.5px] font-extrabold uppercase tracking-wide text-amber-800">
                      {open ? "On screen" : `Held ${h.holds}×`}
                    </span>
                    <span className="flex gap-1.5">
                      <button type="button" onClick={() => dropHeld(h)} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-red-600" aria-label="Delete held bill" title="Delete held bill">
                        <Icon name="trash" size={14} />
                      </button>
                      {!open && (
                        <Btn size="sm" kind="dark" onClick={() => resume(h)}>
                          Resume
                        </Btn>
                      )}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,1fr)_440px]">
        {/* ================= left ================= */}
        <div className="min-w-0 space-y-4">
          {mode === "tab" && (
            <section className={box}>
              <h2 className="mb-3 flex items-center gap-2.5 text-[16px] font-bold text-slate-900">
                <Icon name="tables" size={18} className="text-red-600" /> Select Open Tab
              </h2>
              {openTabs.length ? (
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 2xl:grid-cols-4">
                  {openTabs.map((x) => (
                    <button
                      key={x.session.id}
                      type="button"
                      onClick={() => pickTab(x)}
                      className={cx(
                        "relative rounded-2xl border p-3 text-left transition",
                        sel === x.session.id ? "border-slate-700 bg-slate-50 ring-4 ring-slate-100" : "border-slate-200 hover:border-slate-400",
                      )}
                    >
                      <span className="flex items-center justify-between">
                        <b className="block truncate text-[16px] font-extrabold text-slate-900">{x.session.customerName || "Guest"}</b>
                        {x.session.payClaimedAt ? <span className="adm-pulse h-2.5 w-2.5 rounded-full bg-emerald-500 text-emerald-500" title="Says they paid by UPI" /> : x.billRequested && <span className="adm-pulse h-2.5 w-2.5 rounded-full bg-amber-400 text-amber-400" title="Asked for the bill" />}
                      </span>
                      <span className="adm-num block text-[15px] font-bold text-red-600">{rupee(x.total)}</span>
                      <span className="adm-num block truncate text-[11.5px] text-slate-500">
                        {x.session.customerPhone} · {ago(x.session.openedAt, now)}
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="rounded-xl bg-slate-50 px-4 py-6 text-center text-[13px] text-slate-500">No open tabs right now. Tabs open automatically when a guest orders — or switch to Counter for a walk-in.</p>
              )}
              {stale && (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] text-amber-900">
                  <span>
                    <b>{whoIs(f!.session)}</b> has new activity since you opened it.
                  </span>
                  <Btn size="sm" kind="dark" icon="refresh" onClick={() => pickTab(f!)}>
                    Reload items
                  </Btn>
                </div>
              )}
              {lost && (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] text-amber-900">
                  <span>That tab was just closed from another screen.</span>
                  <Btn size="sm" onClick={() => reset()}>
                    Start over
                  </Btn>
                </div>
              )}
            </section>
          )}

          <section className={box}>
            <h2 className="mb-4 flex items-center gap-2.5 text-[16px] font-bold text-slate-900">
              <Icon name="users" size={18} className="text-red-600" /> Customer Details
            </h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="relative">
                <span className={lbl}>Customer name</span>
                <input
                  className={big}
                  value={name}
                  onChange={(e) => (setName(e.target.value), setSuggest("name"), setHiP(0))}
                  onFocus={() => setSuggest("name")}
                  onBlur={() => setSuggest(null)}
                  onKeyDown={suggestKeys}
                  placeholder="Enter name"
                  maxLength={60}
                  autoComplete="off"
                />
                {suggestList("name")}
              </label>
              <label className="relative">
                <span className={lbl}>Mobile number (WhatsApp)</span>
                <input
                  className={cx(big, phone && !okPhone(phone) && "border-amber-500")}
                  value={phone}
                  onChange={(e) => (setPhone(tenDigits(e.target.value)), setLSel(""), setLPts(""), setSuggest("phone"), setHiP(0))}
                  onFocus={() => setSuggest("phone")}
                  onBlur={() => setSuggest(null)}
                  onKeyDown={suggestKeys}
                  placeholder="Enter 10-digit number"
                  inputMode="numeric"
                  autoComplete="off"
                />
                {suggestList("phone")}
              </label>
              <label>
                <span className={lbl}>Birthday (optional)</span>
                <input className={big} type="date" max={shopToday(now)} value={dob} onChange={(e) => setDobEdit(e.target.value)} />
                <span className="mt-1 block text-[11px] text-slate-400">{dob && !okPhone(phone) ? "Add the mobile number to save this birthday." : "Saved for birthday offers (needs the mobile number)."}</span>
              </label>
            </div>
            <MemberStrip phone={phone} name={name} lk={loyal.lk} loading={loyal.loading} onEnrolled={loyal.reload} onJoined={setJoined} />
          </section>

          <section className={box}>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h2 className="flex items-center gap-2.5 text-[16px] font-bold text-slate-900">
                <Icon name="orders" size={18} className="text-red-600" /> Order Items
              </h2>
              <div className="flex flex-wrap gap-2">
                <Btn size="md" className="border-0 bg-slate-100 hover:bg-slate-200" onClick={() => setLines([blank(holds)])}>
                  Clear Order
                </Btn>
                <Btn size="md" kind="dark" icon="list" onClick={() => setPicking(true)}>
                  Pick from catalog
                </Btn>
                <Btn size="md" kind="soft" className="text-[14px] font-bold" onClick={() => setLines((ls) => [...ls, blank(holds)])}>
                  + Add Item
                </Btn>
              </div>
            </div>
            {billedBefore.length > 0 && (
              <div className="mb-3 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-[12.5px] text-slate-600">
                <b className="block text-[11px] uppercase tracking-[0.12em] text-slate-500">Already billed for this customer</b>
                {billedBefore.map((p) => (
                  <p key={p.invoiceNo} className="mt-1">
                    <b className="text-slate-800">Part {p.part}</b> · {p.invoiceNo}: {p.items.map((i) => `${i.qty}× ${i.name}`).join(", ")}
                  </p>
                ))}
              </div>
            )}
            {(ticking || holds > 0) && (
              <p className="mb-2.5 text-[12px] text-slate-500">
                {holds > 0 && <>This bill has been held {holds}× — items ordered since are marked <b className="text-amber-700">after hold</b>. </>}
                {ticking && <>Untick items to leave them for a separate bill{leftOver.length ? <b className="text-slate-700"> · {leftOver.length} left for later</b> : ""}.</>}
              </p>
            )}
            <div className="space-y-2 rounded-2xl border border-slate-100 bg-slate-50/70 p-3">
              {lines.map((l) => (
                <div key={l.key} className={cx("flex flex-wrap items-center gap-2 border-b border-slate-200/70 pb-2 last:border-0 last:pb-0 sm:flex-nowrap", l.skip && "opacity-50")}>
                  {ticking && (
                    <input
                      type="checkbox"
                      className="h-5 w-5 shrink-0 cursor-pointer accent-red-600"
                      checked={!l.skip}
                      disabled={!filled(l)}
                      onChange={(e) => setLine(l.key, { skip: !e.target.checked })}
                      aria-label={`Bill ${l.name || "this item"} now`}
                      title={l.skip ? "Left for a later bill — tick to bill it now" : "Billed now — untick to bill it later"}
                    />
                  )}
                  {!l.skip && (billedEarlier(l)?.length ?? 0) > 0 && <span className="order-first w-full sm:order-none sm:w-auto"><span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10.5px] font-extrabold uppercase tracking-wide text-rose-800" title="An earlier part of this order already billed this item">{"Already billed · Part " + billedEarlier(l)![0].part}</span></span>}
                  {!l.skip && twiceOf(l) && <span className="order-first w-full sm:order-none sm:w-auto"><span className="rounded-full bg-violet-100 px-2 py-0.5 text-[10.5px] font-extrabold uppercase tracking-wide text-violet-800" title="This item is on the bill more than once — check it isn't billed twice by mistake">{twiceOf(l)!.lines}× on bill</span></span>}
                  {!!l.held && <span className="order-first w-full sm:order-none sm:w-auto"><span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10.5px] font-extrabold uppercase tracking-wide text-amber-800" title="Ordered while the bill was on hold">+ after hold{l.held > 1 ? ` ${l.held}` : ""}</span></span>}
                  <input
                    className="h-10 min-w-[180px] flex-1 rounded-xl border border-slate-300 bg-white px-3 text-[14px] outline-none transition placeholder:text-slate-400 sm:min-w-0 focus:border-slate-400 focus:ring-4 focus:ring-slate-100"
                    placeholder="Item name / description…"
                    value={l.name}
                    onChange={(e) => setLine(l.key, { name: e.target.value })}
                  />
                  <button type="button" onClick={() => setPicker(l.key)} className="flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-[13px] font-bold text-slate-700 transition hover:bg-slate-100">
                    <Icon name="list" size={15} /> Catalog
                  </button>
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    inputMode="decimal"
                    className="h-10 w-24 shrink-0 rounded-xl border border-slate-300 bg-white px-3 text-[14px] outline-none focus:border-slate-400 focus:ring-4 focus:ring-slate-100"
                    placeholder="₹ Price"
                    value={l.price}
                    onChange={(e) => setLine(l.key, { price: e.target.value })}
                    aria-label="Price"
                  />
                  <div className="flex h-10 w-[112px] shrink-0 items-center overflow-hidden rounded-xl border border-slate-300 bg-white">
                    <button type="button" className="h-full w-8 text-[16px] font-bold text-slate-700 hover:bg-slate-50" onClick={() => setLine(l.key, { qty: Math.max(1, l.qty - 1) })} aria-label="Less">
                      −
                    </button>
                    <input
                      className="h-full w-full min-w-0 border-x border-slate-200 text-center text-[14px] font-bold outline-none"
                      value={l.qty}
                      inputMode="numeric"
                      onChange={(e) => setLine(l.key, { qty: Math.max(1, Math.min(999, parseInt(e.target.value.replace(/\D/g, "")) || 1)) })}
                      aria-label="Quantity"
                    />
                    <button type="button" className="h-full w-8 text-[16px] font-bold text-slate-700 hover:bg-slate-50" onClick={() => setLine(l.key, { qty: Math.min(999, l.qty + 1) })} aria-label="More">
                      +
                    </button>
                  </div>
                  <span className="adm-num w-[96px] shrink-0 text-right leading-tight" aria-label="Line total">
                    <b className="block text-[14px] text-slate-900">{rupee((Number(l.price) || 0) * l.qty)}</b>
                    {l.qty > 1 && Number(l.price) > 0 && <small className="block text-[11px] font-semibold text-slate-500">{rupee(Number(l.price) || 0)} / pc</small>}
                    {ptsOf(l.productId, Number(l.price) || 0) > 0 && <small className="block text-[11px] font-bold text-amber-700">+{ptsOf(l.productId, Number(l.price) || 0) * l.qty} pts</small>}
                  </span>
                  <button
                    type="button"
                    onClick={() => setLines((ls) => (ls.length > 1 ? ls.filter((x) => x.key !== l.key) : [blank(holds)]))}
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-slate-200 bg-slate-50 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
                    aria-label="Remove item"
                  >
                    <Icon name="trash" size={16} />
                  </button>
                </div>
              ))}
            </div>
          </section>
        </div>

        {/* ================= right: summary ================= */}
        <aside className="min-w-0 xl:sticky xl:top-6 xl:self-start">
          <div className={cx(box, "space-y-4")}>
            <div className="grid grid-cols-2 rounded-full border border-slate-200 bg-white p-1" role="group" aria-label="Order type">
              {(["dine_in", "takeaway"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={orderType === t}
                  onClick={() => setOrderType(t)}
                  className={cx("h-10 rounded-full text-[12.5px] font-extrabold uppercase tracking-wide transition", orderType === t ? "bg-slate-800 text-white shadow" : "text-slate-600 hover:text-slate-900")}
                >
                  {ORDER_TYPE_LABEL[t]}
                </button>
              ))}
            </div>
            <dl className="divide-y divide-slate-100 rounded-2xl border border-slate-100 bg-slate-50/70 px-4 text-[12px]">
              <div className="flex items-center justify-between py-3">
                <dt className="font-bold uppercase tracking-[0.12em] text-slate-400">Source</dt>
                <dd>{mode === "tab" ? <Badge tone="red">Customer tab</Badge> : <Badge tone="green">Counter</Badge>}</dd>
              </div>
              <div className="flex items-center justify-between gap-3 py-3">
                <dt className="font-bold uppercase tracking-[0.12em] text-slate-400">Order type</dt>
                <dd>{orderType === "takeaway" ? <Badge tone="amber">Takeaway</Badge> : <Badge tone="sky">Dine-in</Badge>}</dd>
              </div>
              <div className="flex items-center justify-between gap-3 py-3">
                <dt className="font-bold uppercase tracking-[0.12em] text-slate-400">Customer</dt>
                <dd className="truncate font-semibold text-slate-800">{name || "-"}</dd>
              </div>
              <div className="flex items-center justify-between py-3">
                <dt className="font-bold uppercase tracking-[0.12em] text-slate-400">Phone</dt>
                <dd className="font-semibold text-slate-800">{phone || "-"}</dd>
              </div>
              {(holds > 0 || leftOver.length > 0 || part > 0) && (
                <div className="flex items-center justify-between gap-3 py-3">
                  <dt className="font-bold uppercase tracking-[0.12em] text-slate-400">Hold</dt>
                  <dd className="flex flex-wrap justify-end gap-1.5">
                    {holds > 0 && <Badge tone="amber">Held {holds}×</Badge>}
                    {(leftOver.length > 0 || part > 0) && <Badge tone="sky">Part {part + 1}</Badge>}
                  </dd>
                </div>
              )}
              {f && (
                <div className="flex items-center justify-between py-3">
                  <dt className="font-bold uppercase tracking-[0.12em] text-slate-400">Opened</dt>
                  <dd className="font-semibold text-slate-800">{fmtTime(f.session.openedAt)}</dd>
                </div>
              )}
            </dl>

            {items.length ? (
              <ul className="adm-scroll max-h-56 space-y-2 overflow-y-auto pr-1 text-[13px]">
                {items.map((i, k) => (
                  <li key={k} className="flex items-start justify-between gap-3">
                    <span className="min-w-0 flex-1 truncate text-slate-700">
                      <b>{i.qty}×</b> {i.name || <em className="text-slate-400">unnamed</em>}
                      {(billedEarlier(i)?.length ?? 0) > 0 && <span className="ml-1.5 align-middle"><span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10.5px] font-extrabold uppercase tracking-wide text-rose-800" title="An earlier part of this order already billed this item">Already billed</span></span>}
                      {twiceOf(i) && <span className="ml-1.5 align-middle"><span className="rounded-full bg-violet-100 px-2 py-0.5 text-[10.5px] font-extrabold uppercase tracking-wide text-violet-800" title="This item is on the bill more than once — check it isn't billed twice by mistake">{twiceOf(i)!.lines}× on bill</span></span>}
                      {!!i.held && <span className="ml-1.5 align-middle"><span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10.5px] font-extrabold uppercase tracking-wide text-amber-800" title="Ordered while the bill was on hold">+ after hold</span></span>}
                    </span>
                    <span className="shrink-0 text-right leading-tight">
                      <b className="block">{rupee(i.price * i.qty)}</b>
                      {i.qty > 1 && <small className="block text-[11px] font-semibold text-slate-500">{rupee(i.price)} / pc</small>}
                      {!i.free && ptsOf(i.productId, i.price) > 0 && <small className="block text-[11px] font-bold text-amber-700">+{ptsOf(i.productId, i.price) * i.qty} pts</small>}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="py-3 text-center text-[12.5px] text-slate-400">No items added yet</p>
            )}

            {f?.session.payClaimedAt && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-[12.5px] leading-relaxed text-emerald-900">
                <b>Guest says they paid {rupee(f.session.payClaimedAmount)} by UPI</b> at {new Date(f.session.payClaimedAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}. Look for it in your UPI app{f.session.payClaimedRef ? ` (note ${f.session.payClaimedRef})` : ""}, then save this bill as UPI.
                {Math.abs(f.session.payClaimedAmount - calc.total) > 0.5 && <span className="font-semibold"> The bill now comes to {rupee(calc.total)}.</span>}
                <button type="button" className="ml-2 font-bold text-red-700 underline" onClick={() => act("tab.payclaim.clear", { id: f.session.id })}>
                  Not received
                </button>
              </div>
            )}

            <div className="border-t border-dashed border-slate-200 pt-4">
              <div className="mb-2 flex items-center justify-between">
                <span className="block text-[11px] font-bold uppercase tracking-[0.12em] text-slate-700">Apply coupon</span>
                <button type="button" className="text-[12px] font-extrabold text-red-600 hover:underline" onClick={() => setNewCp({ code: "", percent: "", minOrder: "" })}>
                  + New coupon
                </button>
              </div>
              {f?.session.couponCode && f.session.couponCode === coupon && <p className="mb-2 text-[12px] font-semibold text-sky-600">Applied by the guest from their phone.</p>}
              <select className="h-11 w-full rounded-xl border border-slate-300 bg-white px-4 text-[14px] font-semibold text-slate-800 outline-none focus:border-slate-400" value={coupon} onChange={(e) => setCoupon(e.target.value)}>
                <option value="">No Coupon</option>
                {(["all", "regular", "loyalty"] as const).map((aud) => {
                  const group = couponOptions.filter((c) => c.audience === aud);
                  if (!group.length) return null;
                  return (
                    <optgroup key={aud} label={{ all: "Everyone", regular: "Non-loyalty customers", loyalty: "Loyalty members" }[aud]}>
                      {group.map((c) => {
                        const ok = checkCoupon(c, calc.subtotal, phone, member);
                        return (
                          <option key={c.id} value={c.code} disabled={!ok.ok && c.code !== coupon}>
                            {c.code} — {c.percent}% off{c.minOrder ? ` (min ${rupee(c.minOrder)})` : ""}
                            {!ok.ok ? ` · ${ok.reason}` : ""}
                          </option>
                        );
                      })}
                    </optgroup>
                  );
                })}
              </select>
              {cp && calc.couponOk?.ok && <p className="mt-2 text-[12px] font-semibold text-emerald-600">{cp.code} applied — saves {rupee(calc.couponDiscount)}</p>}
              {cp && calc.couponOk && !calc.couponOk.ok && <p className="mt-2 text-[12px] font-semibold text-red-600">{calc.couponOk.reason}</p>}
            </div>

            <div className="border-t border-dashed border-slate-200 pt-4">
              <span className={lbl}>Manual discount</span>
              <div className="flex gap-2">
                <select className="h-11 w-[84px] rounded-xl border border-slate-300 bg-white px-3 text-[14px] font-bold outline-none focus:border-slate-400" value={mType} onChange={(e) => setMType(e.target.value as DiscountType)} aria-label="Discount type">
                  <option value="amount">₹</option>
                  <option value="percent">%</option>
                </select>
                <input type="number" min={0} inputMode="decimal" placeholder="0" className="h-11 flex-1 rounded-xl border border-slate-300 bg-white px-4 text-right text-[14px] outline-none focus:border-slate-400 focus:ring-4 focus:ring-slate-100" value={mVal} onChange={(e) => setMVal(e.target.value)} aria-label="Discount value" />
              </div>
            </div>

            <RedeemBox lk={loyal.lk} sel={lSel} setSel={chooseReward} pts={lPts} setPts={setLPts} info={loy} earn={earns} net={Math.max(0, calc.subtotal - calc.discount)} nameOf={(id) => s.products.find((p) => p.id === id)?.name ?? ""} />

            <GiftPanel ents={ents} added={addedGifts} toggle={toggleGift} products={s.products} />

            <dl className="space-y-3 border-t border-dashed border-slate-200 pt-4 text-[14px]">
              <div className="flex justify-between">
                <dt className="text-slate-600">
                  Subtotal ({calc.itemCount} items){isGst && <span className="ml-1.5 text-[10px] font-bold uppercase tracking-wide text-amber-800/70">excl. GST</span>}
                </dt>
                <dd className="font-semibold">{rupee(calc.subtotal)}</dd>
              </div>
              {calc.couponDiscount > 0 && (
                <div className="flex justify-between text-red-600">
                  <dt>Coupon {cp?.code}</dt>
                  <dd className="font-semibold">-{rupee(calc.couponDiscount)}</dd>
                </div>
              )}
              {calc.manualDiscount > 0 && (
                <div className="flex justify-between text-red-600">
                  <dt>Discount</dt>
                  <dd className="font-semibold">-{rupee(calc.manualDiscount)}</dd>
                </div>
              )}
              {giftItems.map((g) => (
                <div key={g.name + g.qty} className="flex justify-between text-emerald-700">
                  <dt>FREE GIFT · {g.qty} × {g.name}</dt>
                  <dd className="font-semibold">₹0</dd>
                </div>
              ))}
              {calc.rewardDiscount > 0 && (
                <div className="flex justify-between text-red-600">
                  <dt>Reward · {loy.rewardName}</dt>
                  <dd className="font-semibold">-{rupee(calc.rewardDiscount)}</dd>
                </div>
              )}
              {calc.pointsDiscount > 0 && (
                <div className="flex justify-between text-red-600">
                  <dt>Loyalty points ({loy.points} pts)</dt>
                  <dd className="font-semibold">-{rupee(calc.pointsDiscount)}</dd>
                </div>
              )}
              <div className="flex items-center justify-between">
                <dt className="text-slate-600">Extra charges</dt>
                <dd>
                  <input type="number" min={0} inputMode="decimal" placeholder="0" className="h-10 w-24 rounded-lg border border-slate-300 px-3 text-right text-[14px] outline-none focus:border-slate-400" value={extra} onChange={(e) => setExtra(e.target.value)} aria-label="Extra charges" />
                </dd>
              </div>
              {orderType === "takeaway" && (
                <div className="flex items-center justify-between">
                  <dt className="text-slate-600">
                    Packaging charges
                    {s.settings.packagingPer === "item" && s.settings.packagingCharge > 0 && pack === null && paidQty > 0 && <span className="block text-[11px] text-slate-400">{rupee(s.settings.packagingCharge)} × {paidQty} items</span>}
                  </dt>
                  <dd>
                    <input type="number" min={0} inputMode="decimal" placeholder="0" className="h-10 w-24 rounded-lg border border-slate-300 px-3 text-right text-[14px] outline-none focus:border-slate-400" value={pack ?? (packAuto ? String(packAuto) : "")} onChange={(e) => setPack(e.target.value)} aria-label="Packaging charges" />
                  </dd>
                </div>
              )}
            </dl>

            <div className="space-y-3 border-t border-dashed border-slate-200 pt-4">
              <div className="grid grid-cols-2 rounded-full border border-slate-200 bg-white p-1" role="group" aria-label="Bill type">
                {(
                  [
                    [false, "Non-GST bill"],
                    [true, "GST invoice"],
                  ] as const
                ).map(([g, t]) => (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={isGst === g}
                    onClick={() => setIsGst(g)}
                    className={cx("h-10 rounded-full text-[12.5px] font-extrabold uppercase tracking-wide transition", isGst === g ? "bg-slate-800 text-white shadow" : "text-slate-600 hover:text-slate-900")}
                  >
                    {t}
                  </button>
                ))}
              </div>
              {isGst && (
                <div className="flex items-center justify-between gap-3 text-[14px]">
                  <span className="font-bold text-slate-800">
                    GST <span className="text-[10px] font-bold uppercase tracking-wide text-amber-800/70">(added)</span>
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-1" title={`Shop rate is ${s.settings.gstRate}% (Settings → GST). Change it here for this bill only.`}>
                      <input type="number" min={0} max={100} step="0.5" inputMode="decimal" value={gstPct} onChange={(e) => setGstPct(e.target.value)} onBlur={() => gstPct === "" && setGstPct(String(s.settings.gstRate))} className="h-8 w-14 rounded-md border border-slate-300 bg-white px-1.5 text-right text-[14px] font-bold text-slate-800 outline-none focus:border-slate-500" aria-label="GST percent" />
                      <b className="text-[14px] text-slate-800">%</b>
                      {Number(gstPct) !== s.settings.gstRate && <button type="button" onClick={() => setGstPct(String(s.settings.gstRate))} className="ml-1 text-[11px] font-bold text-red-600 hover:underline" title="Back to the shop rate">reset</button>}
                    </span>
                    <b className="adm-num w-24 text-right font-semibold text-slate-700">{rupee(calc.gstAmount)}</b>
                  </span>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between border-t border-slate-200 pt-4">
              <span className="text-[15px] font-extrabold uppercase tracking-[0.04em] text-slate-900">Grand total</span>
              <b className="adm-num text-[22px] font-extrabold text-slate-900">{rupee(calc.total)}</b>
            </div>
            {isGst && calc.gstAmount > 0 && <p className="-mt-3 text-right text-[11.5px] text-slate-400">includes {rupee(calc.gstAmount)} GST on {rupee(calc.taxable)}</p>}

            <div className="rounded-2xl border border-slate-200 p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-slate-500">Payment</span>
                <div className="adm-scroll -mx-1 flex max-w-full gap-1 overflow-x-auto rounded-xl bg-slate-100 p-1">
                  {(["cash", "upi", "card", "split"] as const).map((p) => (
                    <button key={p} type="button" onClick={() => setPay(p)} className={cx("h-8 shrink-0 rounded-lg px-2.5 text-[12px] font-bold uppercase transition", pay === p ? "bg-white text-slate-900 shadow" : "text-slate-500")}>
                      {p}
                    </button>
                  ))}
                </div>
              </div>
              {pay === "cash" ? (
                <>
                  <span className="mb-2 block text-[12px] font-bold text-slate-700">Amount Received (₹)</span>
                  <input type="number" min={0} inputMode="decimal" placeholder={calc.total ? calc.total.toFixed(2) : "0.00"} className="h-12 w-full rounded-xl border border-slate-300 px-4 text-[18px] font-bold outline-none placeholder:text-slate-300 focus:border-slate-400 focus:ring-4 focus:ring-slate-100" value={received} onChange={(e) => setReceived(e.target.value)} />
                  {recv > 0 && (
                    <p className={cx("mt-2 flex justify-between text-[13px] font-semibold", change < 0 ? "text-red-600" : "text-emerald-600")}>
                      <span>{change < 0 ? "Still due" : "Change to return"}</span>
                      <span>{rupee(Math.abs(change))}</span>
                    </p>
                  )}
                </>
              ) : pay === "split" ? (
                <div className="space-y-2">
                  <p className="text-[12.5px] text-slate-500">Customer pays with two or more methods — enter how much of each. Tap “rest” to put the remaining amount in that box.</p>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        ["Cash", splitCash, setSplitCash, sCash],
                        ["UPI", splitUpi, setSplitUpi, sUpi],
                        ["Card", splitCard, setSplitCard, sCard],
                      ] as const
                    ).map(([label, val, set, n]) => (
                      <label key={label} className="min-w-0">
                        <span className="mb-1 flex items-center justify-between gap-1 text-[12px] font-bold text-slate-700">
                          {label} (₹)
                          {splitOff > 0 && (
                            <button type="button" onClick={(e) => (e.preventDefault(), set(String(round2(n + splitOff))))} className="text-[11px] font-extrabold text-red-600 hover:underline">
                              rest
                            </button>
                          )}
                        </span>
                        <input type="number" min={0} inputMode="decimal" placeholder="0.00" className="h-12 w-full min-w-0 rounded-xl border border-slate-300 px-3 text-[16px] font-bold outline-none focus:border-slate-400 focus:ring-4 focus:ring-slate-100" value={val} onChange={(e) => set(e.target.value)} />
                      </label>
                    ))}
                  </div>
                  {(sCash > 0 || sUpi > 0 || sCard > 0) && (
                    <p className={cx("flex justify-between text-[13px] font-semibold", splitOff === 0 ? "text-emerald-600" : "text-red-600")}>
                      <span>{splitOff === 0 ? "Adds up to the total" : splitOff > 0 ? "Still to collect" : "Over by"}</span>
                      <span>{splitOff === 0 ? rupee(calc.total) : rupee(Math.abs(splitOff))}</span>
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-[12.5px] text-slate-500">Collect {rupee(calc.total)} by {pay === "upi" ? "UPI" : "card"}, then complete the bill.</p>
              )}
              {upiUsed && (
                <label className="mt-3 block">
                  <span className="mb-1 block text-[11px] font-bold uppercase tracking-[0.12em] text-slate-500">UPI payment came through</span>
                  <select className="h-11 w-full rounded-xl border border-slate-300 bg-white px-4 text-[14px] font-semibold text-slate-800 outline-none focus:border-slate-400" value={via} onChange={(e) => setUpiVia(e.target.value as UpiChannel)}>
                    {UPI_CHANNELS.map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                  <span className="mt-1 block text-[11.5px] text-slate-500">Printed on the invoice and kept in reports, so payments from a WhatsApp link, the counter QR and a guest&apos;s phone can be told apart.</span>
                </label>
              )}
              {s.settings.upiId && (pay === "upi" ? calc.total : pay === "split" ? sUpi : 0) > 0 && (
                <UpiQrCard upi={{ id: s.settings.upiId, name: s.settings.upiName || shop, minutes: s.settings.upiQrMinutes, phone: s.settings.upiPhone }} amount={pay === "upi" ? calc.total : sUpi} shop={shop} label={pay === "upi" ? "Scan to pay" : "Scan to pay the UPI part:"} />
              )}
              {upiOn && calc.total > 0 && ((mode === "tab" && !!f) || okPhone(phone)) && (
                <div className="mt-3 space-y-2 rounded-2xl border border-dashed border-slate-300 p-3">
                  <span className="block text-[11px] font-bold uppercase tracking-[0.12em] text-slate-500">Ask the customer to pay by UPI</span>
                  {mode === "tab" && f && !approved && (
                    <>
                      <Btn kind="dark" className="w-full" onClick={approveBill}>
                        Approve bill {rupee(calc.total)} · show QR on the guest&apos;s phone
                      </Btn>
                      <p className="text-[11.5px] text-slate-500">Their phone shows the QR, UPI ID and this amount as soon as you approve. Set the discount, extra charges and GST first.</p>
                    </>
                  )}
                  {mode === "tab" && f && approved && (
                    <div className="space-y-2 rounded-xl bg-emerald-50 px-3 py-2.5 text-[12.5px] text-emerald-900">
                      <p>
                        <b>Approved {rupee(approved.amount)}</b> — the QR is on the guest&apos;s phone.
                      </p>
                      {Math.abs(approved.amount - calc.total) > 0.005 && (
                        <p className="font-semibold text-amber-800">
                          The bill now comes to {rupee(calc.total)}.{" "}
                          <button type="button" className="underline" onClick={approveBill}>
                            Approve {rupee(calc.total)} instead
                          </button>
                        </p>
                      )}
                      <button type="button" className="font-bold text-red-700 underline" onClick={withdrawBill}>
                        Withdraw approval
                      </button>
                    </div>
                  )}
                  {okPhone(phone) && (
                    <span className="flex gap-1.5">
<button type="button" onClick={() => sendPayLink()} className="inline-flex h-10 min-w-0 flex-1 items-center justify-center gap-2 rounded-xl border border-[#22c55e] bg-white text-[13px] font-bold text-[#16a34a] hover:bg-emerald-50">
                      <WaIcon size={16} /> Send payment link on WhatsApp
                    </button>
                      <button type="button" onClick={() => sendPayLink(true)} title="Edit the message before sending" aria-label="Edit WhatsApp message" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"><Icon name="edit" size={15} /></button>
                    </span>
                  )}
                </div>
              )}
            </div>

            {alreadyBilled.length > 0 && (
              <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12.5px] text-rose-900">
                <b>Already billed in an earlier part:</b> {alreadyBilled.map((a) => `${a.name} (${a.hits.map((h) => `${h.qty}× in Part ${h.part}`).join(", ")})`).join(", ")}. Remove or untick them unless the customer really ordered them again.
              </p>
            )}
            {repeated.length > 0 && (
              <p className="rounded-xl border border-violet-200 bg-violet-50 px-3 py-2 text-[12.5px] text-violet-900">
                <b>On this bill more than once:</b> {repeated.map((r) => `${r.name} (${r.lines} lines, ${r.qty} pcs)`).join(", ")}. Check it isn&apos;t billed twice by mistake.
              </p>
            )}
            {problems.length > 0 && (items.length > 0 || mode === "tab") && <p className="rounded-xl bg-slate-50 px-3 py-2 text-[12.5px] text-slate-600">{problems[0]}</p>}

            <div className="space-y-2">
              <div className={cx("grid gap-2", mode === "counter" && "grid-cols-[auto_1fr]")}>
                {mode === "counter" && (
                  <Btn size="lg" icon="clock" disabled={busy || !filledLines.length} onClick={() => holdNow()} className="uppercase" title="Park this bill and start the next customer's">
                    Hold
                  </Btn>
                )}
                <Btn size="lg" kind="red" disabled={!ready} onClick={() => setSaveOpen(true)} className="w-full uppercase">
                  {leftOver.length ? `Bill ${paidItems.length} of ${filledLines.length} items` : "Save order"}
                </Btn>
              </div>
              {mode === "tab" && f && <p className="pt-1 text-center text-[11.5px] text-slate-400">Completing closes {whoIs(f.session)}&apos;s tab — their next order starts a fresh one.</p>}
            </div>
          </div>
        </aside>
      </div>

      <Catalog
        open={picker !== null}
        onClose={() => setPicker(null)}
        title="Swap this line — pick one or more"
        addLabel="OK"
        onAdd={(picks) => {
          /* Tick as many items as you like, then OK: the first one takes the place of the
             line being swapped and the rest are added to the bill — merged into a line
             that already has the same item, otherwise as new lines. */
          const at = picker;
          setLines((ls) => {
            let next = [...ls];
            picks.forEach(({ productId, qty }, n) => {
              const prod = s.products.find((x) => x.id === productId);
              if (!prod) return;
              const same = next.findIndex((l) => l.productId === prod.id && (l.held ?? 0) === holds && !(n === 0 && l.key === at));
              if (same >= 0) {
                next[same] = { ...next[same], qty: Math.min(999, next[same].qty + qty) };
                if (n === 0 && at !== null && next.length > 1) next = next.filter((l) => l.key !== at); // the swapped line folded into the existing one
                return;
              }
              const line: Line = { key: ++seq, productId: prod.id, name: prod.name, price: String(prod.price), qty, ...(holds ? { held: holds } : {}) };
              const i = n === 0 && at !== null ? next.findIndex((l) => l.key === at) : -1;
              if (i >= 0) next[i] = { ...line, key: next[i].key, held: next[i].held };
              else next.push(line);
            });
            return next;
          });
          return true;
        }}
      />
      <Catalog
        open={picking}
        onClose={() => setPicking(false)}
        title="Pick items for this bill"
        addLabel="OK"
        onAdd={(picks) => {
          /* Each pick is a {productId, qty} from the catalog cart. For items
             the bill already has, bump the qty; otherwise add a fresh line.
             A blank starter line (name + price empty) is replaced instead of
             pushed down, so the first pick fills the row the user just saw. */
          setLines((ls) => {
            let next = [...ls];
            for (const { productId, qty } of picks) {
              const prod = s.products.find((x) => x.id === productId);
              if (!prod) continue;
              const existing = next.findIndex((l) => l.productId === prod.id && (l.held ?? 0) === holds); // after a hold, a repeat order is its own marked line
              if (existing >= 0) {
                next[existing] = { ...next[existing], qty: Math.min(999, next[existing].qty + qty) };
                continue;
              }
              const line: Line = { key: ++seq, productId: prod.id, name: prod.name, price: String(prod.price), qty, ...(holds ? { held: holds } : {}) };
              if (next.length === 1 && !next[0].name.trim() && !next[0].price) next = [line];
              else next.push(line);
            }
            return next;
          });
          return true;
        }}
      />

      <Modal open={saveOpen} onClose={() => setSaveOpen(false)} title="Save order">
        {(
          <div className="space-y-2">
            <p className="mb-1 text-[13px] text-slate-500">{rupee(calc.total)} · how do you want to finish this bill?</p>
            {leftOver.length > 0 && <p className="mb-1 rounded-xl bg-sky-50 px-3 py-2 text-[12.5px] text-sky-900">Part {part + 1}: only the ticked items. The other {leftOver.length} stay on screen for the next bill.</p>}
            <button
              type="button"
              disabled={!okPhone(phone) || busy}
              onClick={() => complete("wa")}
              className="flex h-12 w-full items-center gap-3 rounded-xl bg-[#22c55e] px-4 text-[14px] font-extrabold text-white transition hover:bg-[#16a34a] disabled:opacity-45"
            >
              <WaIcon size={20} /> Send to WhatsApp
              {!okPhone(phone) && <span className="ml-auto text-[11px] font-semibold opacity-90">needs a 10-digit mobile</span>}
            </button>
            <Btn size="lg" kind="dark" icon="print" disabled={busy} onClick={() => complete("print", parseFormat(s.settings.printFormat))} className="w-full justify-start">
              Print
            </Btn>
            <Btn size="lg" disabled={busy} onClick={() => complete("none")} className="w-full justify-start">
              Save bill
            </Btn>
          </div>
        )}
      </Modal>
      <PrintModal bill={printFor} onClose={() => setPrintFor(null)} />
      <Modal
        open={!!done}
        onClose={() => setDone(null)}
        title="Bill saved"
        footer={
          done && (
            <div className={cx("grid w-full gap-2", done.customerPhone ? "grid-cols-3" : "grid-cols-2")}>
              {done.customerPhone && (
                <span className="flex gap-1.5">
                  <a href={waLink(done.customerPhone, billText(done, shop, s.settings.publicUrl, earlierParts(done, s.bills)))} target="_blank" rel="noopener noreferrer" className="inline-flex h-10 min-w-0 flex-1 items-center justify-center gap-2 rounded-xl bg-[#22c55e] px-3 text-[13px] font-semibold text-white hover:bg-[#16a34a]">
                    <WaIcon size={16} /> WhatsApp
                  </a>
                  <WaEdit className="h-10 w-10 rounded-xl" to={done.customerPhone} text={() => billText(done, shop, s.settings.publicUrl, earlierParts(done, s.bills))} onSend={(t) => openWa(waLink(done.customerPhone, t))} />
                </span>
              )}
              <Btn icon="print" className="w-full" onClick={() => setPrintFor(done)}>
                Print receipt
              </Btn>
              <Btn kind="red" className="w-full" onClick={() => setDone(null)}>
                New bill
              </Btn>
            </div>
          )
        }
      >
        {done && (
          <div className="grid place-items-center gap-2 py-2 text-center">
            <span className="grid h-14 w-14 place-items-center rounded-full bg-emerald-50 text-emerald-600">
              <Icon name="check" size={28} stroke={2.6} />
            </span>
            <p className="font-bold text-slate-900">{done.invoiceNo}</p>
            <p className="adm-num text-[32px] font-extrabold">{rupee(done.total)}</p>
            <p className="text-[13px] text-slate-500">
              {done.source === "tab" ? `${whoIs(done)}'s tab is closed.` : "Counter sale recorded."}
              {done.change > 0 && ` Give back ${rupee(done.change)} change.`}
            </p>
            <SavedLoyalty bill={done} />
          </div>
        )}
      </Modal>
      {joined && <WelcomeStep joined={joined} onClose={() => setJoined(null)} />}
      <Modal
        open={!!newCp}
        onClose={() => setNewCp(null)}
        title="New coupon"
        footer={
          <>
            <Btn onClick={() => setNewCp(null)}>Cancel</Btn>
            <Btn kind="red" onClick={createCoupon} disabled={busy || !newCp?.code || !newCp?.percent}>
              Create &amp; apply
            </Btn>
          </>
        }
      >
        {newCp && (
          <div className="grid gap-4 sm:grid-cols-3">
            <label className="sm:col-span-1">
              <span className={lbl}>Code</span>
              <input className={cx(big, "uppercase")} value={newCp.code} maxLength={24} placeholder="SUMMER20" onChange={(e) => setNewCp({ ...newCp, code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })} />
            </label>
            <label>
              <span className={lbl}>Discount %</span>
              <input className={big} type="number" min={1} max={100} value={newCp.percent} onChange={(e) => setNewCp({ ...newCp, percent: e.target.value })} />
            </label>
            <label>
              <span className={lbl}>Min order ₹</span>
              <input className={big} type="number" min={0} value={newCp.minOrder} onChange={(e) => setNewCp({ ...newCp, minOrder: e.target.value })} />
            </label>
          </div>
        )}
      </Modal>
      {payDraft !== null && <WaCompose title="Edit the payment message" to={phone} text={payDraft} onSend={(t) => (openWa(waLink(phone, t)), setLinkSent(true))} onClose={() => setPayDraft(null)} />}
    </div>
  );
}
