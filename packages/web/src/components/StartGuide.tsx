"use client";

import { WalletReadyState } from "@solana/wallet-adapter-base";
import { useWallet } from "@solana/wallet-adapter-react";
import { PublicKey, type Connection } from "@solana/web3.js";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { short } from "@/lib/format";
import { glide } from "@/lib/motion";
import { pollVisible } from "@/lib/poll";
import { useBandSession } from "./BandSession";
import { RegisterBand, RegisterVenue } from "./Connect";
import { useFaucet } from "./useFaucet";
import { WalletButton } from "./WalletButton";
import { explorerUrl, solFaucet, USDC_FAUCET } from "@/lib/config";
import styles from "./StartGuide.module.css";

/** Play money a visitor needs: SOL for a profile (its deposit and fees), SOL and USDC for the demos. */
export const PROFILE_SOL = 0.05;
export const DEMO_SOL = 0.85; // the two-month tour borrows 0.8, the others less
export const DEMO_USDC = 18; // one faucet request gives 20
/** Circle's devnet USDC, the one its faucet gives out and the escrow takes. */
export const DEVNET_USDC_MINT = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";

/** How often the open money step looks at the wallet again; one request each time. */
const CHECK_MS = 10_000;
/** A read slower than this is a busy devnet: say so (demoConnection waits out a rate limit by itself). */
const SLOW_MS = 4000;
const STORE_KEY = "greenroom.start";
/** Android's wallet-adapter entry: it is there on every Android phone, so it does not mean a wallet is. */
const MOBILE_WALLET_ADAPTER = "Mobile Wallet Adapter";
const BUSY = "Devnet is busy. This page tries again by itself.";

type Role = "band" | "venue" | "play";
type StepId = "role" | "wallet" | "devnet" | "connect" | "money" | "profile";
type WalletId = "Phantom" | "Solflare" | "Backpack";

const ROLES: { id: Role; title: string; text: string }[] = [
  { id: "band", title: "I'm in a band", text: "Make a band profile. Then plan your first tour." },
  { id: "venue", title: "I run a venue", text: "Make a venue profile. Then say yes or no to bands." },
  { id: "play", title: "I just want to play the demo", text: "No profile needed. Run a show from the first ticket to the last." },
];

/**
 * The wallets in this guide. The devnet paths and the links that open a page inside the wallet's app are from
 * the wallets' own pages (help.phantom.com/hc/en-us/articles/5997313271699, help.solflare.com article 6328814,
 * support.backpack.exchange/wallet/actions/add-developer-testnets; "browse" in each wallet's deeplink docs),
 * read on 13 December 2026.
 */
const WALLETS: Record<WalletId, { download: string; browse: string; help: string; devnet: ReactNode[]; after?: string }> = {
  Phantom: {
    download: "https://phantom.com/download",
    browse: "https://phantom.com/ul/browse/",
    help: "https://help.phantom.com/hc/en-us/articles/5997313271699-Turn-on-devnet-or-testnet-mode-in-Phantom",
    devnet: [
      <>
        Open Phantom. Click <b>your profile picture</b>, top left.
      </>,
      <>
        Open <b>Settings</b>, then <b>Developer Settings</b>.
      </>,
      <>
        Turn on <b>Testnet Mode</b>.
      </>,
      <>
        For Solana, choose <b>Solana Devnet</b>.
      </>,
    ],
    after: "A banner at the top of Phantom shows that it is on.",
  },
  Solflare: {
    download: "https://www.solflare.com/download/",
    browse: "https://solflare.com/ul/v1/browse/",
    help: "https://help.solflare.com/en/articles/6328814-differences-between-mainnet-devnet-and-testnet-and-how-to-switch-between-on-solflare",
    devnet: [
      <>
        Open Solflare. Go to its <b>settings</b>.
      </>,
      <>
        Open <b>Network</b>.
      </>,
      <>
        Choose <b>Devnet</b>.
      </>,
    ],
    after: "Solflare warns you that this money has no real value. That is right.",
  },
  Backpack: {
    download: "https://backpack.app/download",
    browse: "https://backpack.app/ul/v1/browse/",
    help: "https://support.backpack.exchange/wallet/actions/add-developer-testnets",
    devnet: [
      <>
        Open Backpack&apos;s <b>Settings</b>, then <b>Preferences</b>. Turn on <b>Developer Mode</b>.
      </>,
      <>
        Go back. Open the <b>wallet menu</b> at the top.
      </>,
      <>
        Open the <b>network list</b> and choose <b>Add Network</b>.
      </>,
      <>
        Pick Solana&apos;s <b>devnet</b>.
      </>,
    ],
  },
};
const WALLET_IDS = Object.keys(WALLETS) as WalletId[];

const isRole = (v: unknown): v is Role => ROLES.some((r) => r.id === v);
const walletId = (name: string | undefined): WalletId | null => WALLET_IDS.find((w) => w === name) ?? null;
const figure = (n: number) => n.toLocaleString("en", { maximumFractionDigits: n < 1 ? 3 : 2 });
const amount = (n: number, unit: string) => `${figure(n)}\u00a0${unit}`;

type Saved = { role: Role | null; devnet: boolean; profileFirst: boolean };
const NOTHING: Saved = { role: null, devnet: false, profileFirst: false };

/**
 * What this browser did before. A role in the address (?role=venue: a link for venues, or the guide moving
 * into a wallet app's own browser, which has its own storage) wins over the remembered one.
 */
function readSaved(): Saved {
  let saved = NOTHING;
  try {
    const v = JSON.parse(window.localStorage.getItem(STORE_KEY) ?? "null") as Partial<Saved> | null;
    if (v) saved = { role: isRole(v.role) ? v.role : null, devnet: v.devnet === true, profileFirst: v.profileFirst === true };
  } catch {
    /* storage blocked: the address still carries the role */
  }
  const asked = new URLSearchParams(window.location.search).get("role");
  return isRole(asked) ? { ...saved, role: asked } : saved;
}

interface Money {
  wallet: string;
  sol: number;
  usdc: number;
}

/** The wallet's devnet SOL and USDC, read through the site's relay in one request; again every few seconds while `watch` is on. */
function usePlayMoney(wallet: string | null, watch: boolean) {
  const [money, setMoney] = useState<Money | null>(null);
  const [state, setState] = useState<"idle" | "reading" | "busy">("idle");
  const connection = useRef<Connection | null>(null);
  const reading = useRef<string | null>(null);

  const check = useCallback(async () => {
    if (!wallet || reading.current === wallet) return;
    reading.current = wallet;
    setState((s) => (s === "busy" ? s : "reading"));
    const slow = setTimeout(() => reading.current === wallet && setState("busy"), SLOW_MS);
    let next: "idle" | "busy" = "idle";
    try {
      // loaded here and not with the page: the chain code is only needed once a wallet is connected
      const [{ demoConnection }, { ata }] = await Promise.all([import("@/lib/capstone-demo"), import("@/lib/capstone-chain")]);
      connection.current ??= demoConnection();
      const owner = new PublicKey(wallet);
      const [account, token] = await connection.current.getMultipleAccountsInfo([owner, ata(new PublicKey(DEVNET_USDC_MINT), owner)]);
      // an SPL token account keeps its amount as a u64 at byte 64
      const units = token && token.data.byteLength >= 72 ? new DataView(token.data.buffer, token.data.byteOffset).getBigUint64(64, true) : 0n;
      if (reading.current === wallet) setMoney({ wallet, sol: (account?.lamports ?? 0) / 1e9, usdc: Number(units) / 1e6 });
    } catch {
      next = "busy";
    } finally {
      clearTimeout(slow);
      if (reading.current === wallet) {
        reading.current = null;
        setState(next);
      }
    }
  }, [wallet]);

  useEffect(() => {
    reading.current = null;
    setState("idle");
    void check();
  }, [check]);
  // a failed read is tried again even when no step is waiting for it
  const again = !!wallet && (watch || state === "busy");
  useEffect(() => (again ? pollVisible(() => void check(), CHECK_MS) : undefined), [again, check]);

  return { money: money?.wallet === wallet ? money : null, state, check };
}

/**
 * The step-by-step start for a new visitor: wallet, play money, connect, profile. Every step that the page can
 * see for itself ticks itself; only the current step is open, and finished ones can be opened again.
 */
export function StartGuide() {
  const session = useBandSession();
  const { wallets, wallet: chosen } = useWallet();
  const { wallet, profile, venue } = session;

  const [saved, setSaved] = useState<Saved>(NOTHING);
  const [mounted, setMounted] = useState(false);
  const [phone, setPhone] = useState(false);
  const [picked, setPicked] = useState<StepId | null>(null);
  const [helpWallet, setHelpWallet] = useState<WalletId | null>(null);
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  const [hasAddress, setHasAddress] = useState(false);
  const [said, setSaid] = useState("");
  const settled = useRef(false);
  const { role } = saved;

  useEffect(() => {
    setMounted(true);
    setSaved(readSaved());
    setPhone(/iphone|ipad|ipod|android/i.test(navigator.userAgent));
    // what the page finds by itself right after loading is not news
    const t = setTimeout(() => {
      settled.current = true;
    }, 2500);
    return () => clearTimeout(t);
  }, []);
  const save = (patch: Partial<Saved>) => {
    const next = { ...saved, ...patch };
    setSaved(next);
    try {
      window.localStorage.setItem(STORE_KEY, JSON.stringify(next));
    } catch {
      /* storage blocked: the role stays in the address */
    }
    if (patch.role) {
      const url = new URL(window.location.href);
      url.searchParams.set("role", patch.role);
      window.history.replaceState(null, "", url);
    }
  };

  // an installed wallet can be there on the first render already, and the server's HTML has none: look after mount
  const found = mounted ? wallets.find((w) => w.readyState === WalletReadyState.Installed && w.adapter.name !== MOBILE_WALLET_ADAPTER)?.adapter.name : undefined;
  const mine = role === "band" ? profile : role === "venue" ? venue : null;
  const [watch, setWatch] = useState(false);
  const { money, state: moneyState, check } = usePlayMoney(wallet, watch);
  // our own faucet sends the USDC from here; when it has none, or says no, the step goes through Circle's page
  const faucet = useFaucet(wallet ?? undefined, !money ? "unknown" : money.usdc < DEMO_USDC ? "missing" : "enough", check);
  const own = !!faucet.ours || !faucet.circle;
  const demoMoney = !!money && money.sol >= DEMO_SOL && money.usdc >= DEMO_USDC;
  const profileMoney = !!money && money.sol >= PROFILE_SOL;
  // a band or venue can make its profile now and get the rest of the demo money later
  const canGoOn = role !== "play" && !mine && profileMoney && !demoMoney;
  // the one green button of the money step: the address first, then the faucet whose money is still missing
  const press = canGoOn ? "go on" : own ? (faucet.ours && !(money && money.usdc >= DEMO_USDC) ? "USDC" : "SOL") : !hasAddress && !profileMoney ? "copy" : money && money.sol >= DEMO_SOL ? "USDC" : "SOL";

  const steps: StepId[] = role === "play" ? ["role", "wallet", "devnet", "connect", "money"] : ["role", "wallet", "devnet", "connect", "money", "profile"];
  const done: Record<StepId, boolean> = {
    role: !!role,
    wallet: !!found || !!wallet,
    // no site can see which network a wallet is on: the visitor says so, or has made a profile here already
    devnet: saved.devnet || !!mine,
    connect: !!wallet,
    money: demoMoney || (role !== "play" && (!!mine || (profileMoney && saved.profileFirst))),
    profile: !!mine,
  };
  const count = steps.filter((id) => done[id]).length;
  const now = steps.find((id) => !done[id]) ?? null;
  const open = picked && done[picked] && steps.includes(picked) ? picked : now;
  const finished = now === null;

  useEffect(() => setWatch((open === "money" || finished) && !demoMoney), [open, finished, demoMoney]);

  const title = (id: StepId): string =>
    ({
      role: "Who are you?",
      wallet: "Get a wallet",
      devnet: "Switch it to play money",
      connect: "Connect it here",
      money: "Get free play money",
      profile: role === "venue" ? "Make your venue profile" : "Make your band profile",
    })[id];
  /** What a finished step found, in a few words. */
  const result = (id: StepId): string =>
    ({
      role: ROLES.find((r) => r.id === role)?.title ?? "",
      wallet: found ? `${found} is here` : "You have one",
      devnet: "On devnet, the practice network",
      connect: wallet ? `${short(wallet, 4)} is connected` : "",
      money: money ? `${amount(money.sol, "SOL")} and ${amount(money.usdc, "USDC")}` : "You have some",
      profile: mine ? `${mine.name} is on Solana` : "",
    })[id];

  // The open step changed: bring the next one into view, and say what ticked itself.
  const root = useRef<HTMLDivElement | null>(null);
  const before = useRef({ count, open });
  const asked = useRef(false);
  const total = steps.length, next = open ? title(open) : "";
  useEffect(() => {
    const was = before.current;
    before.current = { count, open };
    if (was.open === open) return;
    const byButton = asked.current;
    asked.current = false;
    if (!byButton && !settled.current) return;
    if (count > was.count) setSaid(open ? `Done. ${count} of ${total}. Next: ${next}.` : "All steps are done. You are ready.");
    const target = root.current?.querySelector<HTMLElement>(open ? `[data-step="${open}"]` : "[data-finish]");
    target?.scrollIntoView({ block: "nearest", behavior: glide() });
    // the button just used went away with its step: the keyboard goes on at the next one
    if (byButton || document.activeElement === document.body) target?.querySelector<HTMLElement>("[data-focus]")?.focus({ preventScroll: true });
  }, [count, open, total, next]);
  // the faucet's answer is read out, and the keyboard stays at the money even when the pressed button is gone
  const faucets = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  function askForUsdc() {
    if (faucet.sending) return;
    pressed.current = true;
    faucet.send();
  }
  const answer = faucet.gift.phase === "idle" ? "" : faucet.text;
  useEffect(() => {
    if (answer) setSaid(answer);
    if (faucet.sending || !pressed.current) return;
    pressed.current = false;
    if (document.activeElement === document.body || faucets.current?.contains(document.activeElement)) faucets.current?.focus({ preventScroll: true });
  }, [answer, faucet.sending]);
  const show = (id: StepId | null) => {
    asked.current = true;
    setPicked(id);
  };
  const goOn = () => show(null);

  const copy = async () => {
    if (!wallet) return;
    try {
      await navigator.clipboard.writeText(wallet);
      setCopied("yes");
      setHasAddress(true);
    } catch {
      setCopied("no");
    }
    setTimeout(() => setCopied(null), 4000);
  };

  /** A link that opens this guide, with the role, in the wallet app's own browser. */
  const inWallet = (id: WalletId) => {
    const here = new URL(window.location.pathname, window.location.origin);
    if (role) here.searchParams.set("role", role);
    return `${WALLETS[id].browse}${encodeURIComponent(here.href)}?ref=${encodeURIComponent(window.location.origin)}`;
  };
  const using = helpWallet ?? walletId(chosen?.adapter.name) ?? walletId(found) ?? "Phantom";

  const body: Record<StepId, () => ReactNode> = {
    role: () => (
      <div className={styles.roles}>
        {ROLES.map((r) => (
          <button
            key={r.id}
            type="button"
            className={`role-card ${styles.role} ${role === r.id ? styles.roleOn : ""}`}
            aria-pressed={role === r.id}
            onClick={() => {
              save({ role: r.id });
              goOn();
            }}
          >
            <b>{r.title}</b>
            <span className="muted">{r.text}</span>
          </button>
        ))}
      </div>
    ),

    wallet: () => (
      <>
        <p>A wallet is a free app. It is your login here, and it holds your money.</p>
        {phone ? (
          <ol className={styles.todo}>
            <li>
              <span>
                Install the <b>Phantom</b> app.
              </span>
              <a className={`btn primary ${styles.big}`} href={WALLETS.Phantom.download} target="_blank" rel="noreferrer">
                Get Phantom ↗
              </a>
            </li>
            <li>Open it and make your wallet. Apple or Google sign-in is the quickest.</li>
            <li>
              <span>Come back here. Then open this guide inside Phantom, and go on there.</span>
              <a className={`btn outline ${styles.big}`} href={inWallet("Phantom")}>
                Open in Phantom
              </a>
            </li>
          </ol>
        ) : (
          <ol className={styles.todo}>
            <li>
              <span>
                Add <b>Phantom</b> to Chrome, Brave or Edge.
              </span>
              <a className={`btn primary ${styles.big}`} href={WALLETS.Phantom.download} target="_blank" rel="noreferrer">
                Get Phantom ↗
              </a>
            </li>
            <li>
              <span>
                Open it and click <b>Create a New Wallet</b>. <b>Continue with Email</b> is the quickest.
              </span>
            </li>
            <li>
              <span>Come back and check. This step ticks itself when your wallet is here.</span>
              <button type="button" className={`btn outline ${styles.big}`} onClick={() => window.location.reload()}>
                I have it, check again
              </button>
            </li>
          </ol>
        )}
        <div className={styles.safe}>
          <b>Did you get a recovery phrase?</b>
          <p>Those 12 words open your wallet. Write them on paper. Never share them. Greenroom will never ask for them.</p>
        </div>
        {phone ? (
          <p className={styles.quiet}>
            Use another wallet? Open this guide in <a href={inWallet("Solflare")}>Solflare</a> or <a href={inWallet("Backpack")}>Backpack</a>.
          </p>
        ) : (
          <p className={styles.quiet}>
            <a href={WALLETS.Solflare.download} target="_blank" rel="noreferrer">
              Solflare ↗
            </a>{" "}
            and{" "}
            <a href={WALLETS.Backpack.download} target="_blank" rel="noreferrer">
              Backpack ↗
            </a>{" "}
            work too.
          </p>
        )}
      </>
    ),

    devnet: () => (
      <>
        <p>Devnet is Solana&apos;s practice network. Everything works, but the money is pretend. Nothing here costs real money.</p>
        <div className={styles.tabs} role="group" aria-label="Which wallet do you use?">
          {WALLET_IDS.map((w) => (
            <button key={w} type="button" className={styles.tab} aria-pressed={using === w} onClick={() => setHelpWallet(w)}>
              {w}
            </button>
          ))}
        </div>
        <ol className={styles.todo}>
          {WALLETS[using].devnet.map((line, i) => (
            <li key={`${using}-${i}`}>
              <span>{line}</span>
            </li>
          ))}
        </ol>
        <p className={styles.quiet}>
          {WALLETS[using].after}{" "}
          <a href={WALLETS[using].help} target="_blank" rel="noreferrer">
            {using}&apos;s help page ↗
          </a>
        </p>
        {done.devnet ? null : (
          <button
            type="button"
            className={`btn primary ${styles.big}`}
            onClick={() => {
              save({ devnet: true });
              goOn();
            }}
          >
            Done, it&apos;s on
          </button>
        )}
      </>
    ),

    connect: () =>
      wallet ? (
        <>
          <p>Your wallet is connected. This button copies your address, changes the wallet or disconnects it.</p>
          <div className={styles.connect}>
            <WalletButton />
          </div>
        </>
      ) : (
        <>
          <ol className={styles.todo}>
            <li>
              <span>Press the green button. Pick your wallet from the list.</span>
            </li>
            <li>
              <span>
                Your wallet opens a small window. Say <b>yes</b> there.
              </span>
            </li>
          </ol>
          <div className={styles.connect}>
            <WalletButton>Connect wallet</WalletButton>
          </div>
          <p className={styles.quiet}>
            {session.reconnecting ? "Saying hello to the wallet you used last time…" : "This only shows us your address. Nobody can move your money with it."}
          </p>
        </>
      ),

    money: () => (
      <>
        <p>
          {own ? "You need two kinds of play money." : "A faucet is a site that gives away play money. You need two kinds."} <b>SOL</b> pays the small network fees. <b>USDC</b> buys the tickets.
        </p>
        {own ? null : (
          <div className={styles.address}>
            <h3>1. Copy your address</h3>
            <code>{wallet}</code>
            <button type="button" className={`btn ${press === "copy" ? "primary" : "outline"} ${styles.big}`} onClick={() => void copy()}>
              {copied === "yes" ? "Copied ✓" : "Copy my address"}
            </button>
            {copied === "no" ? <span className="small warn">Your browser said no. Select the address above and copy it by hand.</span> : null}
          </div>
        )}
        <div ref={faucets} className={styles.faucets} tabIndex={-1} role="group" aria-label="Play money">
          {own ? (
            <Faucet
              have={money?.usdc}
              need={DEMO_USDC}
              unit="USDC"
              label="1. Get USDC"
              limit="One gift per wallet a day."
              button={
                faucet.ours ? (
                  <button type="button" className={`btn ${press === "USDC" ? "primary" : "outline"} ${styles.big}`} aria-disabled={faucet.sending} onClick={askForUsdc}>
                    {faucet.sending ? "Sending…" : faucet.ours === "again" ? "Try again" : `Send me ${faucet.amount} USDC`}
                  </button>
                ) : null
              }
            >
              {faucet.text}{" "}
              {faucet.signature ? (
                <a href={explorerUrl("tx", faucet.signature)} target="_blank" rel="noreferrer">
                  See the transfer ↗
                </a>
              ) : null}
              {faucet.circle ? (
                <>
                  {" "}
                  Or use{" "}
                  <a href={USDC_FAUCET} target="_blank" rel="noreferrer" onClick={() => void copy()}>
                    Circle&apos;s faucet ↗
                  </a>
                  : pick <b>Solana Devnet</b> and paste your address. {copied === "yes" ? "Copied ✓" : copied === "no" ? <span className={styles.byHand}>{wallet}</span> : "We copy it for you."}
                </>
              ) : null}
            </Faucet>
          ) : null}
          <Faucet have={money?.sol} need={DEMO_SOL} unit="SOL" href={solFaucet(wallet ?? undefined)} label="2. Get SOL" limit="You can ask twice every 8 hours." first={press === "SOL"}>
            Your address is filled in already. Press <b>Confirm Airdrop</b> to get 1 SOL.
          </Faucet>
          {own ? null : (
            <Faucet have={money?.usdc} need={DEMO_USDC} unit="USDC" href={USDC_FAUCET} label="3. Get USDC" limit="You can ask once every 2 hours." first={press === "USDC"}>
              {faucet.text ? <>{faucet.text} Use Circle&apos;s faucet now. </> : null}
              Set the network to <b>Solana Devnet</b>. Paste your address. Press <b>Send 20 USDC</b>.
            </Faucet>
          )}
        </div>
        <div className={styles.checkRow}>
          <button type="button" className="btn outline" disabled={moneyState === "reading"} onClick={() => void check()}>
            {moneyState === "reading" ? "Checking…" : "Check again"}
          </button>
          <span className={styles.quiet} role="status">
            {moneyState === "busy" ? BUSY : own ? "This page looks for your money by itself." : "Come back here after each faucet. This page looks for your money by itself."}
          </span>
        </div>
        {canGoOn ? (
          <div className={styles.enough}>
            <p>
              <b>You have enough for your profile.</b> The rest is for the demos. You can get it later.
            </p>
            <button
              type="button"
              className={`btn primary ${styles.big}`}
              onClick={() => {
                save({ profileFirst: true });
                goOn();
              }}
            >
              Go on to my profile
            </button>
          </div>
        ) : null}
      </>
    ),

    profile: () => {
      if (mine) return <p>Your profile is saved on Solana. Every show you finish adds to it.</p>;
      if (profile === undefined || venue === undefined) return <p role="status">{session.profileError ? BUSY : "Reading your wallet…"}</p>;
      const other = role === "band" ? venue : profile;
      if (other)
        return (
          <>
            <p>
              This wallet already belongs to a {role === "band" ? "venue" : "band"}: <b>{other.name}</b>.
            </p>
            <button type="button" className={`btn primary ${styles.big}`} onClick={() => save({ role: role === "band" ? "venue" : "band" })}>
              Go on as {other.name}
            </button>
            <p className={styles.quiet}>Want a {role} profile too? Connect a second wallet for it.</p>
          </>
        );
      return (
        <>
          <p>
            {role === "venue" ? "Your venue's name, city and size. That's all." : "Your band's name and your genre. That's all."} Then your wallet asks you to
            approve. Say yes. It costs a tiny bit of play money.
          </p>
          <div className={styles.register}>{role === "venue" ? <RegisterVenue /> : <RegisterBand />}</div>
        </>
      );
    },
  };

  const left = steps.length - count;
  const cheer = finished
    ? "All lights on. Enjoy the show."
    : count === 0
      ? "Pick a card to light the first bar."
      : left === 1
        ? "One more. You're nearly on."
        : left === 2
          ? "Two small steps to go."
          : count * 2 >= steps.length
            ? "Halfway there. Keep going."
            : "Good start. One thing at a time.";

  return (
    <div className={styles.page} ref={root}>
      <header className={styles.head}>
        <span className="eyebrow">Start here</span>
        <h1>Let&apos;s get you on stage</h1>
        <p>One small step at a time. This page ticks them off for you. Never used crypto? Good, this is made for you. All the money here is play money.</p>
      </header>

      <section className={styles.progress} aria-label="Your progress">
        <div
          className={`${styles.meter} ${finished ? styles.playing : ""}`}
          role="progressbar"
          aria-label="Steps done"
          aria-valuemin={0}
          aria-valuemax={steps.length}
          aria-valuenow={count}
          aria-valuetext={`${count} of ${steps.length} done`}
        >
          {steps.map((id, i) => (
            <span key={id} className={i < count ? styles.lit : ""} style={{ height: `${28 + (72 * (i + 1)) / steps.length}%` }} />
          ))}
        </div>
        <div>
          <b>
            {count} of {steps.length} done
          </b>
          <p className="muted">{cheer}</p>
        </div>
      </section>

      <div className={styles.main}>
        {finished && !picked ? <Finish role={role ?? "play"} name={mine?.name} money={money} enough={demoMoney} onMoney={() => show("money")} /> : null}
        <ol className={styles.steps}>
          {steps.map((id, i) => {
            const isOpen = open === id;
            return (
              <li key={id} data-step={id} className={`${styles.step} ${isOpen ? styles.open : ""} ${done[id] ? styles.done : ""}`} aria-current={now === id ? "step" : undefined}>
                <h2>
                  <button
                    type="button"
                    data-focus
                    className={styles.stepHead}
                    aria-expanded={isOpen}
                    aria-controls={`start-${id}`}
                    disabled={!isOpen && !done[id]}
                    onClick={() => setPicked(isOpen ? null : id)}
                  >
                    <span className={styles.mark} aria-hidden>
                      {done[id] ? "✓" : i + 1}
                    </span>
                    <span className={styles.stepName}>
                      <span>{title(id)}</span>
                      {done[id] ? (
                        <small>
                          <span className={styles.srOnly}>Done. </span>
                          {result(id)}
                        </small>
                      ) : null}
                    </span>
                    {done[id] ? (
                      <span className={styles.change} aria-hidden>
                        {isOpen ? "Close" : "Open"}
                      </span>
                    ) : null}
                  </button>
                </h2>
                <div id={`start-${id}`} className={styles.body} hidden={!isOpen}>
                  {isOpen ? body[id]() : null}
                  {isOpen && done[id] && id !== "role" ? (
                    <button type="button" className={`btn outline ${styles.big}`} onClick={goOn}>
                      {now ? "Go on" : "Back to the finish"}
                    </button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
        {!role ? (
          <p className={styles.quiet}>
            No time for a wallet? Look around the <Link href="/demo">demo band</Link> or the <Link href="/venue-demo">demo venue</Link>.
          </p>
        ) : null}
      </div>

      <section className={styles.stuck} aria-labelledby="stuck-heading">
        <h2 id="stuck-heading">Stuck?</h2>
        <Problem q="I press Connect and nothing opens">
          <p>Click your wallet&apos;s icon, top right in your browser, and unlock it. The question is often waiting there. No icon? Click the puzzle piece first.</p>
        </Problem>
        <Problem q="I can't see the approve window">
          <p>It can hide behind your browser. Move the browser aside, or click your wallet&apos;s icon. Nothing is lost. You can always press the button again.</p>
        </Problem>
        <Problem q="My wallet says I have no money">
          <p>It is probably still on the real network, called mainnet. Switch it to devnet.</p>
          {done.devnet ? (
            <button type="button" className="btn outline small" onClick={() => show("devnet")}>
              Show me how
            </button>
          ) : null}
        </Problem>
        <Problem q="The faucet says limit reached">
          <p>SOL: sign in with GitHub on the faucet page to get more, or wait 8 hours. USDC: our button works once a day, Circle&apos;s faucet every 2 hours. Sitting with other people? Ask one of them to send you some.</p>
        </Problem>
        <Problem q="I'm on a phone">
          <p>
            {phone
              ? "Open this page inside your wallet app. Its own browser can see your wallet."
              : "Install the wallet app and open this page in the app's own browser. It can see your wallet."}
          </p>
          {phone ? (
            <div className={styles.phoneLinks}>
              {WALLET_IDS.map((w) => (
                <a key={w} className="btn outline small" href={inWallet(w)}>
                  {w}
                </a>
              ))}
            </div>
          ) : null}
        </Problem>
      </section>

      <p className={styles.srOnly} role="status">
        {said}
      </p>
    </div>
  );
}

/** One faucet: how to use it, and how much of its money is in the wallet. */
function Faucet(props: { have: number | undefined; need: number; unit: string; href?: string; label: string; limit: string; first?: boolean; button?: ReactNode; children: ReactNode }) {
  const { have, need, unit, href, label, limit, first, button, children } = props;
  const ok = have !== undefined && have >= need;
  return (
    <div className={`${styles.faucet} ${ok ? styles.faucetOk : ""}`}>
      <h3>{ok ? `${unit} is here ✓` : label}</h3>
      <div className={styles.bar} aria-hidden>
        <span style={{ width: `${Math.min(100, ((have ?? 0) / need) * 100)}%` }} />
      </div>
      <p className={styles.have}>
        <span className="muted">You have</span> <b>{have === undefined ? "…" : ok ? amount(have, unit) : figure(have)}</b>{" "}
        {ok ? null : <span className="muted">of {amount(need, unit)}</span>}
      </p>
      {ok ? null : (
        <>
          <p>{children}</p>
          {button !== undefined ? button : (
            <a className={`btn ${first ? "primary" : "outline"} ${styles.big}`} href={href} target="_blank" rel="noreferrer">
              {unit} faucet ↗
            </a>
          )}
          <p className={styles.quiet}>{limit}</p>
        </>
      )}
    </div>
  );
}

function Problem({ q, children }: { q: string; children: ReactNode }) {
  return (
    <details className={styles.problem} name="start-stuck">
      <summary>{q}</summary>
      <div>{children}</div>
    </details>
  );
}

/** The last step: lights on, and where to go next. */
function Finish({ role, name, money, enough, onMoney }: { role: Role; name: string | undefined; money: Money | null; enough: boolean; onMoney: () => void }) {
  return (
    <section className={styles.finish} data-finish aria-labelledby="finish-heading">
      <div className={styles.lights} aria-hidden>
        <i />
        <i />
        <i />
      </div>
      <div className={styles.confetti} aria-hidden>
        {Array.from({ length: 20 }, (_, i) => (
          <i key={i} style={{ left: `${(i * 37 + 5) % 100}%`, animationDelay: `${(i % 7) * 0.16}s` }} />
        ))}
      </div>
      <h2 id="finish-heading" data-focus tabIndex={-1}>
        {role === "play" ? "You're on!" : role === "band" ? `You're on, ${name ?? "band"}!` : `Doors open, ${name ?? "venue"}!`}
      </h2>
      <p>{role === "play" ? "You have a wallet with play money in it. Now use it." : "Your profile is on Solana. That was the hard part. Now have fun with it."}</p>
      <div className={styles.next}>
        <Link href="/capstone/demo" className={styles.nextMain}>
          <b>Play the one-show demo</b>
          <span>Press Play. Watch a band, a venue and two fans run a show.</span>
        </Link>
        <Link href="/capstone/demo#tour">
          <b>Run a whole tour</b>
          <span>Several shows in a row. Most of your play money comes back at the end.</span>
        </Link>
        {role === "band" ? (
          <Link href="/dashboard">
            <b>Open my dashboard</b>
            <span>Plan your own tour with your booking agent.</span>
          </Link>
        ) : role === "venue" ? (
          <Link href="/venue">
            <b>Open my venue</b>
            <span>See who wants a night. Say yes or no.</span>
          </Link>
        ) : null}
      </div>
      {!enough && money ? (
        <div className={styles.short}>
          <p>
            The demos need {amount(DEMO_SOL, "SOL")} and {amount(DEMO_USDC, "USDC")}. You have {amount(money.sol, "SOL")} and {amount(money.usdc, "USDC")}.
          </p>
          <button type="button" className="btn outline" onClick={onMoney}>
            Get more play money
          </button>
        </div>
      ) : null}
    </section>
  );
}
