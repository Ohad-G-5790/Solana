"use client";

import { WalletReadyState } from "@solana/wallet-adapter-base";
import { useWallet, type Wallet } from "@solana/wallet-adapter-react";
import { WalletModalContext } from "@solana/wallet-adapter-react-ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { inWalletApp, MOBILE_WALLET_ADAPTER, onPhone } from "@/lib/wallets";
import styles from "./WalletList.module.css";

/**
 * The window to pick a wallet from, in place of the library's: that one folds every other wallet away under "More
 * options" as soon as one is installed. Here they all stay in sight, the installed ones first. The class names are
 * the library's, so its look stays.
 */
export function WalletListProvider({ children }: { children: ReactNode }) {
  const [visible, setVisible] = useState(false);
  return <WalletModalContext.Provider value={{ visible, setVisible }}>
    {children}
    {visible && <WalletList onClose={() => setVisible(false)} />}
  </WalletModalContext.Provider>;
}

const installed = (wallet: Wallet) => wallet.readyState === WalletReadyState.Installed;

function WalletList({ onClose }: { onClose: () => void }) {
  const { wallets, select } = useWallet();
  const dialog = useRef<HTMLDialogElement>(null);
  const [phone] = useState(onPhone);
  useEffect(() => {
    const window = dialog.current;
    if (!window?.open) window?.showModal();
  }, []);
  const close = () => dialog.current?.close(); // gives the keyboard back to the button that opened it, then onClose

  function pick(wallet: Wallet) {
    const app = phone && !installed(wallet) ? inWalletApp(wallet.adapter.name, window.location.href) : null;
    close();
    if (app) window.location.assign(app);
    else select(wallet.adapter.name);
  }
  function state(wallet: Wallet): string {
    if (installed(wallet)) return wallet.adapter.name === MOBILE_WALLET_ADAPTER ? "" : "Installed";
    if (phone && inWalletApp(wallet.adapter.name, window.location.href)) return "Open app";
    return wallet.readyState === WalletReadyState.Loadable ? "On the web" : "Get it ↗";
  }

  return <dialog ref={dialog} className={styles.dialog} aria-labelledby="wallet-list-title" onClose={onClose}
    onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
    <div className={`wallet-adapter-modal-wrapper ${styles.window}`}>
      <h1 id="wallet-list-title" className={`wallet-adapter-modal-title ${styles.title}`}>Connect your wallet</h1>
      <ul className="wallet-adapter-modal-list">
        {[...wallets].sort((a, b) => Number(installed(b)) - Number(installed(a))).map((wallet) => <li key={wallet.adapter.name}>
          <button type="button" className="wallet-adapter-button" onClick={() => pick(wallet)}>
            <i className="wallet-adapter-button-start-icon">
              {/* eslint-disable-next-line @next/next/no-img-element -- the wallets bring their own icons as data */}
              <img src={wallet.adapter.icon} alt="" />
            </i>
            {wallet.adapter.name === MOBILE_WALLET_ADAPTER ? "Wallet app on this phone" : wallet.adapter.name}
            <span>{state(wallet)}</span>
          </button>
        </li>)}
      </ul>
      <button type="button" className={`wallet-adapter-modal-button-close ${styles.close}`} onClick={close} aria-label="Close">
        <svg width="14" height="14" aria-hidden="true"><path d="M14 12.461 8.3 6.772l5.234-5.233L12.006 0 6.772 5.234 1.54 0 0 1.539l5.234 5.233L0 12.006l1.539 1.528L6.772 8.3l5.69 5.7L14 12.461z" /></svg>
      </button>
    </div>
  </dialog>;
}
