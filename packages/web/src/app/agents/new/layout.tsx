import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Create your agent",
  description: "Create a band or venue agent in a few clicks and watch it try its first deals.",
  alternates: { canonical: "/agents/new/" },
  // a child replaces the whole openGraph object: keep the site name and the card image
  openGraph: { type: "website", siteName: "Greenroom", title: "Create your agent · Greenroom", description: "Create a band or venue agent in a few clicks and watch it try its first deals.", url: "/agents/new/", images: [{ url: "/og.png", width: 1200, height: 630 }] },
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
