"use client";

import { useEffect, useState } from "react";
import { SIGNUP_URL } from "@/lib/config";
import { useBandSession } from "./BandSession";
import { SignupForm, useSignedUp } from "./Signup";

const KEY = "greenroom.demo-notice";

/**
 * Inside the app, on every page and screen size: "This is a demo version"
 * with the email sign-up right there (the landing page carries the big one).
 * Closing it hides it for this visit only; once this browser has signed up it
 * stays away.
 */
export function DemoNotice() {
  const [hidden, setHidden] = useState(true); // until storage is read: no flash for people who closed it
  const signedUp = useSignedUp();
  const { guest, wallet } = useBandSession();
  const demo = guest && !wallet;
  const [thanking, setThanking] = useState(false); // signed up right here: stay for the thank-you

  useEffect(() => {
    try {
      setHidden(window.sessionStorage.getItem(KEY) === "closed");
    } catch {
      setHidden(false);
    }
  }, []);

  const close = () => {
    setHidden(true);
    try {
      window.sessionStorage.setItem(KEY, "closed");
    } catch {
      /* this page view only */
    }
  };

  if (hidden || (signedUp && !thanking)) return null;
  return (
    <div className={`app-join ${SIGNUP_URL ? "with-signup" : ""}`} role="region" aria-label="Get updates by email">
      <div className="notice-text">
        {SIGNUP_URL ? (
          <span className="join-tag">
            <i aria-hidden>✉</i> Get updates by email
          </span>
        ) : null}
        <span className="small">
          {/* in the demo the banner above already says it is a demo */}
          {demo ? null : <b>This is a demo version. </b>}
          {SIGNUP_URL ? "Leave your email and be first when the full version opens." : "The full version is on its way."}
        </span>
      </div>
      {SIGNUP_URL ? (
        <div className="notice-form">
          <SignupForm big source="greenroom-app" onDone={() => setThanking(true)} />
        </div>
      ) : null}
      <button className="icon-btn" onClick={close} aria-label="Close the email sign-up for this visit" title="Close">
        ✕
      </button>
    </div>
  );
}
