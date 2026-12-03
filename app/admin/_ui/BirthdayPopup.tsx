"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useAdmin } from "./Store";
import { Badge, Btn, Icon, Modal } from "./kit";

/* After each sign-in, the first visit to Billing pops up the customers whose birthday falls in the current month —
   today's first, then the ones still to come, then the ones already passed. The sign-in form marks it as due and
   showing it clears that, so it doesn't come back until the next sign-in. The full list is on the Birthdays page. */

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const SEEN_KEY = "adm-bday-popup";

export default function BirthdayPopup() {
  const { s, now } = useAdmin();
  const today = new Date(now);
  const m = today.getMonth() + 1;
  const d = today.getDate();

  const list = useMemo(
    () =>
      s.birthdays
        .map((b) => ({ ...b, m: Number(b.dob.slice(5, 7)), d: Number(b.dob.slice(8, 10)) }))
        .filter((b) => b.m === m)
        // today first, then upcoming by date, then the ones already gone this month
        .sort((a, b) => (a.d < d ? 1 : 0) - (b.d < d ? 1 : 0) || a.d - b.d || a.name.localeCompare(b.name)),
    [s.birthdays, m, d],
  );

  const [open, setOpen] = useState(false);
  useEffect(() => {
    let due = false;
    try {
      due = localStorage.getItem(SEEN_KEY) === "due";
    } catch {}
    if (!due) return;
    try {
      localStorage.removeItem(SEEN_KEY); // once per sign-in, even when nobody has a birthday this month
    } catch {}
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (list.length) setOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const close = () => setOpen(false);

  const todays = list.filter((b) => b.d === d).length;

  return (
    <Modal
      open={open}
      onClose={close}
      title={
        <span className="flex items-center gap-2.5">
          <Icon name="cake" size={18} className="text-red-600" /> Birthdays in {MONTHS[m - 1]}
        </span>
      }
      footer={
        <>
          <Btn onClick={close}>Close</Btn>
          <Link href="/admin/birthdays" onClick={close} className="inline-flex h-10 items-center rounded-xl bg-slate-900 px-4 text-[13px] font-bold text-white hover:bg-slate-800">
            Open Birthdays
          </Link>
        </>
      }
    >
      <p className="mb-3 text-[13px] text-slate-500">
        {list.length} customer{list.length === 1 ? "" : "s"} celebrating this month{todays ? <b className="text-red-700"> · {todays} today 🎉</b> : ""}.
      </p>
      <ul className="adm-scroll max-h-[50vh] divide-y divide-slate-100 overflow-y-auto rounded-2xl border border-slate-100">
        {list.map((b) => (
          <li key={b.phone} className="flex items-center justify-between gap-3 px-4 py-2.5 text-[13px]">
            <span className="min-w-0">
              <b className="block truncate text-slate-900">{b.name || "—"}</b>
              <span className="text-slate-500">{b.phone}</span>
            </span>
            <span className="flex shrink-0 items-center gap-2">
              <span className="font-semibold text-slate-700">
                {b.d} {MONTHS[m - 1].slice(0, 3)}
              </span>
              {b.d === d ? <Badge tone="red">Today</Badge> : b.d === d + 1 ? <Badge tone="amber">Tomorrow</Badge> : b.d < d ? <Badge tone="slate">Gone</Badge> : <Badge tone="sky">In {b.d - d} days</Badge>}
            </span>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
