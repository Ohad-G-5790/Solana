import type { Metadata } from "next";
import { StartGuide } from "@/components/StartGuide";

const title = "Start here: your wallet and profile, step by step";
const description =
  "New to Solana? Get a wallet, switch it to play money, connect it and make your band or venue profile on Greenroom, one small step at a time. Then play the demo yourself.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/start/" },
  openGraph: { type: "website", siteName: "Greenroom", title: `${title} · Greenroom`, description, url: "/start/", images: [{ url: "/og.png", width: 1200, height: 630 }] },
};

export default function StartPage() {
  return <StartGuide />;
}
