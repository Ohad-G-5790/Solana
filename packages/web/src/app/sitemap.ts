import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";

export const dynamic = "force-static";

/** The public pages: the pitch, the questions and answers, the demos, agent creation, the tools that work without a wallet, and the legal pages. */
const PAGES = ["/", "/start/", "/faq/", "/demo/", "/venue-demo/", "/venue-demo/nights/", "/agents/new/", "/venues/", "/planner/", "/privacy/", "/impressum/"];

export default function sitemap(): MetadataRoute.Sitemap {
  return PAGES.map((p) => ({ url: `${SITE_URL}${p}`, changeFrequency: "weekly", priority: p === "/" ? 1 : 0.6 }));
}
