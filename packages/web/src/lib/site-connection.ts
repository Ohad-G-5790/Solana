import { utils } from "@anchor-lang/core";
import {
  Connection,
  TransactionExpiredBlockheightExceededError,
  TransactionExpiredTimeoutError,
  type Commitment,
  type RpcResponseAndContext,
  type SendOptions,
  type SignatureResult,
  type TransactionConfirmationStrategy,
} from "@solana/web3.js";
import { politeFetch } from "./rpc";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const ASK_EVERY_MS = 1_000;
const GIVE_UP_MS = 120_000;
/** A node may run a few blocks behind the one that gave the block height. */
const SPARE_BLOCKS = 12;

/**
 * The pages' connection to devnet: every request goes over `politeFetch`, so to Helius first. That includes the wait
 * for a transaction. web3.js would listen for it on a socket to the public endpoint, and when that one refuses,
 * a transaction that went through is reported as lost.
 */
export class SiteConnection extends Connection {
  constructor(endpoint: string) {
    super(endpoint, { commitment: "confirmed", fetch: politeFetch, disableRetryOnRateLimit: true });
  }

  /** When one way to devnet took the transaction but its answer got lost, the other one says "already processed". */
  async sendRawTransaction(raw: Buffer | Uint8Array | number[], options?: SendOptions): Promise<string> {
    try {
      return await super.sendRawTransaction(raw, options);
    } catch (error) {
      const bytes = Uint8Array.from(raw);
      // one byte with the number of signatures, then the first signature: the transaction's name
      if (/already been processed/i.test(String((error as Error)?.message))) return utils.bytes.bs58.encode(bytes.subarray(1, 65));
      throw error;
    }
  }

  async confirmTransaction(strategy: TransactionConfirmationStrategy | string, commitment?: Commitment): Promise<RpcResponseAndContext<SignatureResult>> {
    const signature = typeof strategy === "string" ? strategy : strategy.signature;
    const lastValid = typeof strategy !== "string" && "lastValidBlockHeight" in strategy ? strategy.lastValidBlockHeight : Infinity;
    const enough = commitment === "finalized" ? ["finalized"] : ["confirmed", "finalized"];
    for (let round = 1, began = Date.now(); ; round++) {
      // the height first: a transaction that is still unknown after its last block can no longer arrive
      const height = round % 5 === 0 && lastValid < Infinity ? await this.getBlockHeight("confirmed").catch(() => 0) : 0;
      const answer = await this.getSignatureStatuses([signature]).catch(() => null), status = answer?.value[0];
      if (answer && status && (status.err || enough.includes(status.confirmationStatus ?? ""))) return { context: answer.context, value: { err: status.err } };
      if (answer && !status && height > lastValid + SPARE_BLOCKS) throw new TransactionExpiredBlockheightExceededError(signature);
      if (Date.now() - began > GIVE_UP_MS) throw new TransactionExpiredTimeoutError(signature, GIVE_UP_MS / 1000);
      await sleep(ASK_EVERY_MS);
    }
  }
}
