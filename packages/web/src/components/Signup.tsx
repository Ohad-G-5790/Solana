"use client";

import Link from "next/link";
import { X_HANDLE, X_URL } from "@/lib/site";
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
  const [trap, setTrap] = useState(""); // a field people never see; bots that fill every input give themselves away
  const [state, setState] = useState<"idle" | "sending" | "done" | "error" | "rejected">("idle");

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

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!SIGNUP_URL || state === "sending") return;
    if (trap) {
      setState("done"); // a bot: thank it and send nothing
      return;
    }
    setState("sending");
    try {
      // "Thanks" only when the sheet says it saved the address: the Apps Script
      // (and Formspree) answer {ok: true} in JSON, readable from the page
      // (the Google web app sends CORS headers; .github/workflows/signup-check.yml
      // checks they still do). A script error, a broken deployment or no network
      // all show the error instead of a false "thanks".
      const r = await fetch(SIGNUP_URL, { method: "POST", headers: { Accept: "application/json" }, body: new URLSearchParams({ email, source }) });
      const answer = (await r.json().catch(() => null)) as { ok?: boolean } | null;
      if (r.ok && answer?.ok === true) signedUp();
      else setState(answer?.ok === false ? "rejected" : "error");
    } catch {
      setState("error");
    }
  };

  if (!SIGNUP_URL) return null;
  if (state === "done")
    return (
      <p className={`join-done ${big ? "big" : "small"}`} role="status">
        <b>Thanks, you are on the list!</b> Updates on Greenroom will come to your inbox. Meanwhile, news is on X:{" "}
        <a href={X_URL} target="_blank" rel="noopener noreferrer">
          follow {X_HANDLE}
        </a>
        .
      </p>
    );
  // the big form is one capsule: its error goes underneath
  const failed =
    state === "error" ? (
      <span className="micro bad" role="alert">
        That did not go through; please try again in a moment.
      </span>
    ) : state === "rejected" ? (
      <span className="micro bad" role="alert">
        That address was not accepted; please check it.
      </span>
    ) : null;
  const legal = (
    <p className="join-legal micro muted">
      Greenroom updates only, unsubscribe any time. <Link href="/privacy">Privacy policy</Link>
    </p>
  );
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
        <input className="join-trap" type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" aria-label="Leave this empty" value={trap} onChange={(e) => setTrap(e.target.value)} />
        <button className={big ? "btn primary big" : "btn outline small"} disabled={state === "sending"}>
          {state === "sending" ? "Sending…" : "Get updates"}
        </button>
        {big ? null : failed}
      </form>
      {big ? failed : null}
      {legal}
    </>
  );
}
