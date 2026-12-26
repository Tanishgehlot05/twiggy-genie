"use client";
import { useState } from "react";
import { api } from "@/lib/client";
import { Header } from "./header";
import { ProfileFields, readProfile } from "./profile-fields";
import { Receipt } from "./receipt";

const SAMPLE = {
  restaurant: { name: "Chaat Hub 1" }, items: [{ dish_id: "D0001", name: "Mysore Masala Dosa", quantity: 1, line_total: 343 }], total: 343, eta_minutes: 38,
  delivery_address: "14 Indiranagar",
  safety_receipt: [
    { check: "allergens", status: "pass" as const, detail: "1 of 1 dishes checked: no peanut" },
    { check: "diet", status: "pass" as const, detail: "1 of 1 dishes fit a veg diet" },
    { check: "budget", status: "pass" as const, detail: "₹343 is within the ₹500 budget" },
  ],
};

export function Welcome() {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function go(action: string, data?: object) {
    setBusy(true); setError("");
    try { await api(`/api/auth/${action}`, "POST", data ?? {}); location.reload(); }
    catch (e) { setError((e as Error).message); setBusy(false); }
  }
  return (
    <>
      <Header />
      <main className="welcome">
        <div className="pitch">
          <h1>Tell it what you feel like eating. It remembers what you can’t.</h1>
          <p>Genie orders from 120 restaurants in 6 cities. Your diet and allergies are checked by the server on every dish, so no assistant can talk its way around them.</p>
          <button className="primary" disabled={busy} onClick={() => go("demo")}>Try it as a guest</button>
          <p className="hint">Opens a vegetarian profile in Bengaluru with a peanut allergy. No sign-up needed.</p>
          <Receipt preview={SAMPLE} />
        </div>
        <form className="card" onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          go(mode, { email: f.get("email"), password: f.get("password"), ...(mode === "signup" && readProfile(e.currentTarget)) });
        }}>
          <h2>{mode === "login" ? "Log in" : "Create your account"}</h2>
          <label>Email<input name="email" type="email" autoComplete="email" required /></label>
          <label>Password<input name="password" type="password" minLength={8} autoComplete={mode === "login" ? "current-password" : "new-password"} required /></label>
          {mode === "signup" && <ProfileFields />}
          {error && <p className="error" role="alert">{error}</p>}
          <button className="primary" disabled={busy}>{mode === "login" ? "Log in" : "Create account"}</button>
          <button type="button" className="link" onClick={() => { setMode(mode === "login" ? "signup" : "login"); setError(""); }}>
            {mode === "login" ? "New here? Create an account" : "Have an account? Log in"}
          </button>
        </form>
      </main>
    </>
  );
}
