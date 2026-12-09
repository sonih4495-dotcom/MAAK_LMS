import type { MetadataRoute } from "next";
import { publicOrigin } from "@/lib/server-api";

const PRIVATE_DISALLOW = ["/api/", "/admin", "/learn", "/my-learning", "/checkout", "/notifications", "/account", "/verify/", "/login", "/signup", "/forgot-password", "/reset-password", "/verify-email"];

/** Public pages and GEO endpoints are crawlable; private/transactional areas are not. */
export default async function robots(): Promise<MetadataRoute.Robots> {
  const origin = await publicOrigin();
  return {
    rules: [
      { userAgent: "*", allow: ["/", "/llms.txt", "/llms-full.txt"], disallow: PRIVATE_DISALLOW },
      { userAgent: ["OAI-SearchBot", "ChatGPT-User", "GPTBot", "ClaudeBot", "PerplexityBot", "Google-Extended", "Applebot-Extended"], allow: ["/", "/courses", "/bundles", "/plans", "/instructors", "/llms.txt", "/llms-full.txt"], disallow: PRIVATE_DISALLOW },
    ],
    sitemap: `${origin}/sitemap.xml`,
  };
}
