import { execSync } from "node:child_process";
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Providers } from "@/components/Providers";
import { Shell } from "@/components/Shell";
import { buildRates } from "@/lib/rates-build";
import { DESCRIPTION, HOME_TITLE, SITE_URL, X_HANDLE, X_URL } from "@/lib/site";
// the brand type, shared with the agency deck, served with the site (no third-party font requests)
import "@fontsource-variable/dm-sans";
import "@fontsource-variable/space-grotesk";
import "./globals.css";

/**
 * The commit this page was built from, for the live checks (site-check.yml).
 * Read when the static pages are built, not in the browser: git itself first
 * (a Cloudflare build started by hand set its commit variable to "main"), then
 * the build services' variables.
 */
function builtFrom(): string {
  try {
    const sha = execSync("git rev-parse HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
    if (/^[0-9a-f]{40}$/.test(sha)) return sha;
  } catch {
    /* no git in this build: fall back to the environment */
  }
  return process.env.WORKERS_CI_COMMIT_SHA || process.env.CF_PAGES_COMMIT_SHA || process.env.GITHUB_SHA || "local";
}
const BUILD = builtFrom();

/** Who runs the site, for search engines: the brand, its address and its X account. */
const ORGANIZATION = JSON.stringify({
  "@context": "https://schema.org",
  "@type": "Organization",
  name: "Greenroom",
  url: SITE_URL,
  logo: `${SITE_URL}/og.png`,
  description: DESCRIPTION,
  sameAs: [X_URL],
}).replace(/</g, "\\u003c");

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: HOME_TITLE, template: "%s · Greenroom" },
  description: DESCRIPTION,
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    siteName: "Greenroom",
    url: "/",
    title: HOME_TITLE,
    description: DESCRIPTION,
    images: [{ url: "/og.png", width: 1200, height: 630, alt: "Greenroom: your tour, booked by agents. Approved by you." }],
  },
  // X reads the og: tags for title, text and image; this asks for the big card and names the account
  twitter: { card: "summary_large_image", site: X_HANDLE, creator: X_HANDLE },
  other: { "greenroom-build": BUILD },
};

export const viewport: Viewport = { themeColor: "#111512" };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const rates = await buildRates();
  return (
    // the head script below may mark <html> before React starts
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Wallet extensions need a secure page: send http:// visitors to https:// before anything loads. */}
        <script
          dangerouslySetInnerHTML={{
            __html: String.raw`if(location.protocol==='http:'&&!/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)&&!/\.(localhost|test)$/.test(location.hostname)){location.replace('https://'+location.host+location.pathname+location.search+location.hash)}`,
          }}
        />
        {/* A wallet remembered from an earlier visit reconnects once the page runs: no connect screen before that (BandSession takes over). */}
        <script
          dangerouslySetInnerHTML={{
            __html: String.raw`try{if(localStorage.getItem('walletName'))document.documentElement.setAttribute('data-wallet-remembered','')}catch(e){}`,
          }}
        />
      </head>
      <body>
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: ORGANIZATION }} />
        <Providers rates={rates}>
          <Shell>{children}</Shell>
        </Providers>
      </body>
    </html>
  );
}
