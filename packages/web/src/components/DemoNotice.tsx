"use client";

import { useEffect, useState } from "react";
import { BASE_PATH, SIGNUP_URL } from "@/lib/config";
import { SignupForm, useSignedUp } from "./Signup";

const KEY = "greenroom.demo-notice";

/**
 * Inside the app: a slim "This is a demo version" bar with the email sign-up
 * (the landing page carries the big one). Closing it hides it for this visit
 * only; once this browser has signed up it stays away.
 */
export function DemoNotice() {
  const [hidden, setHidden] = useState(true); // until storage is read: no flash for people who closed it
  const signedUp = useSignedUp();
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
    <div className="demo-notice" role="region" aria-label="Demo version">
      <span className="small">
        <b>This is a demo version.</b>{" "}
        <span className="notice-detail">{SIGNUP_URL ? "Get updates on the full version: leave your email." : "The full version is on its way."}</span>
      </span>
      <SignupForm source="greenroom-app" onDone={() => setThanking(true)} />
      {/* on a phone the form folds away: one line and a link to the sign-up */}
      <a className="demo-notice-link" href={`${BASE_PATH}/home#signup`}>
        Get updates
      </a>
      <button className="icon-btn" onClick={close} aria-label="Close the demo notice" title="Close">
        ✕
      </button>
    </div>
  );
}
