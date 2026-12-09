import type { AcademyMeta, BundleDetail, CourseCard, CourseDetail, Instructor, Money, Plan } from "@open-lms/types";

const enc = encodeURIComponent;

/** Plain text for meta descriptions and JSON-LD: strips tags, decodes common entities, collapses whitespace. */
export function plainText(html: string, max = 160): string {
  const t = html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

/** Decimal string in major units for schema.org `Offer.price`, matching the currency's minor-unit exponent. */
export function decimalPrice(money: Pick<Money, "amountMinor" | "currency">): string {
  const exp = new Intl.NumberFormat("en", { style: "currency", currency: money.currency }).resolvedOptions().maximumFractionDigits ?? 2;
  return (money.amountMinor / 10 ** exp).toFixed(exp);
}

/** Format a human-readable price string for GEO markdown outputs. */
export function formatDisplayPrice(money: Pick<Money, "amountMinor" | "currency">): string {
  const exp = new Intl.NumberFormat("en", { style: "currency", currency: money.currency }).resolvedOptions().maximumFractionDigits ?? 2;
  return new Intl.NumberFormat("en", { style: "currency", currency: money.currency }).format(money.amountMinor / 10 ** exp);
}

export function academyProvider(meta: AcademyMeta | null | undefined, origin: string) {
  return {
    "@type": "EducationalOrganization",
    name: meta?.academyName || "Academy",
    url: origin,
    sameAs: origin,
    ...(meta?.logoUrl ? { logo: meta.logoUrl } : {}),
    ...(meta?.support?.email ? { email: meta.support.email } : {}),
  };
}

export function breadcrumbJsonLd(items: { name: string; url: string }[]) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, idx) => ({
      "@type": "ListItem",
      position: idx + 1,
      name: item.name,
      item: item.url,
    })),
  };
}

export function faqJsonLd(entries: { question: string; answer: string }[]) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: entries.map((e) => ({
      "@type": "Question",
      name: e.question,
      acceptedAnswer: {
        "@type": "Answer",
        text: e.answer,
      },
    })),
  };
}

/** Home page graph: EducationalOrganization + WebSite with SearchAction + FAQPage. */
export function homeJsonLd(meta: AcademyMeta | null | undefined, origin: string) {
  const name = meta?.academyName || "Academy";
  const description = meta?.tagline?.trim() || `${name}: video lessons, quizzes, graded projects and verifiable certificates.`;
  return [
    {
      "@context": "https://schema.org",
      ...academyProvider(meta, origin),
      description,
    },
    {
      "@context": "https://schema.org",
      "@type": "WebSite",
      name,
      url: origin,
      description,
      potentialAction: {
        "@type": "SearchAction",
        target: `${origin}/courses?q={search_term_string}`,
        "query-input": "required name=search_term_string",
      },
    },
    faqJsonLd([
      {
        question: `What is included in a ${name} course?`,
        answer: "Courses include structured video lessons, articles, downloadable PDFs, section quizzes, and instructor-reviewed projects against a rubric.",
      },
      {
        question: "Do completed courses include verifiable certificates?",
        answer: "Yes. Completing a certificate-enabled course issues a unique serial and public verification page so employers can confirm authenticity.",
      },
      {
        question: "Can I try courses before paying or subscribe to an all-access plan?",
        answer: "Free courses and free preview lectures are available without payment, and subscription plans unlock included courses with flexible monthly or yearly billing.",
      },
    ]),
  ];
}

/** Catalog page ItemList + BreadcrumbList. */
export function catalogJsonLd(courses: CourseCard[], origin: string, title = "Course Catalog") {
  return [
    breadcrumbJsonLd([
      { name: "Home", url: origin },
      { name: title, url: `${origin}/courses` },
    ]),
    {
      "@context": "https://schema.org",
      "@type": "CollectionPage",
      name: title,
      url: `${origin}/courses`,
      mainEntity: {
        "@type": "ItemList",
        numberOfItems: courses.length,
        itemListElement: courses.slice(0, 20).map((c, idx) => ({
          "@type": "ListItem",
          position: idx + 1,
          url: `${origin}/courses/${enc(c.slug)}`,
          name: c.title,
        })),
      },
    },
  ];
}

/** schema.org Course + BreadcrumbList, with syllabus sections and Offer pricing. */
export function courseJsonLd(c: CourseDetail, meta: AcademyMeta | null, origin: string) {
  const url = `${origin}/courses/${enc(c.slug)}`;
  const price = c.access.state === "SIGNED_OUT" ? c.access.price : c.price;
  const offers =
    c.accessMode === "FREE"
      ? { "@type": "Offer", price: "0", priceCurrency: meta?.defaultCurrency ?? "USD", category: "Free", availability: "https://schema.org/InStock", url }
      : price
        ? { "@type": "Offer", price: decimalPrice(price), priceCurrency: price.currency, category: "Paid", availability: "https://schema.org/InStock", url }
        : c.accessMode === "SUBSCRIPTION_ONLY"
          ? { "@type": "Offer", category: "Subscription", availability: "https://schema.org/InStock", url: `${origin}/plans` }
          : undefined;

  const syllabusSections = c.sections.length
    ? c.sections.map((sec) => ({
        "@type": "Syllabus",
        name: sec.title,
        ...(sec.durationSeconds > 0 ? { timeRequired: `PT${Math.max(1, Math.round(sec.durationSeconds / 60))}M` } : {}),
        description: sec.items.map((item) => item.title).join(", "),
      }))
    : undefined;

  return [
    breadcrumbJsonLd([
      { name: "Home", url: origin },
      { name: "Courses", url: `${origin}/courses` },
      { name: c.title, url },
    ]),
    {
      "@context": "https://schema.org",
      "@type": "Course",
      name: c.title,
      description: c.subtitle || plainText(c.descriptionHtml, 500),
      url,
      image: c.coverUrl ?? undefined,
      inLanguage: c.language,
      provider: academyProvider(meta, origin),
      instructor: c.instructors.map((i) => ({ "@type": "Person", name: i.displayName, url: `${origin}/instructors/${enc(i.username)}` })),
      educationalLevel: c.level,
      teaches: c.outcomes.length ? c.outcomes : undefined,
      coursePrerequisites: c.prerequisites.length ? c.prerequisites : undefined,
      syllabusSections,
      aggregateRating:
        c.rating && c.rating.count > 0
          ? { "@type": "AggregateRating", ratingValue: c.rating.average.toFixed(1), ratingCount: c.rating.count, bestRating: 5, worstRating: 1 }
          : undefined,
      offers,
      hasCourseInstance: {
        "@type": "CourseInstance",
        courseMode: "online",
        courseWorkload: c.durationSeconds ? `PT${Math.max(1, Math.round(c.durationSeconds / 60))}M` : undefined,
      },
    },
  ];
}

/** Bundle detail JSON-LD: Product + included Course parts + BreadcrumbList. */
export function bundleJsonLd(b: BundleDetail, meta: AcademyMeta | null, origin: string) {
  const url = `${origin}/bundles/${enc(b.slug)}`;
  return [
    breadcrumbJsonLd([
      { name: "Home", url: origin },
      { name: "Bundles", url: `${origin}/bundles` },
      { name: b.title, url },
    ]),
    {
      "@context": "https://schema.org",
      "@type": "Product",
      name: b.title,
      description: b.description,
      url,
      image: b.coverUrl ?? undefined,
      brand: academyProvider(meta, origin),
      ...(b.price
        ? {
            offers: {
              "@type": "Offer",
              price: decimalPrice(b.price),
              priceCurrency: b.price.currency,
              availability: "https://schema.org/InStock",
              url,
            },
          }
        : {}),
      isRelatedTo: b.courses.map((c) => ({
        "@type": "Course",
        name: c.title,
        url: `${origin}/courses/${enc(c.slug)}`,
      })),
    },
  ];
}

/** Instructor profile JSON-LD: ProfilePage + Person + ItemList of courses + BreadcrumbList. */
export function instructorJsonLd(i: Instructor, courses: CourseCard[], origin: string) {
  const url = `${origin}/instructors/${enc(i.username)}`;
  return [
    breadcrumbJsonLd([
      { name: "Home", url: origin },
      { name: "Courses", url: `${origin}/courses` },
      { name: i.displayName, url },
    ]),
    {
      "@context": "https://schema.org",
      "@type": "ProfilePage",
      url,
      mainEntity: {
        "@type": "Person",
        name: i.displayName,
        url,
        description: i.headline ?? i.bio ?? undefined,
        image: i.avatarUrl ?? undefined,
        sameAs: i.website ? [i.website] : undefined,
        knowsAbout: courses.flatMap((c) => c.categories.map((cat) => cat.name)).filter((v, idx, arr) => arr.indexOf(v) === idx),
      },
      hasPart: courses.map((c) => ({
        "@type": "Course",
        name: c.title,
        url: `${origin}/courses/${enc(c.slug)}`,
      })),
    },
  ];
}

/** Subscription plans JSON-LD: OfferCatalog + FAQPage + BreadcrumbList. */
export function plansJsonLd(plans: Plan[], meta: AcademyMeta | null, origin: string) {
  const url = `${origin}/plans`;
  const name = meta?.academyName || "Academy";
  return [
    breadcrumbJsonLd([
      { name: "Home", url: origin },
      { name: "Plans", url },
    ]),
    {
      "@context": "https://schema.org",
      "@type": "OfferCatalog",
      name: `${name} Subscription Plans`,
      url,
      itemListElement: plans.map((p) => ({
        "@type": "Offer",
        name: p.name,
        description: p.description,
        url,
        ...(p.prices[0]
          ? {
              price: decimalPrice(p.prices[0].price),
              priceCurrency: p.prices[0].price.currency,
            }
          : {}),
      })),
    },
    faqJsonLd([
      {
        question: "What does a subscription plan unlock?",
        answer: "Each active plan unlocks all courses marked as included in the plan, along with quizzes, reviewed projects, and certificates.",
      },
      {
        question: "Can I cancel my subscription at any time?",
        answer: "Yes. You can cancel anytime from your account subscription settings, and your progress and earned certificates stay in your account.",
      },
    ]),
  ];
}
