"use client";

import { Fragment, useMemo, useRef, useState } from "react";
import type { AdminState, Product } from "@/lib/types";
import { pointsPerUnit } from "@/lib/loyalty/engine";
import { rupee } from "@/lib/money";
import { entries, leftoverOf, priceRange, stockSummary } from "@/lib/variants";
import { useAdmin } from "./Store";
import { Badge, Btn, Empty, Field, Icon, Kpi, Modal, Page, PageHead, SearchBox, Switch, cx, inputCls, downloadExcel } from "./kit";

const IMAGE_MAX_BYTES = 4 * 1024 * 1024; // 4 MB per image, as agreed with the client.
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const fileToDataUrl = (f: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onerror = () => reject(new Error("read failed"));
    r.onload = () => resolve(String(r.result ?? ""));
    r.readAsDataURL(f);
  });

/* A photo is shrunk in the browser before it is saved: at most 1200 px on its longest side, as WebP
   (keeps transparency), so even a 4 MB camera photo lands at a few hundred KB. Saves stay well under
   the server's request limit — a full-size photo (or several, one per variant) used to be refused.
   GIFs are kept as they are (they may be animated); a result bigger than the original is not used. */
const IMAGE_MAX_SIDE = 1200;
async function shrinkImage(f: File): Promise<string> {
  const original = await fileToDataUrl(f);
  if (f.type === "image/gif") return original;
  const img = new Image();
  img.src = original;
  await img.decode();
  const k = Math.min(1, IMAGE_MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(img.naturalWidth * k));
  c.height = Math.max(1, Math.round(img.naturalHeight * k));
  c.getContext("2d")?.drawImage(img, 0, 0, c.width, c.height);
  let out = c.toDataURL("image/webp", 0.82);
  if (!out.startsWith("data:image/webp")) out = c.toDataURL(f.type === "image/png" ? "image/png" : "image/jpeg", 0.82); // browsers without WebP export
  return out.length < original.length ? out : original;
}

type Form = {
  id?: string;
  name: string;
  category: string;
  price: string;
  track: boolean;
  stock: string;
  lowAt: string;
  /** loyalty points one unit earns; blank = the shop-wide rule (admin only) */
  loyaltyPoints: string;
  description: string;
  image: string;
  tags: string[];
  active: boolean;
  /** "This product has variants": `name` is then the family ("Popcorn") and each variant below is a real product */
  hasVariants: boolean;
  /** the family these variants were loaded from, so a removed variant can be deleted on save */
  oldFamily: string;
  variants: VForm[];
};

/** One variant card in the form. Its price, stock, points, picture and menu switch are its own. */
type VForm = { key: string; id?: string; name: string; price: string; track: boolean; stock: string; lowAt: string; loyaltyPoints: string; image: string; active: boolean };
const newKey = () => Math.random().toString(36).slice(2, 9);
const blankVariant = (): VForm => ({ key: newKey(), name: "", price: "", track: true, stock: "10", lowAt: "4", loyaltyPoints: "", image: "", active: true });
const variantOf = (p: Product): VForm => ({ key: p.id, id: p.id, name: p.variant, price: String(p.price), track: p.stock !== null, stock: p.stock === null ? "10" : String(p.stock), lowAt: String(p.lowAt), loyaltyPoints: p.loyaltyPoints === null ? "" : String(p.loyaltyPoints), image: p.image, active: p.active });

const EMPTY: Form = { name: "", category: "", price: "", track: true, stock: "10", lowAt: "4", loyaltyPoints: "", description: "", image: "", tags: [], active: true, hasVariants: false, oldFamily: "", variants: [] };
const thumb = (src: string) => (src.includes("images.unsplash.com") ? src.replace(/([?&])w=\d+/, "$1w=120") : src);

const th = "px-4 py-3.5 text-left text-[10.5px] font-bold uppercase tracking-[0.12em] text-slate-500 whitespace-nowrap";
const td = "px-4 py-3 text-[13px]";

/* Table-ish list of products — shown inside a KPI tile's modal when the user
   taps "Low stock", "Sold out" or "On the menu" to see what's behind the number. */
function ProductSummaryList({ products, empty, showStock, showStatus }: { products: Product[]; empty: string; showStock?: boolean; showStatus?: boolean }) {
  if (!products.length) return <p className="rounded-xl bg-slate-50 px-4 py-6 text-center text-[13px] text-slate-500">{empty}</p>;
  return (
    <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-100">
      {products.map((p) => (
        <li key={p.id} className="flex items-center gap-3 bg-white px-3 py-2.5">
          {p.image ? <img src={thumb(p.image)} alt="" className="h-10 w-10 shrink-0 rounded-lg object-cover" loading="lazy" /> : <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-slate-100 font-bold text-slate-400">{p.name[0]}</span>}
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13.5px] font-semibold text-slate-900">{p.name}</p>
            <p className="truncate text-[11.5px] text-slate-500">{p.category} · {rupee(p.price)}</p>
          </div>
          <div className="shrink-0 text-right text-[12px]">
            {showStock && (
              <span className={cx("adm-num font-bold", p.stock === 0 ? "text-red-600" : p.stock !== null && p.stock <= p.lowAt ? "text-amber-600" : "text-slate-700")}>
                {p.stock === null ? "∞" : p.stock} {p.stock !== null && "left"}
              </span>
            )}
            {showStatus && (p.active ? <Badge tone="green">On menu</Badge> : <Badge tone="slate">Hidden</Badge>)}
          </div>
        </li>
      ))}
    </ul>
  );
}

/* Per-product contribution to total stock value, biggest first — explains what
   makes up the Stock Value KPI. */
function StockValueBreakdown({ products }: { products: Product[] }) {
  const rows = products
    .filter((p) => p.stock !== null && p.stock > 0)
    .map((p) => ({ p, value: p.price * (p.stock ?? 0) }))
    .sort((a, b) => b.value - a.value);
  if (!rows.length) return <p className="rounded-xl bg-slate-50 px-4 py-6 text-center text-[13px] text-slate-500">Nothing is tracked yet — turn on stock tracking on a product to see its value here.</p>;
  const total = rows.reduce((a, r) => a + r.value, 0) || 1;
  return (
    <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-100">
      {rows.map(({ p, value }) => (
        <li key={p.id} className="bg-white px-3 py-2.5">
          <div className="flex items-center justify-between gap-3">
            <span className="min-w-0 truncate font-semibold text-slate-900">{p.name}</span>
            <b className="adm-num shrink-0 text-slate-900">{rupee(value)}</b>
          </div>
          <div className="mt-1 flex items-center gap-2 text-[11.5px] text-slate-500">
            <span className="shrink-0">{p.stock}× {rupee(p.price)}</span>
            <div className="h-1 flex-1 overflow-hidden rounded-full bg-slate-100">
              <div className="adm-fill h-full rounded-full bg-sky-500" style={{ width: `${(value / total) * 100}%` }} />
            </div>
            <span className="shrink-0 text-slate-400">{Math.round((value / total) * 100)}%</span>
          </div>
        </li>
      ))}
    </ul>
  );
}

/* Image chooser: one photo per product. Takes a file (up to 4 MB) and stores it
   as a base64 data URL on the product, or accepts a pasted link. The × button
   clears it. Everything stays on `form.image`, which both the form preview and
   the catalog already know how to render. */
function ImageField({ value, onChange, compact }: { value: string; onChange: (v: string) => void; compact?: boolean }) {
  const { toast } = useAdmin();
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const pickFile = async (f: File | null | undefined) => {
    if (!f) return;
    if (!IMAGE_TYPES.includes(f.type)) {
      toast({ kind: "err", title: "That file type is not supported.", body: "Use JPEG, PNG, WebP or GIF." });
      return;
    }
    if (f.size > IMAGE_MAX_BYTES) {
      toast({ kind: "err", title: "That image is too big.", body: `Keep it under 4 MB — this one is ${(f.size / 1024 / 1024).toFixed(1)} MB.` });
      return;
    }
    setBusy(true);
    try {
      onChange(await shrinkImage(f));
    } catch {
      toast({ kind: "err", title: "Couldn't read that image." });
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = ""; // let the same file be picked again after delete
    }
  };

  const uploaded = value.startsWith("data:");

  if (compact)
    return (
      <div className="flex flex-col gap-1.5">
        <input ref={fileRef} type="file" accept={IMAGE_TYPES.join(",")} className="hidden" onChange={(e) => pickFile(e.target.files?.[0])} />
        <Btn size="sm" kind="soft" onClick={() => fileRef.current?.click()} disabled={busy} className="w-full justify-center">
          {busy ? "…" : value ? "Replace" : "Upload"}
        </Btn>
        {value && (
          <Btn size="sm" kind="plain" onClick={() => onChange("")} className="w-full justify-center text-red-600 hover:bg-red-50">
            Remove
          </Btn>
        )}
      </div>
    );

  return (
    <div className="space-y-2">
      <input ref={fileRef} type="file" accept={IMAGE_TYPES.join(",")} className="hidden" onChange={(e) => pickFile(e.target.files?.[0])} />
      <div className="flex flex-wrap items-center gap-2">
        <Btn size="sm" kind="soft" icon="download" onClick={() => fileRef.current?.click()} disabled={busy}>
          {busy ? "Preparing…" : value ? "Replace image" : "Upload image"}
        </Btn>
        {value && (
          <Btn size="sm" kind="red" icon="trash" onClick={() => onChange("")}>
            Remove
          </Btn>
        )}
        <span className="text-[11.5px] text-slate-400">One image · up to 4 MB</span>
      </div>
      <input
        className={inputCls}
        value={uploaded ? "" : value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={uploaded ? "Uploaded image in use — clear it to paste a link" : "or paste an image URL (https://…)"}
        disabled={uploaded}
      />
    </div>
  );
}

/** The form card for one variant of a family — a 12-column grid that fills the form's width (2 columns on phones). */
function VariantCard({ v, i, family, admin, canRemove, autoPts, onChange, onRemove }: { v: VForm; i: number; family: string; admin: boolean; canRemove: boolean; autoPts: number; onChange: (v: VForm) => void; onRemove: () => void }) {
  const lab = "mb-1 block text-[11px] font-bold uppercase tracking-[0.12em] text-slate-600";
  const box = "flex h-10 items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5";
  const word = "text-[13px] font-semibold text-slate-700";
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <span className="min-w-0 truncate text-[10.5px] font-bold uppercase tracking-[0.14em] text-slate-400">
          Variant {i + 1}
          {v.name.trim() && <span className="ml-2 normal-case tracking-normal text-slate-500">· {family.trim() || "Product"} ({v.name.trim()})</span>}
        </span>
        <Btn size="sm" kind="plain" icon="trash" className="text-red-600 hover:bg-red-50" disabled={!canRemove} onClick={onRemove} title={canRemove ? "Remove this variant" : "A product needs at least one variant"}>
          Remove
        </Btn>
      </div>
      <div className="grid gap-4 sm:grid-cols-[92px_1fr]">
        <div className="flex flex-row items-start gap-3 sm:flex-col sm:gap-2">
          <span className="grid h-[92px] w-[92px] shrink-0 place-items-center overflow-hidden rounded-xl bg-slate-100">{v.image ? <img src={v.image} alt="" className="h-full w-full object-cover" /> : <span className="text-[10px] text-slate-400">No image</span>}</span>
          <div className="w-[92px]">
            <ImageField compact value={v.image} onChange={(img) => onChange({ ...v, image: img })} />
          </div>
        </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-12">
        {/* row 1 */}
        <Field label="Variant name *" className="col-span-2 md:col-span-5">
          <input className={inputCls} value={v.name} maxLength={40} onChange={(e) => onChange({ ...v, name: e.target.value })} placeholder="Small, Large, Masala…" />
        </Field>
        <Field label="Price (₹) *" className="md:col-span-3">
          <input className={inputCls} type="number" min={0} step="0.5" value={v.price} onChange={(e) => onChange({ ...v, price: e.target.value })} placeholder="40" />
        </Field>
        {admin ? (
          <Field label="Loyalty points" className="md:col-span-4" hint={`Blank = automatic (${autoPts} pts)`}>
            <input className={inputCls} type="number" min={0} step={1} inputMode="numeric" placeholder={`Automatic (${autoPts})`} value={v.loyaltyPoints} onChange={(e) => onChange({ ...v, loyaltyPoints: e.target.value })} />
          </Field>
        ) : (
          <p className="self-end rounded-xl bg-slate-50 px-3.5 py-2.5 text-[12px] text-slate-500 md:col-span-4">Loyalty points are set by the admin</p>
        )}

        {/* row 2 */}
        <div className={cx(v.track ? "md:col-span-3" : "md:col-span-6")}>
          <span className={lab}>Track stock</span>
          <div className={box}>
            <span className={word}>{v.track ? "On" : "Off"}</span>
            <Switch on={v.track} onChange={(t) => onChange({ ...v, track: t })} label={`Track stock for variant ${i + 1}`} />
          </div>
        </div>
        {v.track && (
          <>
            <Field label="In stock now" className="md:col-span-3">
              <input className={inputCls} type="number" min={0} value={v.stock} onChange={(e) => onChange({ ...v, stock: e.target.value })} />
            </Field>
            <Field label="Low stock at" className="md:col-span-3">
              <input className={inputCls} type="number" min={0} value={v.lowAt} onChange={(e) => onChange({ ...v, lowAt: e.target.value })} />
            </Field>
          </>
        )}
        <div className={cx(v.track ? "md:col-span-3" : "md:col-span-6")}>
          <span className={lab}>On menu</span>
          <div className={box}>
            <span className={word}>{v.active ? "Visible" : "Hidden"}</span>
            <Switch on={v.active} onChange={(a) => onChange({ ...v, active: a })} label={`Variant ${i + 1} on the menu`} />
          </div>
        </div>

      </div>
      </div>
    </div>
  );
}


type StockFilter = "all" | "menu" | "hidden" | "low" | "out";

/* What the screen should show the instant a stock button is pressed; the server
   confirms (and corrects, if it has to) in the background. */
const withStock = (id: string, next: (now: number) => number) => (st: AdminState): AdminState => ({
  ...st,
  products: st.products.map((p) => (p.id === id && p.stock !== null ? { ...p, stock: Math.max(0, next(p.stock)) } : p)),
});
const stepBy = (id: string, delta: number) => ({ optimistic: withStock(id, (n) => n + delta) });

function StockCell({ p }: { p: Product }) {
  const { act } = useAdmin();
  const [edit, setEdit] = useState<string | null>(null);
  if (p.stock === null)
    return (
      <span className="inline-flex items-center gap-2 text-slate-400">
        ∞ <span className="text-[11px]">untracked</span>
      </span>
    );
  const tone = p.stock <= 0 ? "text-red-600" : p.stock <= p.lowAt ? "text-amber-600" : "text-slate-900";
  const commit = () => {
    if (edit !== null && edit.trim() !== "" && Number(edit) !== p.stock) act("product.stock", { id: p.id, set: Number(edit) }, { optimistic: withStock(p.id, () => Number(edit)) });
    setEdit(null);
  };
  return (
    <span className="inline-flex items-center gap-1">
      <button type="button" className="grid h-7 w-7 place-items-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40" onClick={() => act("product.stock", { id: p.id, delta: -1 }, stepBy(p.id, -1))} disabled={p.stock <= 0} aria-label={`One less ${p.name}`}>
        <Icon name="minus" size={13} />
      </button>
      {edit !== null ? (
        <input
          autoFocus
          className="h-7 w-14 rounded-lg border border-slate-400 text-center text-[13px] font-bold outline-none"
          value={edit}
          inputMode="numeric"
          onChange={(e) => setEdit(e.target.value.replace(/\D/g, ""))}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
            if (e.key === "Escape") setEdit(null);
          }}
        />
      ) : (
        <button type="button" title="Click to set exact stock" className={cx("h-7 min-w-14 rounded-lg px-2 text-center text-[14px] font-extrabold hover:bg-slate-100", tone)} onClick={() => setEdit(String(p.stock))}>
          {p.stock}
        </button>
      )}
      <button type="button" className="grid h-7 w-7 place-items-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50" onClick={() => act("product.stock", { id: p.id, delta: 1 }, stepBy(p.id, 1))} aria-label={`One more ${p.name}`}>
        <Icon name="plus" size={13} />
      </button>
    </span>
  );
}

export default function InventoryPage() {
  const { s, act, confirm, toast, role } = useAdmin();
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("All");
  const [filter, setFilter] = useState<StockFilter>("all");
  const [form, setForm] = useState<Form | null>(null);
  const [openFams, setOpenFams] = useState<Set<string>>(new Set()); // families expanded in the list
  const [busy, setBusy] = useState(false);
  const [catEdit, setCatEdit] = useState<{ mode: "new" | "rename"; name: string } | null>(null);
  const [manageCats, setManageCats] = useState(false);
  const [renameOf, setRenameOf] = useState<string | null>(null);
  const [renaming, setRenaming] = useState("");
  const [move, setMove] = useState<{ p: Product; dir: "added" | "removed"; qty: string; note: string } | null>(null);

  /* categories in use, plus ones added from Manage categories that have no products yet */
  const cats = useMemo(() => Array.from(new Set([...s.products.map((p) => p.category), ...s.categories.map((c) => c.name)])), [s.products, s.categories]);
  const [newCat, setNewCat] = useState("");
  const low = s.products.filter((p) => p.stock !== null && p.stock > 0 && p.stock <= p.lowAt);
  const out = s.products.filter((p) => p.stock !== null && p.stock <= 0);
  const value = s.products.reduce((a, p) => a + (p.stock && p.stock > 0 ? p.stock * p.price : 0), 0);

  const list = s.products.filter((p) => {
    if (cat !== "All" && p.category !== cat) return false;
    if (q && !`${p.name} ${p.category} ${p.description}`.toLowerCase().includes(q.toLowerCase())) return false;
    if (filter === "menu") return p.active;
    if (filter === "hidden") return !p.active;
    if (filter === "low") return p.stock !== null && p.stock > 0 && p.stock <= p.lowAt;
    if (filter === "out") return p.stock !== null && p.stock <= 0;
    return true;
  })
    // A to Z, ignoring case, so a product is quick to find
    .sort((x, y) => x.name.localeCompare(y.name, undefined, { sensitivity: "base", numeric: true }));

  const leftover = useMemo(() => leftoverOf(s.products), [s.products]);
  const groups = useMemo(() => entries(list, false), [list]);
  const toggleFam = (fam: string) =>
    setOpenFams((cur) => {
      const n = new Set(cur);
      const k = fam.toLowerCase();
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  const open = (p?: Product, fam?: Product[]) => {
    setCatEdit(null);
    openForm(p, fam);
  };
  const openForm = (p?: Product, fam?: Product[]) =>
    setForm(
      fam && fam.length
        ? {
            ...EMPTY,
            name: fam[0].family,
            category: fam[0].category,
            description: fam[0].description,
            tags: fam[0].tags,
            hasVariants: true,
            oldFamily: fam[0].family,
            variants: fam.map(variantOf),
          }
        : p
          ? {
              id: p.id,
              name: p.name,
              category: p.category,
              price: String(p.price),
              track: p.stock !== null,
              stock: p.stock === null ? "10" : String(p.stock),
              lowAt: String(p.lowAt),
              loyaltyPoints: p.loyaltyPoints === null ? "" : String(p.loyaltyPoints),
              description: p.description,
              image: p.image,
              tags: p.tags,
              active: p.active,
              hasVariants: false,
              oldFamily: "",
              variants: [],
            }
          : { ...EMPTY, category: cat !== "All" ? cat : cats[0] ?? "" },
    );

  /* The "This product has variants" switch. Turning it on keeps what is already typed as the first variant, so nothing is
     duplicated; turning it off (only for a product that was never a family) brings the first variant back. */
  const toggleVariants = (on: boolean) => {
    if (!form) return;
    if (on) {
      const first: VForm = { key: newKey(), id: form.id, name: "", price: form.price, track: form.track, stock: form.stock, lowAt: form.lowAt, loyaltyPoints: form.loyaltyPoints, image: form.image, active: form.active };
      setForm({ ...form, hasVariants: true, variants: [first, blankVariant()] });
    } else {
      const f = form.variants[0];
      setForm({ ...form, hasVariants: false, variants: [], ...(f ? { id: f.id, price: f.price, track: f.track, stock: f.stock, lowAt: f.lowAt, loyaltyPoints: f.loyaltyPoints, image: f.image, active: f.active } : {}) });
    }
  };
  const setVariant = (k: string, v: VForm) => form && setForm({ ...form, variants: form.variants.map((x) => (x.key === k ? v : x)) });

  const applyCat = () => {
    if (!catEdit || !form) return;
    const name = catEdit.name.trim();
    if (!name) return;
    setForm({ ...form, category: name });
    setCatEdit(null);
  };

  const exportProducts = () =>
    downloadExcel(`inventory-${new Date().toISOString().slice(0, 10)}.xlsx`, [
      {
        name: "Products",
        rows: [
          ["Name", "Product", "Variant", "Category", "Price", "Stock", "Low-stock alert at", "Status", "Loyalty points / item", "On menu", "Description"],
          ...s.products.map((p) => [p.name, p.family || p.name, p.variant, p.category, p.price, p.stock === null ? "Not tracked" : p.stock, p.stock === null ? "" : p.lowAt, p.stock === null ? "Always available" : p.stock <= 0 ? "Sold out" : p.stock <= p.lowAt ? "Low" : "In stock", p.loyaltyPoints === null ? "Automatic" : p.loyaltyPoints, p.active ? "Yes" : "No", p.description]),
        ],
      },
    ]);

  const addCategory = async () => {
    const name = newCat.trim();
    if (!name) return;
    const r = await act("category.add", { name });
    if (r.ok) {
      setNewCat("");
      toast({ kind: "ok", title: `${name} added` });
    }
  };

  const renameCat = async (from: string) => {
    const to = renaming.trim();
    setRenaming("");
    setRenameOf(null);
    if (!to || to === from) return;
    const r = await act("category.rename", { from, to });
    if (r.ok) {
      toast({ kind: "ok", title: `Renamed to ${to}` });
      if (cat === from) setCat(to);
    }
  };

  const moveQty = Math.floor(Number(move?.qty) || 0);
  const moveBad = !move || moveQty <= 0 || (move.dir === "removed" && moveQty > (move.p.stock ?? 0));
  /* The modal closes and the number changes at once; if the server refuses, the form
     comes back with what was typed. */
  const saveMove = async () => {
    if (!move || moveBad) return;
    const m = move;
    const delta = m.dir === "added" ? moveQty : -moveQty;
    setMove(null);
    const r = await act("product.stock", { id: m.p.id, delta, move: m.dir, note: m.note }, stepBy(m.p.id, delta));
    if (r.ok) toast({ kind: "ok", title: `${m.dir === "added" ? "Added" : "Removed"} ${Math.abs(delta)} ${m.dir === "added" ? "to" : "from"} ${m.p.name}` });
    else setMove(m);
  };

  const save = async () => {
    if (!form) return;
    setBusy(true);
    if (form.hasVariants) {
      const r = await act<Product[]>("product.family.save", {
        family: form.name.trim(),
        oldFamily: form.oldFamily,
        category: form.category,
        description: form.description,
        tags: [], // Bestseller / New tags are no longer used
        variants: form.variants.map((v) => ({ id: v.id, name: v.name.trim(), price: v.price, stock: v.track ? v.stock : null, lowAt: v.lowAt, image: v.image, active: v.active, loyaltyPoints: v.loyaltyPoints })),
      });
      setBusy(false);
      if (r.ok) {
        toast({ kind: "ok", title: `${form.name.trim()} saved with ${form.variants.length} variant${form.variants.length === 1 ? "" : "s"}` });
        setForm(null);
      }
      return;
    }
    const r = await act<Product>("product.save", { ...form, stock: form.track ? form.stock : null, family: "", variant: "" });
    setBusy(false);
    if (r.ok) {
      if (!r.pending) toast({ kind: "ok", title: form.id ? `${r.result.name} saved` : `${r.result.name} added${r.result.active ? " to the menu" : ""}` });
      setForm(null);
    }
  };

  /* one product row — a variant is shown the same way, indented under its family */
  const row = (p: Product, nested: boolean) => (
                <tr key={p.id} className={cx("border-b border-slate-100 last:border-0 hover:bg-slate-50/50", !p.active && "opacity-60", nested && "bg-white")}>
                  <td className={td}>
                    <div className={cx("flex items-center gap-3", nested && "pl-9")}>
                      {p.image ? <img src={thumb(p.image)} alt="" className="h-11 w-11 rounded-xl object-cover" loading="lazy" /> : <span className="grid h-11 w-11 place-items-center rounded-xl bg-slate-100 font-bold text-slate-400">{(nested ? p.variant : p.name)[0]}</span>}
                      <div className="min-w-0">
                        <p className="flex items-center gap-2 font-semibold text-slate-900">
                          {nested ? p.variant : p.name}
                          {!nested && leftover(p) && <Badge tone="slate">Hidden from sale</Badge>}
                        </p>
                        <p className="mt-0.5 flex flex-wrap gap-1">
                          {p.stock !== null && p.stock <= 0 ? <Badge tone="red">Sold out</Badge> : p.stock !== null && p.stock <= p.lowAt ? <Badge tone="amber">Low</Badge> : null}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className={cx(td, "text-slate-600")}>{p.category}</td>
                  <td className={cx(td, "font-bold text-slate-900")}>{rupee(p.price)}</td>
                  <td className={td}>
                    <StockCell p={p} />
                  </td>
                  <td className={td}>
                    <Switch on={p.active} onChange={() => act("product.toggle", { id: p.id })} label={`${p.name} on the menu`} />
                  </td>
                  <td className={cx(td, "text-right")}>
                    <span className="inline-flex gap-1">
                      {p.stock !== null && (
                        <Btn size="sm" kind="plain" icon="box" onClick={() => setMove({ p, dir: "added", qty: "", note: "" })}>
                          Stock in/out
                        </Btn>
                      )}
                      <Btn size="sm" kind="plain" icon="edit" onClick={() => (p.family ? open(undefined, s.products.filter((v) => v.family.toLowerCase() === p.family.toLowerCase())) : open(p))} disabled={!!p.family && role !== "admin"} title={p.family && role !== "admin" ? "Only the admin can edit variants" : undefined}>
                        Edit
                      </Btn>
                      {role === "admin" && (
                      <Btn
                        size="sm"
                        kind="plain"
                        className="text-red-600 hover:bg-red-50"
                        onClick={async () => {
                          if (await confirm({ title: `Delete ${p.name}?`, body: "It disappears from the menu and catalog, and its stock movement history is deleted too. Past orders and bills keep their copy of what was sold. To hide it for a while, switch “On menu” off instead.", ok: "Delete", danger: true }))
                            act("product.delete", { id: p.id });
                        }}
                        aria-label={`Delete ${p.name}`}
                      >
                        <Icon name="trash" size={14} />
                      </Btn>
                      )}
                    </span>
                  </td>
                </tr>
  );

  return (
    <Page>
      <PageHead
        title="Inventory"
        sub="Only products that are on the menu show up on the guest menu."
        right={
          <span className="flex flex-wrap gap-2">
            <Btn icon="download" onClick={exportProducts} disabled={!s.products.length}>
              Download Excel
            </Btn>
            <Btn icon="edit" onClick={() => setManageCats(true)}>
              Manage categories
            </Btn>
            <Btn kind="red" icon="plus" onClick={() => open()}>
              Add product
            </Btn>
          </span>
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <Kpi
          label="On the menu"
          value={`${s.products.filter((p) => p.active).length} / ${s.products.length}`}
          hint="Visible to guests"
          icon="box"
          tone="emerald"
          details={<ProductSummaryList products={s.products} empty="No products yet." showStatus />}
        />
        <Kpi
          label="Low stock"
          value={low.length}
          hint="At or below alert level"
          icon="alert"
          tone={low.length ? "amber" : "slate"}
          details={<ProductSummaryList products={low} empty="Nothing is running low — stock levels look healthy." showStock />}
        />
        <Kpi
          label="Sold out"
          value={out.length}
          hint="Shown as sold out"
          icon="x"
          tone={out.length ? "red" : "slate"}
          details={<ProductSummaryList products={out} empty="Nothing is sold out right now." showStock />}
        />
        <Kpi
          label="Stock value"
          value={rupee(value)}
          hint="Tracked stock at menu price"
          icon="rupee"
          tone="sky"
          details={<StockValueBreakdown products={s.products} />}
        />
      </div>

      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="adm-scroll flex min-w-0 flex-1 items-center gap-2 overflow-x-auto pb-1">
          {["All", ...cats].map((c) => {
            const n = c === "All" ? s.products.length : s.products.filter((p) => p.category === c).length;
            const on = cat === c;
            return (
              <button
                key={c}
                type="button"
                onClick={() => setCat(c)}
                className={cx(
                  "inline-flex h-9 shrink-0 items-center gap-2 rounded-full border px-4 text-[12.5px] font-semibold transition",
                  on
                    ? "border-slate-900 bg-slate-900 text-white shadow-[0_4px_14px_-6px_rgba(15,23,42,.6)]"
                    : "border-transparent bg-slate-100 text-slate-600 hover:border-slate-200 hover:bg-slate-50",
                )}
              >
                <span className="truncate">{c}</span>
                <span className={cx("adm-num rounded-full px-1.5 py-0.5 text-[10.5px] font-bold tabular-nums", on ? "bg-white/15 text-white/90" : "bg-white text-slate-500")}>{n}</span>
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
          <select className="h-11 rounded-full border border-slate-200 bg-white px-4 text-[13px] font-semibold text-slate-700 outline-none focus:border-slate-400" value={filter} onChange={(e) => setFilter(e.target.value as StockFilter)} aria-label="Filter">
            <option value="all">All products</option>
            <option value="menu">On the menu</option>
            <option value="hidden">Hidden</option>
            <option value="low">Low stock</option>
            <option value="out">Sold out</option>
          </select>
          <SearchBox value={q} onChange={setQ} placeholder="Search products…" className="w-full sm:w-64" />
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-100 shadow-[0_2px_10px_-2px_rgba(15,23,42,.08)]">
        <div className="adm-scroll overflow-x-auto">
          <table className="w-full min-w-[860px]">
            <thead className="bg-slate-50">
              <tr>
                <th className={th}>Product</th>
                <th className={th}>Category</th>
                <th className={th}>Price</th>
                <th className={th}>Stock</th>
                <th className={th}>On menu</th>
                <th className={cx(th, "text-right")}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((e) => {
                if (e.family === null) return row(e.item, false);
                const items = e.items;
                const fam = e.family;
                const isOpen = openFams.has(fam.toLowerCase());
                const { min, max } = priceRange(items);
                const sum = stockSummary(items);
                const menuN = items.filter((v) => v.active).length;
                const all = s.products.filter((v) => v.family.toLowerCase() === fam.toLowerCase());
                return (
                  <Fragment key={"fam:" + fam}>
                    <tr className={cx("cursor-pointer border-b border-slate-100 bg-slate-50/40 hover:bg-slate-50", menuN === 0 && "opacity-60")} onClick={() => toggleFam(fam)}>
                      <td className={td}>
                        <div className="flex items-center gap-3">
                          <Icon name="chevron" size={14} className={cx("shrink-0 text-slate-400 transition", isOpen ? "rotate-90" : "")} />
                          {items[0].image ? <img src={thumb(items[0].image)} alt="" className="h-11 w-11 rounded-xl object-cover" loading="lazy" /> : <span className="grid h-11 w-11 place-items-center rounded-xl bg-slate-100 font-bold text-slate-400">{fam[0]}</span>}
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900">{fam}</p>
                            <p className="mt-0.5 flex flex-wrap gap-1">
                              <Badge tone="sky">{items.length} variant{items.length === 1 ? "" : "s"}</Badge>
                              {sum.out > 0 && <Badge tone="red">{sum.out} sold out</Badge>}
                              {sum.low > 0 && <Badge tone="amber">{sum.low} low</Badge>}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className={cx(td, "text-slate-600")}>{items[0].category}</td>
                      <td className={cx(td, "font-bold text-slate-900")}>{min === max ? rupee(min) : `${rupee(min)} – ${rupee(max)}`}</td>
                      <td className={td}>{sum.total === null ? <span className="text-slate-400">∞ untracked</span> : <b className="adm-num text-[14px] text-slate-900">{sum.total} <span className="text-[11px] font-semibold text-slate-400">total</span></b>}</td>
                      <td className={cx(td, "text-[12px] font-semibold text-slate-500")}>{menuN} of {items.length} on menu</td>
                      <td className={cx(td, "text-right")} onClick={(ev) => ev.stopPropagation()}>
                        <span className="inline-flex gap-1">
                          {role === "admin" && (
                            <Btn size="sm" kind="plain" icon="edit" onClick={() => open(undefined, all)}>
                              Edit
                            </Btn>
                          )}
                          {role === "admin" && (
                            <Btn
                              size="sm"
                              kind="plain"
                              className="text-red-600 hover:bg-red-50"
                              onClick={async () => {
                                if (await confirm({ title: `Delete ${fam} and its ${all.length} variants?`, body: "Every variant disappears from the menu and catalog, and their stock movement history is deleted too. Past orders and bills keep their copy of what was sold. To hide them for a while, switch “On menu” off instead.", ok: "Delete all", danger: true }))
                                  for (const v of all) await act("product.delete", { id: v.id });
                              }}
                              aria-label={`Delete ${fam}`}
                            >
                              <Icon name="trash" size={14} />
                            </Btn>
                          )}
                        </span>
                      </td>
                    </tr>
                    {isOpen && items.map((v) => row(v, true))}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
          {!list.length && (
            <Empty icon="box" title={s.products.length ? "No products match" : "Your inventory is empty"}>
              {s.products.length ? "Try another filter." : "Add products — they appear on the guest menu straight away."}
            </Empty>
          )}
        </div>
      </div>

      <Modal
        open={!!move}
        onClose={() => setMove(null)}
        title={move ? `Stock in / out · ${move.p.name}` : ""}
        footer={
          <>
            <Btn onClick={() => setMove(null)}>Cancel</Btn>
            <Btn kind="red" disabled={moveBad} onClick={saveMove}>
              {move?.dir === "removed" ? "Remove stock" : "Add stock"}
            </Btn>
          </>
        }
      >
        {move && (
          <div className="space-y-4">
            <p className="text-[13px] text-slate-500">
              In stock now: <b className="text-slate-900">{move.p.stock}</b> · every change is written to the Stock movement timeline.
            </p>
            <div className="flex gap-1 rounded-xl bg-slate-100 p-1">
              {(
                [
                  ["added", "Add stock"],
                  ["removed", "Remove stock"],
                ] as const
              ).map(([d, t]) => (
                <button key={d} type="button" onClick={() => setMove({ ...move, dir: d })} className={cx("h-9 flex-1 rounded-lg text-[13px] font-bold transition", move.dir === d ? "bg-white text-slate-900 shadow" : "text-slate-500")}>
                  {t}
                </button>
              ))}
            </div>
            <Field label="Quantity">
              <input className={inputCls} type="number" min={1} autoFocus inputMode="numeric" value={move.qty} onChange={(e) => setMove({ ...move, qty: e.target.value })} placeholder="e.g. 24" />
            </Field>
            {move.dir === "removed" && moveQty > (move.p.stock ?? 0) && <p className="text-[12.5px] font-semibold text-red-600">Only {move.p.stock} in stock.</p>}
            <Field label={move.dir === "added" ? "Note (supplier, invoice…)" : "Reason (wastage, damaged, own use…)"}>
              <input className={inputCls} maxLength={120} value={move.note} onChange={(e) => setMove({ ...move, note: e.target.value })} placeholder={move.dir === "added" ? "Fresh batch from the kitchen" : "Dropped / expired"} />
            </Field>
          </div>
        )}
      </Modal>

      <Modal open={manageCats} onClose={() => setManageCats(false)} title="Manage categories" footer={<Btn onClick={() => setManageCats(false)}>Done</Btn>}>
        <div className="mb-3 flex gap-2">
          <input className={inputCls} value={newCat} maxLength={40} placeholder="New category, e.g. Shakes" onChange={(e) => setNewCat(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addCategory()} />
          <Btn kind="red" icon="plus" disabled={!newCat.trim()} onClick={addCategory}>
            Add
          </Btn>
        </div>
        <ul className="grid gap-2">
          {cats.map((c) => (
            <li key={c} className="flex items-center gap-3 rounded-xl border border-slate-100 px-4 py-2.5">
              {renameOf === c ? (
                <>
                  <input className={inputCls} autoFocus value={renaming} maxLength={40} onChange={(e) => setRenaming(e.target.value)} onKeyDown={(e) => e.key === "Enter" && renameCat(c)} />
                  <Btn size="sm" kind="red" disabled={!renaming.trim()} onClick={() => renameCat(c)}>
                    Save
                  </Btn>
                  <Btn size="sm" onClick={() => setRenameOf(null)}>
                    Cancel
                  </Btn>
                </>
              ) : (
                <>
                  <span className="flex-1 font-semibold text-slate-800">{c}</span>
                  <span className="text-[12px] text-slate-500">{s.products.filter((p) => p.category === c).length} items</span>
                  <Btn
                    size="sm"
                    kind="plain"
                    icon="edit"
                    onClick={() => {
                      setRenameOf(c);
                      setRenaming(c);
                    }}
                  >
                    Rename
                  </Btn>
                  {role === "admin" && !s.products.some((p) => p.category === c) && (
                    <Btn size="sm" kind="plain" className="text-red-600" onClick={() => act("category.delete", { name: c })}>
                      Remove
                    </Btn>
                  )}
                </>
              )}
            </li>
          ))}
          {!cats.length && <p className="text-[13px] text-slate-500">No categories yet — add one above.</p>}
        </ul>
      </Modal>

      <Modal
        open={!!form}
        onClose={() => setForm(null)}
        title={form?.id || form?.oldFamily ? "Edit product" : "Add product"}
        wide
        footer={
          <>
            <Btn onClick={() => setForm(null)}>Cancel</Btn>
            <Btn kind="red" disabled={busy || !form?.name.trim() || (form?.hasVariants ? !form.variants.length || form.variants.some((v) => !v.name.trim() || v.price === "") : form?.price === "")} onClick={save}>
              {form?.id || form?.oldFamily ? "Save product" : "Add product"}
            </Btn>
          </>
        }
      >
        {form && (
          <div className={cx("grid gap-5", !form.hasVariants && "md:grid-cols-[1fr_220px]")}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name *">
                <input className={inputCls} value={form.name} maxLength={form.hasVariants ? 60 : 80} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={form.hasVariants ? "Popcorn" : "Crispy Veg Burger"} />
              </Field>
              <Field label="Category *">
                <select className={inputCls} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                  {!form.category && <option value="">Select category…</option>}
                  {(form.category && !cats.includes(form.category) ? [...cats, form.category] : cats).map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                {catEdit ? (
                  <div className="mt-2 flex gap-2">
                    <input className={inputCls} autoFocus value={catEdit.name} maxLength={40} onChange={(e) => setCatEdit({ ...catEdit, name: e.target.value })} placeholder={catEdit.mode === "new" ? "New category name" : "Rename category"} />
                    <Btn size="sm" kind="red" disabled={!catEdit.name.trim()} onClick={applyCat}>
                      OK
                    </Btn>
                    <Btn size="sm" onClick={() => setCatEdit(null)}>
                      Cancel
                    </Btn>
                  </div>
                ) : (
                  <div className="mt-1.5 flex gap-3 text-[12px] font-semibold text-sky-700">
                    <button type="button" onClick={() => setCatEdit({ mode: "new", name: "" })}>
                      + New
                    </button>
                  </div>
                )}
              </Field>
              {(role === "admin" || !form.id) && (
                <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-100 p-4 sm:col-span-2">
                  <span>
                    <b className="block text-[13px] text-slate-800">This product has variants</b>
                    <span className="text-[12px] text-slate-500">Like Popcorn in Small, Regular and Large — each with its own picture, price, stock, alert and loyalty points.</span>
                  </span>
                  <Switch on={form.hasVariants} onChange={toggleVariants} label="This product has variants" />
                </div>
              )}
              {!form.hasVariants && (
                <>
              <Field label="Price (₹) *">
                <input className={inputCls} type="number" min={0} step="0.5" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} placeholder="140" />
              </Field>
              <div className="rounded-2xl border border-slate-100 p-4 sm:col-span-2">
                <div className="flex items-center justify-between gap-3">
                  <span>
                    <b className="block text-[13px] text-slate-800">Track stock</b>
                    <span className="text-[12px] text-slate-500">Off for made-to-order items like coffee — they never sell out.</span>
                  </span>
                  <Switch on={form.track} onChange={(v) => setForm({ ...form, track: v })} label="Track stock" />
                </div>
                {form.track && (
                  <div className="mt-4 grid grid-cols-2 gap-4">
                    <Field label="In stock now">
                      <input className={inputCls} type="number" min={0} value={form.stock} onChange={(e) => setForm({ ...form, stock: e.target.value })} />
                    </Field>
                    <Field label="Low-stock alert at">
                      <input className={inputCls} type="number" min={0} value={form.lowAt} onChange={(e) => setForm({ ...form, lowAt: e.target.value })} />
                    </Field>
                  </div>
                )}
              </div>
              {role === "admin" ? (
                <Field
                  label="Loyalty points per item"
                  className="sm:col-span-2"
                  hint={`Points one ${form.name || "item"} earns a member. Leave blank for the automatic rule${form.price ? ` (currently ${pointsPerUnit({ id: form.id ?? "", category: form.category, price: Number(form.price) || 0, loyaltyPoints: null }, s.loyaltyEarn)} pts)` : ""}. Customers see this on the menu.`}
                >
                  <input className={inputCls} type="number" min={0} step={1} inputMode="numeric" placeholder={form.price ? `Automatic (${pointsPerUnit({ id: form.id ?? "", category: form.category, price: Number(form.price) || 0, loyaltyPoints: null }, s.loyaltyEarn)})` : "Automatic"} value={form.loyaltyPoints} onChange={(e) => setForm({ ...form, loyaltyPoints: e.target.value })} />
                </Field>
              ) : (
                <p className="rounded-xl bg-slate-50 px-4 py-2.5 text-[12.5px] text-slate-500 sm:col-span-2">Loyalty points for this item are set by the admin.</p>
              )}
                </>
              )}
              <Field label="Description" className="sm:col-span-2">
                <textarea className={cx(inputCls, form.hasVariants ? "h-[70px] resize-none py-2.5" : "h-20 resize-none py-3")} maxLength={240} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="One line that makes it irresistible." />
              </Field>
              {!form.hasVariants ? (
                <Field label="Image" className="sm:col-span-2" hint="Upload one photo (JPEG, PNG, WebP or GIF, up to 4 MB) or paste a link.">
                  <ImageField value={form.image} onChange={(v) => setForm({ ...form, image: v })} />
                </Field>
              ) : (
                <div className="space-y-3 sm:col-span-2">
                  <span className="block text-[11px] font-bold uppercase tracking-[0.12em] text-slate-600">Variants — e.g. Small, Regular, Large</span>
                  {form.variants.map((v, i) => (
                    <VariantCard
                      key={v.key}
                      v={v}
                      i={i}
                      family={form.name}
                      admin={role === "admin"}
                      canRemove={form.variants.length > 1}
                      autoPts={pointsPerUnit({ id: v.id ?? "", category: form.category, price: Number(v.price) || 0, loyaltyPoints: null }, s.loyaltyEarn)}
                      onChange={(nv) => setVariant(v.key, nv)}
                      onRemove={() => setForm({ ...form, variants: form.variants.filter((x) => x.key !== v.key) })}
                    />
                  ))}
                  <button type="button" onClick={() => setForm({ ...form, variants: [...form.variants, blankVariant()] })} className="flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 text-[13px] font-bold text-slate-700 hover:bg-slate-50">
                    <Icon name="plus" size={14} /> Add variant
                  </button>
                  {form.oldFamily && <p className="text-[12px] text-slate-500">A variant you remove here is deleted when you save, together with its stock history. Past bills keep their copy.</p>}
                </div>
              )}
            </div>
            {!form.hasVariants && (
              <div className="space-y-4">
                <div className="aspect-square overflow-hidden rounded-2xl bg-slate-100">
                  {form.image ? <img src={form.image} alt="" className="h-full w-full object-cover" /> : <span className="grid h-full place-items-center text-[12px] text-slate-400">No image</span>}
                </div>
                <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-slate-100 p-3 text-[13px] font-semibold text-slate-700">
                  Show on menu
                  <Switch on={form.active} onChange={(v) => setForm({ ...form, active: v })} label="Show on menu" />
                </label>
              </div>
            )}
          </div>
        )}
      </Modal>
    </Page>
  );
}
