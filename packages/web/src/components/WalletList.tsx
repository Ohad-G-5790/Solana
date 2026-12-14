"use client";

import { WalletReadyState, type WalletName } from "@solana/wallet-adapter-base";
import { useWallet, type Wallet } from "@solana/wallet-adapter-react";
import { WalletModalContext } from "@solana/wallet-adapter-react-ui";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { usePickAgain } from "@/lib/pick-again";
import { inWalletApp, MOBILE_WALLET_ADAPTER, onPhone } from "@/lib/wallets";
import styles from "./WalletList.module.css";

/**
 * The window to pick a wallet from, in place of the library's: that one folds every other wallet away under "More
 * options" as soon as one is installed. Here they all stay in sight, the installed ones first. The class names are
 * the library's, so its look stays. A second click of a double click does nothing: it belongs to the button that
 * opened the window.
 */
export function WalletListProvider({ children }: { children: ReactNode }) {
  const [visible, setVisible] = useState(false);
  const { wallet, connected, select, disconnect } = useWallet();
  const pickAgain = usePickAgain();
  // "Change wallet", then the same wallet: the visitor wants the account it is on now
  const pick = useCallback((name: WalletName) => {
    if (!connected || wallet?.adapter.name !== name) return select(name);
    pickAgain(name);
    disconnect().catch(() => { /* it is let go of all the same */ });
  }, [connected, wallet, select, disconnect, pickAgain]);
  return <WalletModalContext.Provider value={{ visible, setVisible }}>
    {children}
    {visible && <WalletList onPick={pick} onClose={() => setVisible(false)} />}
  </WalletModalContext.Provider>;
}

const installed = (wallet: Wallet) => wallet.readyState === WalletReadyState.Installed;

function WalletList({ onPick, onClose }: { onPick: (name: WalletName) => void; onClose: () => void }) {
  const { wallets } = useWallet();
  const dialog = useRef<HTMLDialogElement>(null);
  const [phone] = useState(onPhone);
  const outside = useRef(false); // a press that began beside the window, not a drag out of it
  useEffect(() => {
    const window = dialog.current;
    if (!window?.open) window?.showModal();
  }, []);
  const close = () => dialog.current?.close(); // gives the keyboard back to the button that opened it, then onClose

  function pick(wallet: Wallet) {
    const app = phone && !installed(wallet) ? inWalletApp(wallet.adapter.name, window.location.href) : null;
    close();
    if (app) window.location.assign(app);
    else onPick(wallet.adapter.name);
  }
  function state(wallet: Wallet): string {
    if (wallet.adapter.name === MOBILE_WALLET_ADAPTER) return "";
    if (installed(wallet)) return "Installed";
    if (phone && inWalletApp(wallet.adapter.name, window.location.href)) return "Open app";
    return wallet.readyState === WalletReadyState.Loadable ? "On the web" : "Get it ↗";
  }

  return <dialog ref={dialog} className={styles.dialog} aria-labelledby="wallet-list-title" onClose={onClose}
    onMouseDown={(event) => { outside.current = event.target === event.currentTarget; }}
    onClick={(event) => { if (outside.current && event.target === event.currentTarget && event.detail < 2) close(); }}>
    <div className={`wallet-adapter-modal-wrapper ${styles.window}`}>
      <h1 id="wallet-list-title" className={`wallet-adapter-modal-title ${styles.title}`}>Connect your wallet</h1>
      <ul className="wallet-adapter-modal-list">
        {[...wallets].sort((a, b) => Number(installed(b)) - Number(installed(a))).map((wallet) => <li key={wallet.adapter.name}>
          <button type="button" className="wallet-adapter-button" onClick={(event) => { if (event.detail < 2) pick(wallet); }}>
            <i className="wallet-adapter-button-start-icon">
              {/* eslint-disable-next-line @next/next/no-img-element -- the wallets bring their own icons as data */}
              <img src={wallet.adapter.icon} alt="" />
            </i>
            {wallet.adapter.name === MOBILE_WALLET_ADAPTER ? "Wallet app on this phone" : wallet.adapter.name}
            <span>{state(wallet)}</span>
          </button>
        </li>)}
      </ul>
      <p className={styles.help}>No wallet yet? <Link href="/start" onClick={close}>Set one up in 5 minutes</Link></p>
      <button type="button" className={`wallet-adapter-modal-button-close ${styles.close}`} onClick={close} aria-label="Close">
        <svg width="14" height="14" aria-hidden="true"><path d="M14 12.461 8.3 6.772l5.234-5.233L12.006 0 6.772 5.234 1.54 0 0 1.539l5.234 5.233L0 12.006l1.539 1.528L6.772 8.3l5.69 5.7L14 12.461z" /></svg>
      </button>
    </div>
  </dialog>;
}
