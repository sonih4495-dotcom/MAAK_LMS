import { Suspense } from "react";
import type { Metadata } from "next";
import type { CourseCard, Page } from "@open-lms/types";
import { CatalogPage } from "@/components/catalog/catalog-page";
import { catalogJsonLd } from "@/lib/seo";
import { jsonLd, publicOrigin, serverGet } from "@/lib/server-api";

export async function generateMetadata(): Promise<Metadata> {
  const origin = await publicOrigin();
  const title = "Courses";
  const description = "Browse every course: search, filter by topic, level, language, duration and price.";
  const url = `${origin}/courses`;
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { type: "website", title, description, url },
    twitter: { card: "summary_large_image", title, description },
  };
}

export default async function CoursesPage() {
  const [coursesPage, origin] = await Promise.all([serverGet<Page<CourseCard>>("/catalog/courses?limit=20&sort=popular", 300), publicOrigin()]);
  const ld = catalogJsonLd(coursesPage?.items ?? [], origin);
  return (
    <>
      {ld.map((entry, idx) => (
        <script key={idx} type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(entry) }} />
      ))}
      <Suspense>
        <CatalogPage />
      </Suspense>
    </>
  );
}
