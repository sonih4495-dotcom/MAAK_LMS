import type { Metadata } from "next";
import type { CourseCard, Instructor } from "@open-lms/types";
import { InstructorPage } from "@/components/instructor/instructor-page";
import { instructorJsonLd, plainText } from "@/lib/seo";
import { jsonLd, publicOrigin, serverGet } from "@/lib/server-api";

type Props = { params: Promise<{ username: string }> };

const enc = encodeURIComponent;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { username } = await params;
  const r = await serverGet<{ instructor: Instructor; courses: CourseCard[] }>(`/catalog/instructors/${enc(username)}`);
  if (!r) return { title: "Instructor", robots: { index: false } };
  const i = r.instructor;
  const description = plainText(i.headline ?? i.bio ?? `Courses by ${i.displayName}`, 160);
  const url = `${await publicOrigin()}/instructors/${enc(i.username)}`;
  return {
    title: i.displayName,
    description,
    alternates: { canonical: url },
    openGraph: { type: "profile", title: i.displayName, description, url, images: i.avatarUrl ? [{ url: i.avatarUrl, alt: i.displayName }] : undefined },
    twitter: { card: i.avatarUrl ? "summary_large_image" : "summary", title: i.displayName, description, images: i.avatarUrl ? [i.avatarUrl] : undefined },
  };
}

export default async function Page({ params }: Props) {
  const { username } = await params;
  const [data, origin] = await Promise.all([serverGet<{ instructor: Instructor; courses: CourseCard[] }>(`/catalog/instructors/${enc(username)}`), publicOrigin()]);
  const ld = data ? instructorJsonLd(data.instructor, data.courses, origin) : [];
  return (
    <>
      {ld.map((entry, idx) => (
        <script key={idx} type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(entry) }} />
      ))}
      <InstructorPage username={username} initialData={data} />
    </>
  );
}
