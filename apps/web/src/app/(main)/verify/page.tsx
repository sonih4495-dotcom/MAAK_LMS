import type { Metadata } from "next";
import { VerifyForm } from "@/components/verify/verify";
import { publicOrigin } from "@/lib/server-api";

export async function generateMetadata(): Promise<Metadata> {
  const origin = await publicOrigin();
  const title = "Check a certificate";
  const description = "Confirm that a certificate is genuine from its serial.";
  const url = `${origin}/verify`;
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { type: "website", title, description, url },
    twitter: { card: "summary", title, description },
  };
}

export default function Page() {
  return <VerifyForm />;
}
