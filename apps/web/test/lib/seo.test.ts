import { describe, expect, it } from "vitest";
import type { AcademyMeta, BundleDetail, CourseCard, CourseDetail, Instructor, Plan } from "@open-lms/types";
import { bundleJsonLd, catalogJsonLd, courseJsonLd, decimalPrice, homeJsonLd, instructorJsonLd, plainText, plansJsonLd } from "@/lib/seo";

const origin = "https://maaklms.vercel.app";

const meta: AcademyMeta = {
  academyName: "HKS Institute",
  tagline: "Learn by doing.",
  logoUrl: null,
  registration: "OPEN",
  currencies: ["USD", "INR"],
  defaultCurrency: "USD",
  payments: {
    stripe: { enabled: true, publishableKey: null },
    razorpay: { enabled: false, keyId: null, checkoutScriptUrl: "https://checkout.razorpay.com/v1/checkout.js" },
    routing: { USD: "STRIPE" },
  },
  subscriptions: true,
  ai: { quizGeneration: false, gradingAssist: false, polish: false },
  support: { email: "help@example.org" },
  mobile: { iosWebPurchaseLink: false, minSupportedVersion: null, downloadsEnabled: false, pushEnabled: false, appReturnSchemes: [] },
};

describe("seo helpers", () => {
  it("strips html and truncates meta descriptions cleanly", () => {
    expect(plainText("<p>Hello &amp; <strong>welcome</strong>&nbsp;learners!</p>")).toBe("Hello & welcome learners!");
    expect(plainText("<p>" + "a".repeat(200) + "</p>", 20)).toHaveLength(20);
  });

  it("formats currency minor units into decimal prices", () => {
    expect(decimalPrice({ amountMinor: 4999, currency: "USD" })).toBe("49.99");
    expect(decimalPrice({ amountMinor: 1500, currency: "JPY" })).toBe("1500");
  });

  it("builds home EducationalOrganization, WebSite SearchAction, and FAQPage JSON-LD", () => {
    const ld = homeJsonLd(meta, origin);
    expect(ld).toHaveLength(3);
    expect(ld[0]).toMatchObject({ "@type": "EducationalOrganization", name: "HKS Institute", url: origin });
    expect(ld[1]).toMatchObject({
      "@type": "WebSite",
      potentialAction: { "@type": "SearchAction", target: `${origin}/courses?q={search_term_string}` },
    });
    expect(ld[2]).toMatchObject({ "@type": "FAQPage" });
  });

  it("builds course JSON-LD with BreadcrumbList, syllabus sections, and Offer", () => {
    const course: CourseDetail = {
      id: "c1",
      slug: "practical-sql",
      title: "Practical SQL",
      subtitle: "Write queries that scale.",
      coverUrl: "https://cdn.example.org/sql.png",
      level: "BEGINNER",
      language: "en",
      accessMode: "PAID",
      includedInSubscription: true,
      instructors: [{ id: "u1", username: "maya", displayName: "Maya", avatarUrl: null, headline: null, role: "INSTRUCTOR", bio: null, website: null }],
      categories: [{ slug: "data", name: "Data" }],
      itemCount: 5,
      durationSeconds: 3600,
      enrollmentCount: 120,
      rating: { average: 4.8, count: 24 },
      price: { amountMinor: 2900, currency: "USD" },
      compareAt: null,
      featured: true,
      publishedAt: "2026-01-01T00:00:00Z",
      viewer: null,
      status: "PUBLISHED",
      descriptionHtml: "<p>SQL fundamentals</p>",
      outcomes: ["Write joins"],
      prerequisites: ["Basic spreadsheet familiarity"],
      certificateEnabled: true,
      allowDownloads: false,
      sections: [{ id: "s1", title: "Foundations", durationSeconds: 1800, items: [{ id: "i1", kind: "LECTURE", title: "SELECT basics", lectureKind: "VIDEO", durationSeconds: 600, isPreview: true }] }],
      counts: { lectures: 1, quizzes: 0, assignments: 0, articles: 0, pdfs: 0 },
      ratingBreakdown: { "1": 0, "2": 0, "3": 0, "4": 4, "5": 20 },
      access: { state: "SIGNED_OUT", free: false, price: { amountMinor: 2900, currency: "USD" } },
      bundles: [],
      updatedAt: "2026-01-02T00:00:00Z",
    };

    const ld = courseJsonLd(course, meta, origin);
    expect(ld[0]).toMatchObject({ "@type": "BreadcrumbList" });
    expect(ld[1]).toMatchObject({
      "@type": "Course",
      name: "Practical SQL",
      offers: { "@type": "Offer", price: "29.00", priceCurrency: "USD" },
      syllabusSections: [{ "@type": "Syllabus", name: "Foundations", timeRequired: "PT30M" }],
    });
  });

  it("builds catalog, bundle, instructor, and plans JSON-LD", () => {
    const card: CourseCard = {
      id: "c1",
      slug: "practical-sql",
      title: "Practical SQL",
      subtitle: null,
      coverUrl: null,
      level: "BEGINNER",
      language: "en",
      accessMode: "FREE",
      includedInSubscription: false,
      instructors: [],
      categories: [{ slug: "data", name: "Data" }],
      itemCount: 1,
      durationSeconds: 600,
      enrollmentCount: 10,
      rating: null,
      price: null,
      compareAt: null,
      featured: false,
      publishedAt: null,
      viewer: null,
    };
    const bundle: BundleDetail = {
      id: "b1",
      slug: "data-pack",
      title: "Data Pack",
      description: "Two data courses",
      coverUrl: null,
      courseCount: 1,
      price: { amountMinor: 4900, currency: "USD" },
      separately: { amountMinor: 5800, currency: "USD" },
      courses: [card],
      viewerOwnsAll: false,
    };
    const instructor: Instructor = {
      id: "u1",
      username: "maya",
      displayName: "Maya",
      avatarUrl: null,
      headline: "Data Educator",
      role: "INSTRUCTOR",
      bio: "Teaches SQL",
      website: "https://maya.example.org",
    };
    const plan: Plan = {
      id: "p1",
      slug: "all-access",
      name: "All Access",
      description: "Everything included",
      features: ["Certificates"],
      trialDays: 7,
      prices: [{ id: "pp1", interval: "MONTH", price: { amountMinor: 1900, currency: "USD" } }],
      includedCourseCount: 12,
    };

    expect(catalogJsonLd([card], origin)[1]).toMatchObject({ "@type": "CollectionPage" });
    expect(bundleJsonLd(bundle, meta, origin)[1]).toMatchObject({ "@type": "Product", offers: { price: "49.00" } });
    expect(instructorJsonLd(instructor, [card], origin)[1]).toMatchObject({ "@type": "ProfilePage", mainEntity: { "@type": "Person", name: "Maya" } });
    expect(plansJsonLd([plan], meta, origin)[1]).toMatchObject({ "@type": "OfferCatalog" });
  });
});
