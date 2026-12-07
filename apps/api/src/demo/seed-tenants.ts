/**
 * Idempotent multi-tenant B2B sample data seeder:
 * creates two white-label institutes alongside HKS Institute (root),
 * provisions master courses, sets pricing/branding modes, creates student
 * groups (e.g. JAVA track), and seeds institute admins, instructors & students.
 *
 * Refuses to run when NODE_ENV === "production".
 */
import { sql } from "kysely";
import { config } from "../core/config";
import { withTransaction } from "../core/effects";
import { newId } from "../core/ids";
import { ROOT_TENANT_ID, runWithBypassRls } from "../core/tenant-context";
import { db, type Executor } from "../db/kysely";
import { closeRedis } from "../integrations/redis";
import { closeQueues } from "../jobs/registry";
import { hashPassword } from "../security/passwords";
import { clearTenantCache } from "../services/tenant.service";

interface SampleUserSpec {
  email: string;
  username: string;
  displayName: string;
  role: "ADMIN" | "INSTRUCTOR" | "FINANCE" | "SUPPORT" | "LEARNER";
  headline?: string;
  groupCodes?: string[];
}

interface SampleGroupSpec {
  slug: string;
  name: string;
  description: string;
  onlyAssignedVisible: boolean;
  isFreeCourses: boolean;
  courseSlugs: string[];
}

interface SampleTenantSpec {
  slug: string;
  name: string;
  brandColor: string;
  tagline: string;
  supportEmail: string;
  catalogPricingMode: "PAID" | "ALL_FREE" | "GROUP_BASED";
  allowCustomCourses: boolean;
  features: Record<string, boolean>;
  provisionedCourseSlugs: string[];
  groups: SampleGroupSpec[];
  users: SampleUserSpec[];
}

const SAMPLE_TENANTS: SampleTenantSpec[] = [
  {
    slug: "apex",
    name: "Apex Coding Academy",
    brandColor: "#4f46e5",
    tagline: "Role-based tech bootcamps & JAVA backend specialization tracks.",
    supportEmail: "help@apex.example.com",
    catalogPricingMode: "GROUP_BASED",
    allowCustomCourses: true,
    features: {
      payments: true,
      subscriptions: true,
      bundles: true,
      coupons: true,
      quizzes: true,
      assignments: true,
      certificates: true,
      community: true,
      ai: false,
      mobile: true,
    },
    provisionedCourseSlugs: [
      "building-reliable-apis",
      "git-and-code-review",
      "containers-and-kubernetes",
      "modern-typescript",
      "practical-sql",
    ],
    groups: [
      {
        slug: "java",
        name: "JAVA Backend Track",
        description: "Students in the JAVA cohort see only JAVA/backend courses and get them for free.",
        onlyAssignedVisible: true,
        isFreeCourses: true,
        courseSlugs: ["building-reliable-apis", "git-and-code-review", "containers-and-kubernetes"],
      },
      {
        slug: "fullstack",
        name: "Full-Stack Track",
        description: "TypeScript and SQL courses are free; other institute courses stay paid.",
        onlyAssignedVisible: false,
        isFreeCourses: true,
        courseSlugs: ["modern-typescript", "practical-sql"],
      },
    ],
    users: [
      { email: "admin@apex.example.com", username: "apex-admin", displayName: "Riya Mehta", role: "ADMIN", headline: "Apex Academy Administrator" },
      { email: "instructor@apex.example.com", username: "vikram-joshi", displayName: "Vikram Joshi", role: "INSTRUCTOR", headline: "Backend Lead & Instructor" },
      { email: "aarav.java@apex.example.com", username: "aarav-java", displayName: "Aarav Verma", role: "LEARNER", headline: "JAVA Track Student", groupCodes: ["java"] },
      { email: "sneha.java@apex.example.com", username: "sneha-java", displayName: "Sneha Patil", role: "LEARNER", headline: "JAVA Track Student", groupCodes: ["java"] },
      { email: "kavya.fs@apex.example.com", username: "kavya-fs", displayName: "Kavya Nair", role: "LEARNER", headline: "Full-Stack Track Student", groupCodes: ["fullstack"] },
      { email: "kabir.paid@apex.example.com", username: "kabir-paid", displayName: "Kabir Kapoor", role: "LEARNER", headline: "Standard Paid Learner" },
    ],
  },
  {
    slug: "brightpath",
    name: "BrightPath Institute",
    brandColor: "#059669",
    tagline: "Free open-access data science & ML upskilling for enrolled cohorts.",
    supportEmail: "help@brightpath.example.com",
    catalogPricingMode: "ALL_FREE",
    allowCustomCourses: false,
    features: {
      payments: true,
      subscriptions: false,
      bundles: false,
      coupons: false,
      quizzes: true,
      assignments: true,
      certificates: true,
      community: false,
      ai: false,
      mobile: true,
    },
    provisionedCourseSlugs: [
      "machine-learning-foundations",
      "statistics-for-decisions",
      "data-visualization-that-explains",
      "practical-sql",
    ],
    groups: [],
    users: [
      { email: "admin@brightpath.example.com", username: "bp-admin", displayName: "Neha Kulkarni", role: "ADMIN", headline: "BrightPath Institute Admin" },
      { email: "rohan@brightpath.example.com", username: "rohan-bp", displayName: "Rohan Deshmukh", role: "LEARNER", headline: "Data Cohort Student" },
      { email: "meera@brightpath.example.com", username: "meera-bp", displayName: "Meera Iyer", role: "LEARNER", headline: "ML Cohort Student" },
      { email: "arjun.bp@brightpath.example.com", username: "arjun-bp", displayName: "Arjun Malhotra", role: "LEARNER", headline: "Analytics Student" },
    ],
  },
];

async function upsertUserTx(
  trx: Executor,
  tenantId: string,
  spec: SampleUserSpec,
  passwordHash: string,
): Promise<string> {
  const existing = await trx
    .selectFrom("users")
    .select("id")
    .where("tenant_id", "=", tenantId)
    .where("email", "=", spec.email)
    .executeTakeFirst();
  if (existing) return existing.id;

  const id = newId();
  await trx
    .insertInto("users")
    .values({
      id,
      tenant_id: tenantId,
      email: spec.email,
      username: spec.username,
      display_name: spec.displayName,
      headline: spec.headline ?? null,
      password_hash: passwordHash,
      role: spec.role,
      status: "ACTIVE",
      email_verified_at: new Date(),
      is_super_admin: false,
    })
    .execute();
  return id;
}

export async function seedDemoTenants(): Promise<void> {
  if (config.NODE_ENV === "production") {
    throw new Error("demo:seed-tenants refuses to run with NODE_ENV=production");
  }
  const password = config.DEMO_PASSWORD || "Demo-5rY8U4Jnutwa";
  const hash = await hashPassword(password);

  try {
    await runWithBypassRls(async () => {
      const masterCourses = await db
        .selectFrom("courses")
        .select(["id", "slug"])
        .where("tenant_id", "=", ROOT_TENANT_ID)
        .execute();
      const courseBySlug = new Map(masterCourses.map((c) => [String(c.slug), c.id]));

      for (const spec of SAMPLE_TENANTS) {
        await withTransaction(async (trx) => {
          let tenant = await trx
            .selectFrom("tenants")
            .select(["id"])
            .where("slug", "=", spec.slug)
            .executeTakeFirst();

          let tenantId = tenant?.id;
          if (!tenantId) {
            tenantId = newId();
            await trx
              .insertInto("tenants")
              .values({
                id: tenantId,
                slug: spec.slug,
                name: spec.name,
                status: "ACTIVE",
                allow_custom_courses: spec.allowCustomCourses,
                features: JSON.stringify(spec.features),
              })
              .execute();
          }

          // Academy branding & pricing mode settings
          const academyValue = {
            academyName: spec.name,
            tagline: spec.tagline,
            brandColor: spec.brandColor,
            supportEmail: spec.supportEmail,
            learning: { catalogPricingMode: spec.catalogPricingMode },
            seller: { legalName: spec.name, address: "", taxId: null, email: spec.supportEmail },
          };
          const existingSetting = await trx
            .selectFrom("settings")
            .select("key")
            .where("tenant_id", "=", tenantId)
            .where("key", "=", "academy")
            .executeTakeFirst();
          if (!existingSetting) {
            await trx
              .insertInto("settings")
              .values({
                tenant_id: tenantId,
                key: "academy",
                value: JSON.stringify(academyValue),
              })
              .execute();
          }

          // Provision master courses & copy active root prices
          const provisionedIds = spec.provisionedCourseSlugs
            .map((s) => courseBySlug.get(s))
            .filter((id): id is string => !!id);
          if (provisionedIds.length) {
            await trx
              .insertInto("tenant_courses")
              .values(provisionedIds.map((courseId) => ({ tenant_id: tenantId!, course_id: courseId, enabled: true })))
              .onConflict((oc) => oc.columns(["tenant_id", "course_id"]).doUpdateSet({ enabled: true }))
              .execute();

            const rootPrices = await trx
              .selectFrom("prices")
              .select(["sellable_type", "sellable_id", "currency", "amount_minor", "compare_at_minor", "interval"])
              .where("tenant_id", "=", ROOT_TENANT_ID)
              .where("sellable_type", "=", "COURSE")
              .where("sellable_id", "in", provisionedIds)
              .where("active", "=", true)
              .execute();
            for (const p of rootPrices) {
              const existsPrice = await trx
                .selectFrom("prices")
                .select("id")
                .where("tenant_id", "=", tenantId)
                .where("sellable_type", "=", "COURSE")
                .where("sellable_id", "=", p.sellable_id)
                .where("currency", "=", p.currency)
                .where("active", "=", true)
                .executeTakeFirst();
              if (!existsPrice) {
                await trx
                  .insertInto("prices")
                  .values({
                    id: newId(),
                    tenant_id: tenantId,
                    sellable_type: p.sellable_type,
                    sellable_id: p.sellable_id,
                    currency: p.currency,
                    amount_minor: p.amount_minor,
                    compare_at_minor: p.compare_at_minor,
                    interval: p.interval,
                    active: true,
                  })
                  .execute();
              }
            }
          }

          // Student groups (tracks)
          const groupIdBySlug = new Map<string, string>();
          for (const g of spec.groups) {
            const existingGroup = await trx
              .selectFrom("student_groups")
              .select("id")
              .where("tenant_id", "=", tenantId)
              .where(sql<boolean>`lower(slug) = ${g.slug.toLowerCase()}`)
              .executeTakeFirst();
            let groupId = existingGroup?.id;
            if (!groupId) {
              groupId = newId();
              await trx
                .insertInto("student_groups")
                .values({
                  id: groupId,
                  tenant_id: tenantId,
                  slug: g.slug,
                  name: g.name,
                  description: g.description,
                  only_assigned_visible: g.onlyAssignedVisible,
                })
                .execute();
            }
            groupIdBySlug.set(g.slug, groupId);

            const gCourseIds = g.courseSlugs
              .map((s) => courseBySlug.get(s))
              .filter((id): id is string => !!id);
            if (gCourseIds.length) {
              await trx
                .insertInto("student_group_courses")
                .values(gCourseIds.map((courseId) => ({ tenant_id: tenantId!, group_id: groupId!, course_id: courseId, is_free: g.isFreeCourses })))
                .onConflict((oc) => oc.columns(["group_id", "course_id"]).doUpdateSet({ is_free: g.isFreeCourses }))
                .execute();
            }
          }

          // Users & group memberships
          for (const u of spec.users) {
            const userId = await upsertUserTx(trx, tenantId, u, hash);
            for (const gSlug of u.groupCodes ?? []) {
              const gid = groupIdBySlug.get(gSlug);
              if (gid) {
                await trx
                  .insertInto("user_student_groups")
                  .values({ tenant_id: tenantId, user_id: userId, group_id: gid })
                  .onConflict((oc) => oc.columns(["user_id", "group_id"]).doNothing())
                  .execute();
              }
            }
          }
        });
      }
    });

    clearTenantCache();
    process.stdout.write(`\nSeeded sample institutes & logins (password: ${password}):\n`);
    for (const t of SAMPLE_TENANTS) {
      process.stdout.write(`  - ${t.name} (${t.slug}.localhost): ${t.users.map((u) => u.email).join(", ")}\n`);
    }
    process.stdout.write("\n");
  } finally {
    await closeQueues().catch(() => undefined);
    await closeRedis().catch(() => undefined);
  }
}
