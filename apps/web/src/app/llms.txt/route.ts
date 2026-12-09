import { NextResponse } from "next/server";
import type { AcademyMeta, BundleCard, Category, CourseCard, Page, Plan } from "@open-lms/types";
import { formatDisplayPrice } from "@/lib/seo";
import { publicOrigin, serverGet } from "@/lib/server-api";

export const dynamic = "force-dynamic";

function formatDurationShort(seconds: number): string {
  if (!seconds || seconds <= 0) return "";
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

function coursePriceSummary(c: CourseCard): string {
  if (c.accessMode === "FREE") return "Free";
  if (c.accessMode === "SUBSCRIPTION_ONLY") return "Subscription only";
  return c.price ? formatDisplayPrice(c.price) : "Paid";
}

/**
 * GEO / llmstxt.org index: concise, machine-readable overview of the academy,
 * public pages, courses, bundles, plans, and instructors for AI answer engines.
 */
export async function GET() {
  const origin = await publicOrigin();
  const [meta, coursesPage, bundlesPage, plans, categories, instructorsPage] = await Promise.all([
    serverGet<AcademyMeta>("/meta", 300),
    serverGet<Page<CourseCard>>("/catalog/courses?limit=50&sort=popular", 300),
    serverGet<Page<BundleCard>>("/catalog/bundles?limit=25", 300),
    serverGet<Plan[]>("/checkout/plans", 300),
    serverGet<Category[]>("/catalog/categories", 300),
    serverGet<Page<{ path: string; updatedAt: string }>>("/meta/sitemap?type=instructors", 300),
  ]);

  const name = meta?.academyName || "Euron Open LMS";
  const tagline = meta?.tagline?.trim() || "Self-paced video courses, quizzes, instructor-reviewed projects, and verifiable certificates.";
  const courses = coursesPage?.items ?? [];
  const bundles = bundlesPage?.items ?? [];
  const activePlans = plans ?? [];
  const activeCats = (categories ?? []).filter((c) => c.courseCount > 0);
  const instructors = instructorsPage?.items ?? [];

  const lines: string[] = [
    `# ${name}`,
    "",
    `> ${tagline}`,
    "",
    `- Full detailed catalog for LLMs: [${origin}/llms-full.txt](${origin}/llms-full.txt)`,
    `- Sitemap: [${origin}/sitemap.xml](${origin}/sitemap.xml)`,
    ...(meta?.support?.email ? [`- Support: ${meta.support.email}`] : []),
    "",
    "## Core Pages",
    `- [Home](${origin}/): Featured, popular, new, and free courses`,
    `- [Course Catalog](${origin}/courses): Search and filter all published courses by topic, level, language, price, and duration`,
    `- [Bundles](${origin}/bundles): Multi-course bundles at discounted pricing`,
    `- [Subscription Plans](${origin}/plans): All-access monthly and yearly memberships`,
    `- [Verify Certificate](${origin}/verify): Public certificate serial verification`,
  ];

  if (activeCats.length) {
    lines.push("", "## Topics");
    for (const cat of activeCats) {
      lines.push(`- [${cat.name}](${origin}/courses?category=${encodeURIComponent(cat.slug)}): ${cat.courseCount} published courses`);
    }
  }

  if (courses.length) {
    lines.push("", "## Courses");
    for (const c of courses) {
      const metaBits = [
        c.level.toLowerCase().replace("_", " "),
        formatDurationShort(c.durationSeconds),
        coursePriceSummary(c),
        c.rating && c.rating.count > 0 ? `${c.rating.average.toFixed(1)}/5 (${c.rating.count} reviews)` : "",
      ].filter(Boolean);
      const summary = c.subtitle ? `${c.subtitle} (${metaBits.join(" · ")})` : metaBits.join(" · ");
      lines.push(`- [${c.title}](${origin}/courses/${encodeURIComponent(c.slug)}): ${summary}`);
    }
  }

  if (bundles.length) {
    lines.push("", "## Bundles");
    for (const b of bundles) {
      const priceStr = b.price ? formatDisplayPrice(b.price) : "";
      const detail = [b.description.slice(0, 140), `${b.courseCount} courses`, priceStr].filter(Boolean).join(" · ");
      lines.push(`- [${b.title}](${origin}/bundles/${encodeURIComponent(b.slug)}): ${detail}`);
    }
  }

  if (activePlans.length) {
    lines.push("", "## Subscription Plans");
    for (const p of activePlans) {
      const prices = p.prices.map((pr) => `${formatDisplayPrice(pr.price)}/${pr.interval.toLowerCase()}`).join(" or ");
      lines.push(`- [${p.name}](${origin}/plans): ${p.description}${prices ? ` (${prices})` : ""} — includes ${p.includedCourseCount} courses`);
    }
  }

  if (instructors.length) {
    lines.push("", "## Instructors");
    for (const inst of instructors.slice(0, 30)) {
      const slug = inst.path.replace(/^\/instructors\//, "");
      lines.push(`- [${decodeURIComponent(slug)}](${origin}${inst.path})`);
    }
  }

  return new NextResponse(lines.join("\n") + "\n", {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": "public, max-age=300, s-maxage=600, stale-while-revalidate=3600",
    },
  });
}
