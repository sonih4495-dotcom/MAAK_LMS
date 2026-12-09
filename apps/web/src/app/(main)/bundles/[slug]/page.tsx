import type { Metadata } from "next";
import type { AcademyMeta, BundleDetail } from "@open-lms/types";
import { BundlePage } from "@/components/catalog/bundles";
import { bundleJsonLd, plainText } from "@/lib/seo";
import { jsonLd, publicOrigin, serverGet } from "@/lib/server-api";

type Props = { params: Promise<{ slug: string }> };

const enc = encodeURIComponent;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const b = await serverGet<BundleDetail>(`/catalog/bundles/${enc(slug)}`);
  if (!b) return { title: "Bundle", robots: { index: false } };
  const description = plainText(b.description, 160);
  const url = `${await publicOrigin()}/bundles/${enc(b.slug)}`;
  return {
    title: b.title,
    description,
    alternates: { canonical: url },
    openGraph: { type: "website", title: b.title, description, url, images: b.coverUrl ? [{ url: b.coverUrl, alt: b.title }] : undefined },
    twitter: { card: b.coverUrl ? "summary_large_image" : "summary", title: b.title, description, images: b.coverUrl ? [b.coverUrl] : undefined },
  };
}

export default async function Page({ params }: Props) {
  const { slug } = await params;
  const [bundle, meta, origin] = await Promise.all([serverGet<BundleDetail>(`/catalog/bundles/${enc(slug)}`), serverGet<AcademyMeta>("/meta", 600), publicOrigin()]);
  const ld = bundle ? bundleJsonLd(bundle, meta, origin) : [];
  return (
    <>
      {ld.map((entry, idx) => (
        <script key={idx} type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(entry) }} />
      ))}
      <BundlePage slug={slug} initialBundle={bundle} />
    </>
  );
}
