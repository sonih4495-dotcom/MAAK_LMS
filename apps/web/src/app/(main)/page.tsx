import type { Metadata } from "next";
import type { CatalogShelves } from "@open-lms/api-client";
import type { AcademyMeta, Category } from "@open-lms/types";
import { HomePage } from "@/components/home/home-page";
import { homeJsonLd } from "@/lib/seo";
import { jsonLd, publicOrigin, serverGet } from "@/lib/server-api";

export async function generateMetadata(): Promise<Metadata> {
  const [meta, origin] = await Promise.all([serverGet<AcademyMeta>("/meta", 300), publicOrigin()]);
  const name = meta?.academyName || "Euron Open LMS";
  const description = meta?.tagline?.trim()
    ? `${meta.tagline.trim()} Video lessons, quizzes, instructor-reviewed projects and verifiable certificates.`
    : `${name}: video lessons, quizzes, instructor-reviewed projects and verifiable certificates.`;
  return {
    alternates: { canonical: origin },
    openGraph: { type: "website", title: name, description, url: origin },
    twitter: { card: "summary_large_image", title: name, description },
  };
}

export default async function Page() {
  const [meta, shelves, categories, origin] = await Promise.all([
    serverGet<AcademyMeta>("/meta", 300),
    serverGet<CatalogShelves>("/catalog/featured", 300),
    serverGet<Category[]>("/catalog/categories", 300),
    publicOrigin(),
  ]);
  const ld = homeJsonLd(meta, origin);
  return (
    <>
      {ld.map((entry, idx) => (
        <script key={idx} type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(entry) }} />
      ))}
      <HomePage initialMeta={meta} initialShelves={shelves} initialCategories={categories} />
    </>
  );
}
