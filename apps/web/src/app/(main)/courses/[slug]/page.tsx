import type { Metadata } from "next";
import type { AcademyMeta, CourseDetail } from "@open-lms/types";
import { CoursePage } from "@/components/course/course-page";
import { courseJsonLd, plainText } from "@/lib/seo";
import { jsonLd, publicOrigin, serverGet } from "@/lib/server-api";

type Props = { params: Promise<{ slug: string }> };

const enc = encodeURIComponent;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const course = await serverGet<CourseDetail>(`/catalog/courses/${enc(slug)}`);
  if (!course) return { title: "Course", robots: { index: false } };
  const description = course.subtitle || plainText(course.descriptionHtml) || undefined;
  const url = `${await publicOrigin()}/courses/${enc(course.slug)}`;
  const images = course.coverUrl ? [{ url: course.coverUrl, alt: course.title }] : undefined;
  return {
    title: course.title,
    description,
    alternates: { canonical: url },
    openGraph: { type: "website", title: course.title, description, url, images },
    twitter: { card: course.coverUrl ? "summary_large_image" : "summary", title: course.title, description, images: course.coverUrl ? [course.coverUrl] : undefined },
  };
}

export default async function Page({ params }: Props) {
  const { slug } = await params;
  const [course, meta, origin] = await Promise.all([serverGet<CourseDetail>(`/catalog/courses/${enc(slug)}`), serverGet<AcademyMeta>("/meta", 600), publicOrigin()]);
  const ld = course ? courseJsonLd(course, meta, origin) : [];
  return (
    <>
      {ld.map((entry, idx) => (
        <script key={idx} type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(entry) }} />
      ))}
      <CoursePage slug={slug} initialCourse={course} />
    </>
  );
}
