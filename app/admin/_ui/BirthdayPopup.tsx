"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useAdmin } from "./Store";
import { Badge, Btn, Icon, Modal } from "./kit";

/* Billing's birthday popup, set up in Settings → Birthday popup:
   - on or off;
   - when: once after each sign-in (the sign-in form marks it as due and showing it clears that), once a day on
     this browser, or every time Billing opens;
   - whose: this month (today first, then the ones to come, then the ones already gone), today and the next
     7 days, or today only.
   Nobody in range → no popup. The full list is on the Birthdays page. */

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const LOGIN_KEY = "adm-bday-popup"; // set to "due" by the sign-in form
const DAY_KEY = "adm-bday-popup-day"; // the last day it was shown, for "once a day"

/** Whole days from today until this birthday next comes round (0 = today). */
function daysUntil(m: number, d: number, today: Date) {
  const t = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  let n = new Date(t.getFullYear(), m - 1, d);
  if (n < t) n = new Date(t.getFullYear() + 1, m - 1, d);
  return Math.round((n.getTime() - t.getTime()) / 86_400_000);
}

export default function BirthdayPopup() {
  const { s, now } = useAdmin();
  const { bdayPopup, bdayPopupWhen, bdayPopupRange } = s.settings;
  const today = new Date(now);
  const m = today.getMonth() + 1;
  const d = today.getDate();

  const list = useMemo(
    () =>
      s.birthdays
        .map((b) => {
          const bm = Number(b.dob.slice(5, 7));
          const bd = Number(b.dob.slice(8, 10));
          // in "this month", a birthday already passed counts back (negative) so it sorts last and reads "Gone"
          const days = bdayPopupRange === "month" && bm === m && bd < d ? bd - d : daysUntil(bm, bd, today);
          return { ...b, bm, bd, days };
        })
        .filter((b) => (bdayPopupRange === "month" ? b.bm === m : bdayPopupRange === "week" ? b.days >= 0 && b.days <= 7 : b.days === 0))
        .sort((a, b) => (a.days < 0 ? 1 : 0) - (b.days < 0 ? 1 : 0) || a.days - b.days || a.name.localeCompare(b.name)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [s.birthdays, bdayPopupRange, m, d],
  );

  const [open, setOpen] = useState(false);
  useEffect(() => {
    let show = false;
    try {
      const loginDue = localStorage.getItem(LOGIN_KEY) === "due";
      localStorage.removeItem(LOGIN_KEY); // used up by this visit, whatever the setting
      const stamp = `${today.getFullYear()}-${m}-${d}`;
      if (!bdayPopup) show = false;
      else if (bdayPopupWhen === "always") show = true;
      else if (bdayPopupWhen === "daily") {
        show = localStorage.getItem(DAY_KEY) !== stamp;
        if (show && list.length) localStorage.setItem(DAY_KEY, stamp);
      } else show = loginDue;
    } catch {}
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (show && list.length) setOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const close = () => setOpen(false);

  const todays = list.filter((b) => b.days === 0).length;
  const heading = bdayPopupRange === "month" ? `Birthdays in ${MONTHS[m - 1]}` : bdayPopupRange === "week" ? "Birthdays this week" : "Birthdays today";
  const span = bdayPopupRange === "month" ? "this month" : bdayPopupRange === "week" ? "in the next 7 days" : "today";

  return (
    <Modal
      open={open}
      onClose={close}
      title={
        <span className="flex items-center gap-2.5">
          <Icon name="cake" size={18} className="text-red-600" /> {heading}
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
        {list.length} customer{list.length === 1 ? "" : "s"} celebrating {span}{todays ? <b className="text-red-700"> · {todays} today 🎉</b> : ""}.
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
                {b.bd} {MONTHS[b.bm - 1].slice(0, 3)}
              </span>
              {b.days === 0 ? <Badge tone="red">Today</Badge> : b.days === 1 ? <Badge tone="amber">Tomorrow</Badge> : b.days < 0 ? <Badge tone="slate">Gone</Badge> : <Badge tone="sky">In {b.days} days</Badge>}
            </span>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
