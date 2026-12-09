import { NextResponse } from "next/server";
import type { AcademyMeta, BundleCard, CourseCard, CourseDetail, Page, Plan } from "@open-lms/types";
import { formatDisplayPrice, plainText } from "@/lib/seo";
import { publicOrigin, serverGet } from "@/lib/server-api";

export const dynamic = "force-dynamic";

function formatDuration(seconds: number): string {
  if (!seconds || seconds <= 0) return "Self-paced";
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins} minutes`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

/**
 * Full GEO markdown knowledge base for LLM retrieval & indexing:
 * includes course descriptions, learning outcomes, prerequisites, instructors, and syllabi.
 */
export async function GET() {
  const origin = await publicOrigin();
  const [meta, coursesPage, bundlesPage, plans] = await Promise.all([
    serverGet<AcademyMeta>("/meta", 300),
    serverGet<Page<CourseCard>>("/catalog/courses?limit=50&sort=popular", 300),
    serverGet<Page<BundleCard>>("/catalog/bundles?limit=25", 300),
    serverGet<Plan[]>("/checkout/plans", 300),
  ]);

  const name = meta?.academyName || "Euron Open LMS";
  const tagline = meta?.tagline?.trim() || "Learn by doing, at your own pace.";
  const cards = coursesPage?.items ?? [];
  const details = (
    await Promise.all(cards.slice(0, 30).map((c) => serverGet<CourseDetail>(`/catalog/courses/${encodeURIComponent(c.slug)}`, 300)))
  ).filter((c): c is CourseDetail => Boolean(c));

  const lines: string[] = [
    `# ${name} — Full Course & Catalog Reference`,
    "",
    `> ${tagline}`,
    "",
    `- Canonical URL: ${origin}`,
    `- Supported Currencies: ${(meta?.currencies ?? ["USD"]).join(", ")}`,
    `- Subscriptions Enabled: ${meta?.subscriptions ? "Yes" : "No"}`,
    `- Certificate Verification: ${origin}/verify`,
    "",
  ];

  if (plans?.length) {
    lines.push("## Subscription Plans", "");
    for (const p of plans) {
      const prices = p.prices.map((pr) => `${formatDisplayPrice(pr.price)}/${pr.interval.toLowerCase()}`).join(", ");
      lines.push(`### ${p.name}`, `- URL: ${origin}/plans`, `- Description: ${p.description}`, `- Included Courses: ${p.includedCourseCount}`);
      if (prices) lines.push(`- Pricing: ${prices}`);
      if (p.trialDays > 0) lines.push(`- Free Trial: ${p.trialDays} days`);
      if (p.features.length) lines.push(`- Features: ${p.features.join("; ")}`);
      lines.push("");
    }
  }

  if (bundlesPage?.items?.length) {
    lines.push("## Bundles", "");
    for (const b of bundlesPage.items) {
      lines.push(
        `### ${b.title}`,
        `- URL: ${origin}/bundles/${encodeURIComponent(b.slug)}`,
        `- Courses Included: ${b.courseCount}`,
        ...(b.price ? [`- Price: ${formatDisplayPrice(b.price)}`] : []),
        `- Summary: ${b.description}`,
        "",
      );
    }
  }

  if (details.length) {
    lines.push("## Published Courses", "");
    for (const c of details) {
      const priceText =
        c.accessMode === "FREE"
          ? "Free"
          : c.accessMode === "SUBSCRIPTION_ONLY"
            ? "Included in subscription plans"
            : c.price
              ? formatDisplayPrice(c.price)
              : "See course page";

      lines.push(
        `### ${c.title}`,
        `- URL: ${origin}/courses/${encodeURIComponent(c.slug)}`,
        `- Level: ${c.level}`,
        `- Language: ${c.language}`,
        `- Duration: ${formatDuration(c.durationSeconds)}`,
        `- Price / Access: ${priceText}`,
        `- Certificate: ${c.certificateEnabled ? "Yes (publicly verifiable)" : "No"}`,
      );
      if (c.rating && c.rating.count > 0) lines.push(`- Rating: ${c.rating.average.toFixed(1)}/5 (${c.rating.count} reviews)`);
      if (c.instructors.length) {
        lines.push(`- Instructors: ${c.instructors.map((i) => `${i.displayName} (${origin}/instructors/${encodeURIComponent(i.username)})`).join(", ")}`);
      }
      if (c.categories.length) lines.push(`- Categories: ${c.categories.map((cat) => cat.name).join(", ")}`);
      const desc = c.subtitle || plainText(c.descriptionHtml, 400);
      if (desc) lines.push(`- Overview: ${desc}`);
      if (c.outcomes.length) {
        lines.push("- Learning Outcomes:");
        for (const o of c.outcomes) lines.push(`  - ${o}`);
      }
      if (c.prerequisites.length) {
        lines.push("- Prerequisites:");
        for (const p of c.prerequisites) lines.push(`  - ${p}`);
      }
      if (c.sections.length) {
        lines.push("- Curriculum:");
        for (const s of c.sections) {
          lines.push(`  - ${s.title} (${s.items.length} items)`);
          for (const item of s.items) {
            lines.push(`    - [${item.kind}] ${item.title}${item.isPreview ? " (Free Preview)" : ""}`);
          }
        }
      }
      lines.push("");
    }
  }

  return new NextResponse(lines.join("\n"), {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": "public, max-age=300, s-maxage=600, stale-while-revalidate=3600",
    },
  });
}
