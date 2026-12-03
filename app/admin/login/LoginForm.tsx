"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Icon } from "../_ui/kit";
import "./login.css";

export default function LoginForm({ logo = "" }: { logo?: string }) {
  const router = useRouter();
  const [pw, setPw] = useState("");
  const [show, setShow] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    setBusy(true);
    try {
      const r = await fetch("/api/admin/auth", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: pw }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) return setErr(d.error ?? "Couldn't sign in.");
      try {
        localStorage.setItem("adm-bday-popup", "due"); // Billing's birthday popup can show once after each sign-in (Settings → Birthday popup)
      } catch {}
      router.replace("/admin");
      router.refresh();
    } catch {
      setErr("Network problem — try again.");
    } finally {
      setBusy(false);
    }
  };

  /* the café's own gold logo sits straight on the dark; an uploaded one gets a light tile in case it is dark */
  const custom = !!logo && logo !== "/logo.png";
  // eslint-disable-next-line @next/next/no-img-element
  const img = <img src={logo || "/logo.png"} alt="The Signature Café" className="lg__logo" />;

  return (
    <main className="lg">
      <div className="lg__frame" aria-hidden="true" />
      <div className="lg__col">
        {custom ? <span className="lg__logo-tile">{img}</span> : img}
        <form onSubmit={submit} className="lg__panel">
          <h1 className="lg__title">Welcome back</h1>
          <p className="lg__sub">Sign in to orders and billing.</p>
          <hr className="lg__rule" />
          <label className="lg__label" htmlFor="lg-pw">
            Password
          </label>
          <div className="lg__field">
            <input
              id="lg-pw"
              type={show ? "text" : "password"}
              className="lg__input"
              value={pw}
              onChange={(e) => setPw(e.target.value)}
              autoComplete="current-password"
              autoFocus
              required
              minLength={1}
              aria-invalid={!!err}
              aria-describedby={err ? "lg-err" : undefined}
            />
            <button type="button" className="lg__eye" onClick={() => setShow((v) => !v)} aria-label={show ? "Hide password" : "Show password"} aria-pressed={show}>
              <Icon name={show ? "eyeoff" : "eye"} size={18} />
            </button>
          </div>
          {err && (
            <p id="lg-err" className="lg__err" role="alert">
              {err}
            </p>
          )}
          <button type="submit" className="lg__btn" disabled={busy || !pw}>
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>
        <p className="lg__foot">For café staff only.</p>
      </div>
    </main>
  );
}
