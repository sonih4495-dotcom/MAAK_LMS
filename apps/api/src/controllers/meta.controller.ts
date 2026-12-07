/** Public facts about the academy: what the web app needs before anyone signs in. */
import type { AcademyMeta, CatalogPricingMode, DemoLoginAccount, DemoLoginsResponse, DemoLoginTenant, UserRole } from "@open-lms/types";
import type { Request, Response } from "express";
import { z } from "zod";
import { aiAvailable, config, pushEnabled } from "../core/config";
import { getTenantId, getTenantInfo, getTenantSlug, isRootTenant, ROOT_TENANT_ID, runWithBypassRls } from "../core/tenant-context";
import { parse } from "../core/validate";
import { db } from "../db/kysely";
import { loadMedia, urlOf } from "../presenters/media.presenter";
import { atKey, decodeTime, encodeTime, olderThan, pageBy } from "../repositories/keyset";
import { academyName, getSettings } from "../services/settings.service";
import { currentFeatures, getDecryptedGatewayConfig, hasTenantFeature } from "../services/tenant.service";

export async function meta(_req: Request, res: Response) {
  const settings = await getSettings();
  const features = currentFeatures();
  const ai = features.ai && aiAvailable();
  const tid = getTenantId();
  const tenantInfo = getTenantInfo();
  const [logo, plan, gw] = await Promise.all([
    loadMedia([settings.logoUploadId]),
    features.subscriptions ? db.selectFrom("plans").select("id").where("status", "=", "ACTIVE").executeTakeFirst() : Promise.resolve(undefined),
    getDecryptedGatewayConfig(tid),
  ]);
  const currencies = [settings.currencies.default, ...settings.currencies.enabled.filter((c) => c !== settings.currencies.default)];
  const routing: Record<string, "STRIPE" | "RAZORPAY"> = {};
  for (const c of currencies) {
    const wanted = settings.gateways.routing[c] ?? settings.gateways.fallback;
    // A currency routed to a gateway that is not configured falls back to the other one.
    routing[c] = wanted === "RAZORPAY" && !gw.razorpay.enabled ? "STRIPE" : wanted === "STRIPE" && !gw.stripe.enabled ? "RAZORPAY" : wanted;
  }
  const body: AcademyMeta = {
    academyName: await academyName(),
    tagline: settings.tagline,
    logoUrl: urlOf(logo, settings.logoUploadId),
    brandColor: settings.brandColor ?? null,
    tenant: {
      id: tid,
      slug: getTenantSlug(),
      customDomain: tenantInfo?.customDomain ?? null,
      isRoot: isRootTenant(),
    },
    features,
    catalogPricingMode: settings.learning.catalogPricingMode ?? "PAID",
    registration: settings.registration,
    currencies,
    defaultCurrency: settings.currencies.default,
    payments: {
      stripe: { enabled: features.payments && gw.stripe.enabled, publishableKey: features.payments && gw.stripe.enabled ? gw.stripe.publishableKey : null },
      razorpay: { enabled: features.payments && gw.razorpay.enabled, keyId: features.payments && gw.razorpay.enabled ? gw.razorpay.keyId : null, checkoutScriptUrl: config.RAZORPAY_CHECKOUT_SCRIPT_URL },
      routing,
    },
    subscriptions: features.subscriptions && !!plan,
    ai: { quizGeneration: ai, gradingAssist: ai, polish: ai },
    support: { email: settings.supportEmail },
    mobile: {
      iosWebPurchaseLink: settings.mobile.iosWebPurchaseLink,
      minSupportedVersion: settings.mobile.minSupportedVersion,
      downloadsEnabled: features.mobile && settings.learning.offline.enabled,
      pushEnabled: features.mobile && pushEnabled(),
      appReturnSchemes: config.MOBILE_RETURN_SCHEMES,
    },
  };
  res.setHeader("Cache-Control", "private, max-age=10");
  res.setHeader("Vary", "Host, X-Forwarded-Host");
  res.json(body);
}

const sitemapQuery = z.object({ type: z.enum(["courses", "bundles", "instructors"]), cursor: z.string().max(200).optional() }).strict();
const SITEMAP_PAGE = 1000;

/**
 * GET /api/meta/sitemap?type=courses|bundles|instructors: public paths for the web
 * app's sitemap, newest change first, 1000 per keyset page. Only what a signed-out
 * visitor may open: published courses, active bundles, instructors listed on a
 * published course.
 */
export async function sitemap(req: Request, res: Response) {
  const q = parse(sitemapQuery, req.query);
  const cursor = decodeTime(q.cursor);
  let rows: { key: string; id: string; _at: string }[];
  if (q.type === "courses") {
    rows = await db
      .selectFrom("courses as c")
      .select(["c.slug as key", "c.id", atKey("c.updated_at")])
      .where("c.status", "=", "PUBLISHED")
      .where(olderThan("c.updated_at", "c.id", cursor))
      .orderBy("c.updated_at", "desc")
      .orderBy("c.id", "desc")
      .limit(SITEMAP_PAGE + 1)
      .execute();
  } else if (q.type === "bundles") {
    rows = await db
      .selectFrom("bundles as b")
      .select(["b.slug as key", "b.id", atKey("b.updated_at")])
      .where("b.status", "=", "ACTIVE")
      .where(olderThan("b.updated_at", "b.id", cursor))
      .orderBy("b.updated_at", "desc")
      .orderBy("b.id", "desc")
      .limit(SITEMAP_PAGE + 1)
      .execute();
  } else {
    rows = await db
      .selectFrom("users as u")
      .select(["u.username as key", "u.id", atKey("u.updated_at")])
      .where("u.status", "=", "ACTIVE")
      .where((eb) =>
        eb.exists(
          eb.selectFrom("course_staff as s").innerJoin("courses as c", "c.id", "s.course_id").select("s.user_id").whereRef("s.user_id", "=", "u.id").where("s.listed", "=", true).where("c.status", "=", "PUBLISHED"),
        ),
      )
      .where(olderThan("u.updated_at", "u.id", cursor))
      .orderBy("u.updated_at", "desc")
      .orderBy("u.id", "desc")
      .limit(SITEMAP_PAGE + 1)
      .execute();
  }
  const page = pageBy(rows, SITEMAP_PAGE, (r) => encodeTime(r._at, r.id));
  const prefix = q.type === "courses" ? "/courses/" : q.type === "bundles" ? "/bundles/" : "/instructors/";
  res.setHeader("Cache-Control", "public, max-age=600");
  res.json({ items: page.items.map((r) => ({ path: `${prefix}${encodeURIComponent(String(r.key))}`, updatedAt: r._at })), nextCursor: page.nextCursor });
}

const ROLE_ORDER: Record<UserRole, number> = { ADMIN: 0, INSTRUCTOR: 1, FINANCE: 2, SUPPORT: 3, LEARNER: 4 };

/**
 * GET /api/meta/demo-logins: lists sample accounts across active institutes so
 * developers/testers can pick any institute user from the sign-in dropdown.
 * Never returns credentials when NODE_ENV === "production".
 */
export async function demoLogins(_req: Request, res: Response) {
  const currentTenantSlug = getTenantSlug();
  if (config.NODE_ENV === "production") {
    const empty: DemoLoginsResponse = { enabled: false, currentTenantSlug, tenants: [] };
    res.setHeader("Cache-Control", "no-store");
    res.json(empty);
    return;
  }

  const demoPassword = config.DEMO_PASSWORD || "Demo-5rY8U4Jnutwa";
  const tenants = await runWithBypassRls(async (): Promise<DemoLoginTenant[]> => {
    const tenantRows = await db
      .selectFrom("tenants")
      .select(["id", "slug", "name", "created_at"])
      .where("status", "=", "ACTIVE")
      .orderBy("created_at", "asc")
      .execute();

    const settingsRows = await db
      .selectFrom("settings")
      .select(["tenant_id", "value"])
      .where("key", "=", "academy")
      .execute();
    const modeByTenant = new Map<string, CatalogPricingMode>();
    for (const s of settingsRows) {
      const val = s.value as { learning?: { catalogPricingMode?: CatalogPricingMode } } | null;
      modeByTenant.set(s.tenant_id, val?.learning?.catalogPricingMode ?? "PAID");
    }

    const userRows = await db
      .selectFrom("users")
      .select(["id", "tenant_id", "email", "username", "display_name", "role", "is_super_admin"])
      .where("status", "=", "ACTIVE")
      .orderBy("email", "asc")
      .execute();

    const membershipRows = await db
      .selectFrom("user_student_groups as usg")
      .innerJoin("student_groups as sg", "sg.id", "usg.group_id")
      .select(["usg.user_id", "sg.slug", "sg.name"])
      .execute();
    const groupsByUser = new Map<string, string[]>();
    for (const m of membershipRows) {
      const list = groupsByUser.get(m.user_id) ?? [];
      list.push(m.slug.toUpperCase());
      groupsByUser.set(m.user_id, list);
    }

    const orderedTenants = [...tenantRows].sort((a, b) => {
      if (a.id === ROOT_TENANT_ID) return -1;
      if (b.id === ROOT_TENANT_ID) return 1;
      return a.name.localeCompare(b.name);
    });

    return orderedTenants
      .map((t): DemoLoginTenant => {
        const tenantUsers = userRows.filter((u) => u.tenant_id === t.id);
        const staff = tenantUsers
          .filter((u) => u.role !== "LEARNER")
          .sort((a, b) => (ROLE_ORDER[a.role] ?? 9) - (ROLE_ORDER[b.role] ?? 9) || a.display_name.localeCompare(b.display_name));
        const groupedLearners = tenantUsers.filter((u) => u.role === "LEARNER" && (groupsByUser.get(u.id)?.length ?? 0) > 0);
        const ungroupedLearners = tenantUsers.filter((u) => u.role === "LEARNER" && (groupsByUser.get(u.id)?.length ?? 0) === 0);
        const pickedLearners = [...groupedLearners, ...ungroupedLearners].slice(0, 6);

        const accounts: DemoLoginAccount[] = [...staff, ...pickedLearners].map((u) => ({
          id: u.id,
          email: u.email,
          username: String(u.username),
          displayName: u.display_name,
          role: u.role,
          isSuperAdmin: u.is_super_admin,
          tenantSlug: String(t.slug),
          tenantName: t.name,
          groupLabels: groupsByUser.get(u.id) ?? [],
          password: demoPassword,
        }));

        return {
          slug: String(t.slug),
          name: t.name,
          isRoot: t.id === ROOT_TENANT_ID,
          catalogPricingMode: modeByTenant.get(t.id) ?? "PAID",
          accounts,
        };
      })
      .filter((t) => t.accounts.length > 0);
  });

  const payload: DemoLoginsResponse = { enabled: true, currentTenantSlug, tenants };
  res.setHeader("Cache-Control", "no-store");
  res.json(payload);
}
