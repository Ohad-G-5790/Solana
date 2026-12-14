import { BaseWalletAdapter, WalletNotReadyError, WalletReadyState, type SupportedTransactionVersions, type WalletName } from "@solana/wallet-adapter-base";
import type { PublicKey, TransactionSignature } from "@solana/web3.js";
import { BASE_PATH } from "./config";

/**
 * A wallet that connects through the Wallet Standard (Backpack, OKX, Jupiter):
 * once its extension is installed, the wallet registers itself and replaces
 * this entry (the adapter list drops an entry whose name a registered wallet
 * has). Until then the entry still shows in the wallet list, and choosing it
 * opens the wallet's download page instead of failing silently.
 */
class GetWalletAdapter extends BaseWalletAdapter {
  readonly readyState = WalletReadyState.NotDetected;
  readonly publicKey: PublicKey | null = null;
  readonly connecting = false;
  readonly supportedTransactionVersions: SupportedTransactionVersions = new Set(["legacy", 0] as const);

  constructor(
    readonly name: WalletName,
    readonly url: string,
    readonly icon: string,
  ) {
    super();
  }

  async connect(): Promise<void> {
    throw new WalletNotReadyError(); // the wallet provider opens `url`
  }
  async disconnect(): Promise<void> {}
  async sendTransaction(): Promise<TransactionSignature> {
    throw new WalletNotReadyError();
  }
}

/** Android's wallet-adapter entry: it is there on every Android phone, so it does not mean a wallet is. */
export const MOBILE_WALLET_ADAPTER = "Mobile Wallet Adapter";

/** What to call a wallet in a sentence. */
export const walletLabel = (name: string | undefined) => (!name || name === MOBILE_WALLET_ADAPTER ? "your wallet" : name);
/** An extension's window can open behind the browser; a phone shows the wallet's own screen. */
export const noWindow = (name: string) => (window.matchMedia("(pointer: fine)").matches ? `Click the ${name.replace("your ", "")} icon at the top right of your browser.` : `Open ${name} on your phone.`);

/** "Browse" in each wallet's deeplink docs (docs.phantom.com, docs.solflare.com, docs.backpack.app), read on 14 December 2026. */
const APPS: Record<string, string> = {
  Phantom: "https://phantom.com/ul/browse/",
  Solflare: "https://solflare.com/ul/v1/browse/",
  Backpack: "https://backpack.app/ul/v1/browse/",
};
/** A link that opens `page` in the wallet app's own browser, where the wallet is at hand. Null: no such app is known. */
export function inWalletApp(wallet: string, page: string): string | null {
  return APPS[wallet] ? `${APPS[wallet]}${encodeURIComponent(page)}?ref=${encodeURIComponent(new URL(page).origin)}` : null;
}
/** A phone or a tablet; an iPad says it is a Macintosh, but no Mac has a touch screen. */
export const onPhone = () => /iphone|ipad|ipod|android/i.test(navigator.userAgent) || (/macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

/** The names must be the ones these wallets register under, or a visitor with the wallet installed sees it twice. */
export function standardWalletsToInstall(): BaseWalletAdapter[] {
  return [
    new GetWalletAdapter("Backpack" as WalletName, "https://backpack.app/download", `${BASE_PATH}/wallets/backpack.svg`),
    new GetWalletAdapter("OKX Wallet" as WalletName, "https://web3.okx.com/download", `${BASE_PATH}/wallets/okx.svg`),
    new GetWalletAdapter("Jupiter" as WalletName, "https://jup.ag/mobile", `${BASE_PATH}/wallets/jupiter.svg`),
  ];
}
