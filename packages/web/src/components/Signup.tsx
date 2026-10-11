"use client";

import { useEffect, useState, type FormEvent } from "react";
import { SIGNUP_URL } from "@/lib/config";

/**
 * The email sign-up for the full release. The site is static, so the address
 * goes to a form endpoint (SIGNUP_URL): the Google Sheet's Apps Script web app
 * (scripts/signup-sheet.gs) or any service that takes a POSTed `email` field,
 * e.g. Formspree. Without one, nothing renders.
 */
const SIGNED_UP = "greenroom.signed-up";

/** Whether this browser already left its email: the reminders elsewhere step aside once it has. */
export function useSignedUp(): boolean {
  const [done, setDone] = useState(false);
  useEffect(() => {
    const read = () => {
      try {
        setDone(window.localStorage.getItem(SIGNED_UP) === "1");
      } catch {
        /* storage blocked: keep reminding */
      }
    };
    read();
    window.addEventListener(SIGNED_UP, read);
    return () => window.removeEventListener(SIGNED_UP, read);
  }, []);
  return done;
}

export function SignupForm({ big = false, source = "greenroom-demo", onDone }: { big?: boolean; source?: string; onDone?: () => void }) {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "done" | "error">("idle");

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!SIGNUP_URL || state === "sending") return;
    setState("sending");
    try {
      const body = new URLSearchParams({ email, source });
      if (/script\.google\.com/.test(SIGNUP_URL)) {
        // a Google Apps Script web app answers through a redirect the browser
        // will not let a page read; the row is written all the same, so a sent request counts
        await fetch(SIGNUP_URL, { method: "POST", mode: "no-cors", body });
        signedUp();
      } else {
        const r = await fetch(SIGNUP_URL, { method: "POST", headers: { Accept: "application/json" }, body });
        if (r.ok) signedUp();
        else setState("error");
      }
    } catch {
      setState("error");
    }
  };

  const signedUp = () => {
    setState("done");
    onDone?.();
    try {
      window.localStorage.setItem(SIGNED_UP, "1");
    } catch {
      /* this page view only */
    }
    window.dispatchEvent(new Event(SIGNED_UP));
  };

  if (!SIGNUP_URL) return null;
  if (state === "done")
    return (
      <p className={`join-done ${big ? "big" : "small"}`} role="status">
        <b>Thanks, you are on the list!</b> Updates on Greenroom will come to your inbox.
      </p>
    );
  // the big form is one capsule: its error goes underneath
  const failed = state === "error" ? <span className="micro bad">That did not go through; try again.</span> : null;
  return (
    <>
      <form className={big ? "join-form big" : "join-form"} onSubmit={submit}>
        <input
          className="input"
          type="email"
          required
          placeholder="you@yourband.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          aria-label="Your email"
          autoComplete="email"
        />
        <button className={big ? "btn primary big" : "btn outline small"} disabled={state === "sending"}>
          {state === "sending" ? "Sending…" : "Get updates"}
        </button>
        {big ? null : failed}
      </form>
      {big ? failed : null}
    </>
  );
}
