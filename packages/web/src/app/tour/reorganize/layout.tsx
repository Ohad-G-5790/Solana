import type { Metadata } from "next";
import type { ReactNode } from "react";

const description = "Dates cancelled? Keep the tour going: a smaller room the same night, another room in town or a city near the route, booked in one approval.";

export const metadata: Metadata = {
  title: "Reorganize the tour",
  description,
  alternates: { canonical: "/tour/reorganize/" },
  openGraph: { type: "website", siteName: "Greenroom", title: "Reorganize the tour · Greenroom", description, url: "/tour/reorganize/", images: [{ url: "/og.png", width: 1200, height: 630 }] },
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
