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

/** The names must be the ones these wallets register under, or a visitor with the wallet installed sees it twice. */
export function standardWalletsToInstall(): BaseWalletAdapter[] {
  return [
    new GetWalletAdapter("Backpack" as WalletName, "https://backpack.app/download", `${BASE_PATH}/wallets/backpack.svg`),
    new GetWalletAdapter("OKX Wallet" as WalletName, "https://web3.okx.com/download", `${BASE_PATH}/wallets/okx.svg`),
    new GetWalletAdapter("Jupiter" as WalletName, "https://jup.ag/mobile", `${BASE_PATH}/wallets/jupiter.svg`),
  ];
}
