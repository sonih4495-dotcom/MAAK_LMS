import type { Metadata } from "next";
import type { AcademyMeta, Plan } from "@open-lms/types";
import { PlansPage } from "@/components/plans/plans-page";
import { plansJsonLd } from "@/lib/seo";
import { jsonLd, publicOrigin, serverGet } from "@/lib/server-api";

export async function generateMetadata(): Promise<Metadata> {
  const origin = await publicOrigin();
  const title = "Plans";
  const description = "One subscription for every course in the plan. Cancel any time.";
  const url = `${origin}/plans`;
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { type: "website", title, description, url },
    twitter: { card: "summary_large_image", title, description },
  };
}

export default async function Page() {
  const [plans, meta, origin] = await Promise.all([serverGet<Plan[]>("/checkout/plans", 300), serverGet<AcademyMeta>("/meta", 600), publicOrigin()]);
  const ld = plans ? plansJsonLd(plans, meta, origin) : [];
  return (
    <>
      {ld.map((entry, idx) => (
        <script key={idx} type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(entry) }} />
      ))}
      <PlansPage initialPlans={plans} />
    </>
  );
}
