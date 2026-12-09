import type { Metadata } from "next";
import { BundlesPage } from "@/components/catalog/bundles";
import { breadcrumbJsonLd } from "@/lib/seo";
import { jsonLd, publicOrigin } from "@/lib/server-api";

export async function generateMetadata(): Promise<Metadata> {
  const origin = await publicOrigin();
  const title = "Bundles";
  const description = "Several courses together, for less than buying them one by one.";
  const url = `${origin}/bundles`;
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { type: "website", title, description, url },
    twitter: { card: "summary_large_image", title, description },
  };
}

export default async function Page() {
  const origin = await publicOrigin();
  const ld = breadcrumbJsonLd([
    { name: "Home", url: origin },
    { name: "Bundles", url: `${origin}/bundles` },
  ]);
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(ld) }} />
      <BundlesPage />
    </>
  );
}
