import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Providers } from "@/components/Providers";
import { Shell } from "@/components/Shell";
// the brand type, shared with the agency deck, served with the site (no third-party font requests)
import "@fontsource-variable/dm-sans";
import "@fontsource-variable/space-grotesk";
import "./globals.css";

/**
 * The commit this page was built from, for the live checks (site-check.yml):
 * Cloudflare Workers Builds, Cloudflare Pages and GitHub Actions each name it
 * differently. Read when the static pages are built, not in the browser.
 */
const BUILD = process.env.WORKERS_CI_COMMIT_SHA || process.env.CF_PAGES_COMMIT_SHA || process.env.GITHUB_SHA || "local";

export const metadata: Metadata = {
  title: "Greenroom",
  description: "AI agents that book concert tours on Solana: escrowed tickets, sell-through thresholds, automatic refunds and settlement.",
  other: { "greenroom-build": BUILD },
};

export const viewport: Viewport = { themeColor: "#111512" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        {/* Wallet extensions need a secure page: send http:// visitors to https:// before anything loads. */}
        <script
          dangerouslySetInnerHTML={{
            __html: String.raw`if(location.protocol==='http:'&&!/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)&&!/\.(localhost|test)$/.test(location.hostname)){location.replace('https://'+location.host+location.pathname+location.search+location.hash)}`,
          }}
        />
      </head>
      <body>
        <Providers>
          <Shell>{children}</Shell>
        </Providers>
      </body>
    </html>
  );
}
