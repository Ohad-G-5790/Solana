"use client";

import type { ReactNode } from "react";
import { markConnectIntent } from "@/lib/connect-intent";
import { WalletButton } from "./WalletButton";

/** A Connect wallet button that opens `to` (your dashboard) once this click connects a wallet. */
export function ConnectAndGo({ to = "/dashboard", children = "Connect wallet" }: { to?: string; children?: ReactNode }) {
  return (
    <span className="connect-go" onClickCapture={() => markConnectIntent(to)}>
      <WalletButton>{children}</WalletButton>
    </span>
  );
}
