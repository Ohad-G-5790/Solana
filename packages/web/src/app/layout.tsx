import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Providers } from "@/components/Providers";
import { Shell } from "@/components/Shell";
import { DESCRIPTION, HOME_TITLE, SITE_URL } from "@/lib/site";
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
  // X reads the og: tags for title, text and image; this only asks for the big card
  twitter: { card: "summary_large_image" },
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
