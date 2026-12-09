# SEO & GEO Optimization Prompt for Euron Open LMS

Use this prompt whenever extending, auditing, or customizing Search Engine Optimization (SEO) and Generative Engine Optimization (GEO) across the LMS web app (`apps/web`).

---

## Prompt

You are a Senior Technical SEO & GEO (Generative Engine Optimization) Engineer auditing and upgrading a **Next.js 15 App Router** monorepo LMS (`apps/web`, backed by `apps/api`).

### Goals
Ensure every public learning, commerce, and instructor page is:
1. **Fully crawlable in initial SSR HTML** (no empty loading skeletons for search engines or AI answer bots that do not execute client-side JavaScript).
2. **Richly structured with Schema.org JSON-LD** so Google Rich Results and LLM retrieval pipelines extract exact prices, ratings, syllabi, instructors, organizations, and FAQs.
3. **Discoverable by AI answer engines (GEO)** via `llmstxt.org`-compliant `/llms.txt` and `/llms-full.txt` endpoints and explicit AI-bot directives in `robots.txt`.
4. **Protected from duplicate/private indexing** via canonical URLs, `metadataBase`, and `noindex` guards on auth, classroom, checkout, account, certificate, and admin routes.

### Requirements

#### 1. Technical SEO & Metadata (`apps/web/src/app`)
- Set `metadataBase` dynamically in root `layout.tsx` using the request's public origin (`publicOrigin()`).
- Provide `title` (using `%s | <Academy Name>`), concise `description` (~140–160 chars), `alternates.canonical`, `openGraph` (`title`, `description`, `url`, `images`), and `twitter` cards on all public pages:
  - `/` (Home), `/courses` (Catalog), `/courses/[slug]`, `/bundles`, `/bundles/[slug]`, `/plans`, `/instructors/[username]`, `/verify`.
- Keep private/personal/transactional routes unindexed (`robots: { index: false, follow: false }` + `robots.ts` disallow):
  - `/api/`, `/admin/*`, `/learn/*`, `/my-learning`, `/checkout/*`, `/account/*`, `/notifications`, `/login`, `/signup`, `/forgot-password`, `/reset-password`, `/verify-email`, `/verify/[serial]`.

#### 2. SSR Content Hydration (`initialData`)
- Public pages must fetch initial public data on the server (`serverGet(...)`) and pass it as `initialData` into client components (`HomePage`, `CoursePage`, `BundlePage`, `PlansPage`, `InstructorPage`) so SSR HTML immediately contains `<h1>`, descriptions, outcomes, syllabus sections, pricing, and links without waiting for React Query hydration.
- Preserve currency/auth personalization on the client once `useDisplayCurrency()` and `useAuth()` resolve, without introducing React hydration mismatches.

#### 3. Structured Data (JSON-LD via `apps/web/src/lib/seo.ts`)
- Safely serialize all JSON-LD (`<` escaped as `\u003c`) using `jsonLd()`.
- Include:
  - **Home (`/`):** `EducationalOrganization` + `WebSite` (with `SearchAction` targeting `/courses?q={search_term_string}`) + `FAQPage` (how lessons, quizzes, projects, and verifiable certificates work).
  - **Catalog (`/courses`):** `CollectionPage` + `ItemList` of featured/published courses + `BreadcrumbList`.
  - **Course (`/courses/[slug]`):** `Course` (`provider` as `EducationalOrganization`, `instructor`, `educationalLevel`, `teaches`, `coursePrerequisites`, `aggregateRating`, `offers` for Free/Paid/Subscription, `hasCourseInstance` workload, and `syllabusSections` / `hasPart` outline) + `BreadcrumbList`.
  - **Bundle (`/bundles/[slug]`):** `Product` (`Offer` with savings comparison, `hasPart` listing included `Course` items) + `BreadcrumbList`.
  - **Plans (`/plans`):** `OfferCatalog` + `FAQPage` + `BreadcrumbList`.
  - **Instructor (`/instructors/[username]`):** `ProfilePage` + `Person` + `ItemList` of courses taught + `BreadcrumbList`.

#### 4. GEO (Generative Engine Optimization)
- Serve `/llms.txt` (`text/markdown; charset=utf-8`): concise, high-signal index following `llmstxt.org` with academy overview, key pages, top courses, bundles, plans, instructors, and link to `/llms-full.txt`.
- Serve `/llms-full.txt` (`text/markdown; charset=utf-8`): complete markdown catalog containing each published course's level, language, duration, rating, price, outcomes, prerequisites, instructors, and section/lecture outline so AI assistants can accurately cite and recommend courses.
- Update `robots.ts` to explicitly allow major search and AI crawlers (`OAI-SearchBot`, `GPTBot`, `ChatGPT-User`, `ClaudeBot`, `PerplexityBot`, `Google-Extended`, `Applebot-Extended`) on public catalog paths, `/llms.txt`, and `/llms-full.txt`, while blocking private routes.
- Update `sitemap.ts` to include all public landing pages (`/`, `/courses`, `/bundles`, `/plans`, `/verify`) plus paginated `courses`, `bundles`, and `instructors`.

#### 5. Verification
- Add unit tests for JSON-LD builders, HTML-to-plain-text sanitization, and currency formatting.
- Run `pnpm --filter @open-lms/web typecheck`, `pnpm --filter @open-lms/web test`, and `pnpm --filter @open-lms/web build`.
