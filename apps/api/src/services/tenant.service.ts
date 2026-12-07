/**
 * Multi-tenant resolution, per-tenant encrypted payment configuration, and super-admin
 * institute lifecycle & course provisioning.
 */
import crypto from "node:crypto";
import {
  DEFAULT_TENANT_FEATURES,
  TENANT_FEATURE_KEYS,
  type AdminTenantPaymentConfig,
  type SuperAdminTenant,
  type SuperAdminTenantCourse,
  type TenantFeatureKey,
  type TenantFeatures,
} from "@open-lms/types";
import { sql } from "kysely";
import { config, isRealKey, razorpayEnabled, stripeEnabled } from "../core/config";
import { requireArea, requireSuperAdmin, type Actor, type RequestMeta } from "../core/context";
import { withTransaction } from "../core/effects";
import { badRequest, conflict, forbidden, notFound } from "../core/errors";
import { newId } from "../core/ids";
import { getTenantId, getTenantInfo, ROOT_TENANT_FALLBACK, ROOT_TENANT_ID, ROOT_TENANT_SLUG, runWithBypassRls, runWithTenant, type TenantInfo } from "../core/tenant-context";
import { db, type Executor } from "../db/kysely";
import { hashPassword, passwordProblem } from "../security/passwords";
import { audit } from "./audit.service";
import { saveSettings } from "./settings.service";

// ─── Tenant Resolution & Cache ──────────────────────────────────────────────

const TENANT_CACHE_TTL_MS = 10_000;
const byHostCache = new Map<string, { at: number; value: TenantInfo | null }>();
const bySlugCache = new Map<string, { at: number; value: TenantInfo | null }>();
const byIdCache = new Map<string, { at: number; value: TenantInfo | null }>();

export function clearTenantCache(): void {
  byHostCache.clear();
  bySlugCache.clear();
  byIdCache.clear();
}

export function normalizeFeatures(raw: unknown): TenantFeatures {
  const obj = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const out = { ...DEFAULT_TENANT_FEATURES };
  for (const k of TENANT_FEATURE_KEYS) {
    if (typeof obj[k] === "boolean") out[k] = obj[k] as boolean;
  }
  return out;
}

function toTenantInfo(row: {
  id: string;
  slug: string;
  name: string;
  custom_domain: string | null;
  status: string;
  allow_custom_courses: boolean;
  features: unknown;
}): TenantInfo {
  return {
    id: row.id,
    slug: String(row.slug),
    name: row.name,
    customDomain: row.custom_domain ? String(row.custom_domain) : null,
    status: row.status === "SUSPENDED" ? "SUSPENDED" : "ACTIVE",
    allowCustomCourses: row.allow_custom_courses,
    features: normalizeFeatures(row.features),
  };
}

export function extractSubdomainSlug(hostname: string): string | null {
  const h = hostname.toLowerCase().replace(/\.$/, "");
  if (!h || h === "localhost" || h === "127.0.0.1" || /^\d+\.\d+\.\d+\.\d+$/.test(h)) return null;
  const parts = h.split(".");
  // e.g. alpha.localhost -> ["alpha", "localhost"]
  if (parts.length === 2 && parts[1] === "localhost") {
    const sub = parts[0];
    return sub && sub !== "www" && sub !== "api" ? sub : null;
  }
  // e.g. alpha.hksinstitute.com -> ["alpha", "hksinstitute", "com"]
  if (parts.length >= 3) {
    const sub = parts[0];
    if (sub && sub !== "www" && sub !== "api" && sub !== "app") return sub;
  }
  return null;
}

export async function resolveTenantById(id: string): Promise<TenantInfo | null> {
  const hit = byIdCache.get(id);
  if (hit && Date.now() - hit.at < TENANT_CACHE_TTL_MS) return hit.value;
  const row = await db
    .selectFrom("tenants")
    .select(["id", "slug", "name", "custom_domain", "status", "allow_custom_courses", "features"])
    .where("id", "=", id)
    .executeTakeFirst();
  const value = row ? toTenantInfo(row) : null;
  byIdCache.set(id, { at: Date.now(), value });
  return value;
}

export async function resolveTenantBySlug(slug: string): Promise<TenantInfo | null> {
  const s = slug.trim().toLowerCase();
  if (!s) return null;
  const hit = bySlugCache.get(s);
  if (hit && Date.now() - hit.at < TENANT_CACHE_TTL_MS) return hit.value;
  const row = await db
    .selectFrom("tenants")
    .select(["id", "slug", "name", "custom_domain", "status", "allow_custom_courses", "features"])
    .where("slug", "=", s)
    .executeTakeFirst();
  const value = row ? toTenantInfo(row) : null;
  bySlugCache.set(s, { at: Date.now(), value });
  return value;
}

export async function resolveTenantByHost(rawHost: string | undefined): Promise<TenantInfo> {
  const hostname = (rawHost ?? "").split(",")[0]?.trim().split(":")[0]?.toLowerCase() ?? "";
  if (!hostname) return (await resolveTenantById(ROOT_TENANT_ID)) ?? ROOT_TENANT_FALLBACK;

  const hit = byHostCache.get(hostname);
  if (hit && Date.now() - hit.at < TENANT_CACHE_TTL_MS) {
    return hit.value ?? (await resolveTenantById(ROOT_TENANT_ID)) ?? ROOT_TENANT_FALLBACK;
  }

  let resolved: TenantInfo | null = null;
  // 1. Exact custom domain match
  const byDomain = await db
    .selectFrom("tenants")
    .select(["id", "slug", "name", "custom_domain", "status", "allow_custom_courses", "features"])
    .where("custom_domain", "=", hostname)
    .executeTakeFirst();
  if (byDomain) resolved = toTenantInfo(byDomain);

  // 2. Subdomain slug match
  if (!resolved) {
    const sub = extractSubdomainSlug(hostname);
    if (sub) resolved = await resolveTenantBySlug(sub);
  }

  byHostCache.set(hostname, { at: Date.now(), value: resolved });
  if (resolved) return resolved;
  return (await resolveTenantById(ROOT_TENANT_ID)) ?? ROOT_TENANT_FALLBACK;
}

export async function isAllowedTenantOrigin(origin: string, baseOrigins: string[]): Promise<boolean> {
  if (baseOrigins.includes(origin)) return true;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  const hostname = parsed.hostname.toLowerCase();
  // Allow subdomains of any configured base origin (e.g. http://alpha.localhost:3530 when http://localhost:3530 is allowed).
  for (const base of baseOrigins) {
    try {
      const b = new URL(base);
      if (b.protocol === parsed.protocol && b.port === parsed.port && (hostname === b.hostname || hostname.endsWith(`.${b.hostname}`))) {
        return true;
      }
    } catch {
      /* ignore invalid */
    }
  }
  // Allow active tenant custom domains.
  const row = await db.selectFrom("tenants").select("id").where("custom_domain", "=", hostname).where("status", "=", "ACTIVE").executeTakeFirst();
  return !!row;
}

// ─── Feature Flags ──────────────────────────────────────────────────────────

export function currentFeatures(): TenantFeatures {
  return getTenantInfo()?.features ?? DEFAULT_TENANT_FEATURES;
}

export function hasTenantFeature(feature: TenantFeatureKey): boolean {
  return currentFeatures()[feature] !== false;
}

export function requireTenantFeature(feature: TenantFeatureKey): void {
  if (!hasTenantFeature(feature)) {
    throw forbidden(`The ${feature} module is not enabled for this institute`, "FEATURE_DISABLED");
  }
}

// ─── Per-Tenant Payment Config (AES-256-GCM) ────────────────────────────────

interface StoredPaymentConfig {
  stripe?: {
    enabled?: boolean;
    publishableKey?: string | null;
    secretKeyEnc?: string | null;
    webhookSecretEnc?: string | null;
  };
  razorpay?: {
    enabled?: boolean;
    keyId?: string | null;
    keySecretEnc?: string | null;
    webhookSecretEnc?: string | null;
  };
}

export interface DecryptedGatewayConfig {
  stripe: {
    enabled: boolean;
    publishableKey: string | null;
    secretKey: string | null;
    webhookSecret: string | null;
  };
  razorpay: {
    enabled: boolean;
    keyId: string | null;
    keySecret: string | null;
    webhookSecret: string | null;
  };
}

function paymentKey(): Buffer {
  return Buffer.from(crypto.hkdfSync("sha256", Buffer.from(config.TOTP_ENCRYPTION_KEY, "base64"), Buffer.alloc(0), "open-lms:tenant-payments", 32));
}

function encryptSecret(plain: string, tenantId: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", paymentKey(), iv);
  cipher.setAAD(Buffer.from(tenantId, "utf8"));
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return `v1:${Buffer.concat([iv, cipher.getAuthTag(), ct]).toString("base64url")}`;
}

function decryptSecret(stored: string | null | undefined, tenantId: string): string | null {
  if (!stored || !stored.startsWith("v1:")) return null;
  try {
    const raw = Buffer.from(stored.slice(3), "base64url");
    const decipher = crypto.createDecipheriv("aes-256-gcm", paymentKey(), raw.subarray(0, 12));
    decipher.setAAD(Buffer.from(tenantId, "utf8"));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

async function rawPaymentConfig(tenantId: string, exec: Executor = db): Promise<StoredPaymentConfig> {
  const row = await exec.selectFrom("tenants").select("payment_config").where("id", "=", tenantId).executeTakeFirst();
  return ((row?.payment_config ?? {}) as StoredPaymentConfig) ?? {};
}

export async function getDecryptedGatewayConfig(tenantId: string = getTenantId(), exec: Executor = db): Promise<DecryptedGatewayConfig> {
  const stored = await rawPaymentConfig(tenantId, exec);
  const isRoot = tenantId === ROOT_TENANT_ID;

  const sSecret = decryptSecret(stored.stripe?.secretKeyEnc, tenantId) ?? (isRoot ? config.STRIPE_SECRET_KEY ?? null : null);
  const sWebhook = decryptSecret(stored.stripe?.webhookSecretEnc, tenantId) ?? (isRoot ? config.STRIPE_WEBHOOK_SECRET ?? null : null);
  const sPub = stored.stripe?.publishableKey ?? (isRoot ? config.STRIPE_PUBLISHABLE_KEY ?? null : null);
  const sEnabled = stored.stripe?.enabled ?? (isRoot ? stripeEnabled() : !!sSecret);

  const rKeyId = stored.razorpay?.keyId ?? (isRoot ? config.RAZORPAY_KEY_ID ?? null : null);
  const rSecret = decryptSecret(stored.razorpay?.keySecretEnc, tenantId) ?? (isRoot ? config.RAZORPAY_KEY_SECRET ?? null : null);
  const rWebhook = decryptSecret(stored.razorpay?.webhookSecretEnc, tenantId) ?? (isRoot ? config.RAZORPAY_WEBHOOK_SECRET ?? null : null);
  const rEnabled = stored.razorpay?.enabled ?? (isRoot ? razorpayEnabled() : !!(rKeyId && rSecret));

  return {
    stripe: {
      enabled: !!sEnabled && isRealKey(sSecret ?? undefined),
      publishableKey: sPub ?? null,
      secretKey: sSecret,
      webhookSecret: sWebhook,
    },
    razorpay: {
      enabled: !!rEnabled && !!rKeyId?.trim() && isRealKey(rSecret ?? undefined),
      keyId: rKeyId ?? null,
      keySecret: rSecret,
      webhookSecret: rWebhook,
    },
  };
}

export async function getAdminPaymentConfig(actor: Actor): Promise<AdminTenantPaymentConfig> {
  requireArea(actor, "settings");
  const tid = getTenantId();
  const t = await resolveTenantById(tid);
  const cfg = await getDecryptedGatewayConfig(tid);
  const slug = t?.slug ?? ROOT_TENANT_SLUG;
  const base = config.APP_WEB_URL.replace(/\/$/, "");
  return {
    stripe: {
      enabled: cfg.stripe.enabled,
      publishableKey: cfg.stripe.publishableKey,
      hasSecretKey: isRealKey(cfg.stripe.secretKey ?? undefined),
      hasWebhookSecret: isRealKey(cfg.stripe.webhookSecret ?? undefined),
    },
    razorpay: {
      enabled: cfg.razorpay.enabled,
      keyId: cfg.razorpay.keyId,
      hasKeySecret: isRealKey(cfg.razorpay.keySecret ?? undefined),
      hasWebhookSecret: isRealKey(cfg.razorpay.webhookSecret ?? undefined),
    },
    webhookUrls: {
      stripe: `${base}/api/webhooks/stripe/${slug}`,
      razorpay: `${base}/api/webhooks/razorpay/${slug}`,
    },
  };
}

export interface PaymentConfigPatch {
  stripe?: {
    enabled?: boolean;
    publishableKey?: string | null;
    secretKey?: string | null;
    webhookSecret?: string | null;
  };
  razorpay?: {
    enabled?: boolean;
    keyId?: string | null;
    keySecret?: string | null;
    webhookSecret?: string | null;
  };
}

export async function updateAdminPaymentConfig(actor: Actor, patch: PaymentConfigPatch, meta: RequestMeta): Promise<AdminTenantPaymentConfig> {
  requireArea(actor, "settings");
  const tid = getTenantId();
  await withTransaction(async (trx) => {
    const prev = await rawPaymentConfig(tid, trx);
    const next: StoredPaymentConfig = {
      stripe: { ...(prev.stripe ?? {}) },
      razorpay: { ...(prev.razorpay ?? {}) },
    };
    if (patch.stripe) {
      if (patch.stripe.enabled !== undefined) next.stripe!.enabled = patch.stripe.enabled;
      if (patch.stripe.publishableKey !== undefined) next.stripe!.publishableKey = patch.stripe.publishableKey;
      if (patch.stripe.secretKey !== undefined) next.stripe!.secretKeyEnc = patch.stripe.secretKey ? encryptSecret(patch.stripe.secretKey, tid) : null;
      if (patch.stripe.webhookSecret !== undefined) next.stripe!.webhookSecretEnc = patch.stripe.webhookSecret ? encryptSecret(patch.stripe.webhookSecret, tid) : null;
    }
    if (patch.razorpay) {
      if (patch.razorpay.enabled !== undefined) next.razorpay!.enabled = patch.razorpay.enabled;
      if (patch.razorpay.keyId !== undefined) next.razorpay!.keyId = patch.razorpay.keyId;
      if (patch.razorpay.keySecret !== undefined) next.razorpay!.keySecretEnc = patch.razorpay.keySecret ? encryptSecret(patch.razorpay.keySecret, tid) : null;
      if (patch.razorpay.webhookSecret !== undefined) next.razorpay!.webhookSecretEnc = patch.razorpay.webhookSecret ? encryptSecret(patch.razorpay.webhookSecret, tid) : null;
    }
    await trx
      .updateTable("tenants")
      .set({ payment_config: JSON.stringify(next), updated_at: new Date() })
      .where("id", "=", tid)
      .execute();
    await audit({ actorId: actor.id, action: "tenant.payments.update", entityType: "tenant", entityId: tid, ip: meta.ip, data: { stripe: !!patch.stripe, razorpay: !!patch.razorpay } }, trx);
  });
  return getAdminPaymentConfig(actor);
}

// ─── Super-Admin Operations ─────────────────────────────────────────────────

const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export async function listAllTenants(actor: Actor): Promise<SuperAdminTenant[]> {
  requireSuperAdmin(actor);
  return runWithBypassRls(async () => {
    const rows = await db.selectFrom("tenants").selectAll().orderBy("created_at", "desc").execute();
    const userCounts = await db
      .selectFrom("users")
      .select(["tenant_id", sql<number>`count(*)::int`.as("n")])
      .groupBy("tenant_id")
      .execute();
    const ownedCourses = await db
      .selectFrom("courses")
      .select(["tenant_id", sql<number>`count(*)::int`.as("n")])
      .groupBy("tenant_id")
      .execute();
    const provisionedCourses = await db
      .selectFrom("tenant_courses")
      .select(["tenant_id", sql<number>`count(*)::int`.as("n")])
      .where("enabled", "=", true)
      .groupBy("tenant_id")
      .execute();
    const uMap = new Map(userCounts.map((r) => [r.tenant_id, r.n]));
    const cMap = new Map<string, number>();
    for (const r of ownedCourses) cMap.set(r.tenant_id, (cMap.get(r.tenant_id) ?? 0) + r.n);
    for (const r of provisionedCourses) cMap.set(r.tenant_id, (cMap.get(r.tenant_id) ?? 0) + r.n);

    return rows.map((r) => ({
      id: r.id,
      slug: String(r.slug),
      name: r.name,
      customDomain: r.custom_domain ? String(r.custom_domain) : null,
      status: r.status === "SUSPENDED" ? "SUSPENDED" : "ACTIVE",
      allowCustomCourses: r.allow_custom_courses,
      features: normalizeFeatures(r.features),
      userCount: uMap.get(r.id) ?? 0,
      courseCount: cMap.get(r.id) ?? 0,
      createdAt: r.created_at.toISOString(),
    }));
  });
}

export async function createTenant(
  actor: Actor,
  input: {
    slug: string;
    name: string;
    customDomain?: string | null;
    adminEmail: string;
    adminName: string;
    adminPassword: string;
    allowCustomCourses?: boolean;
    features?: Partial<TenantFeatures>;
    courseIds?: string[];
  },
  meta: RequestMeta,
): Promise<SuperAdminTenant> {
  requireSuperAdmin(actor);
  const slug = input.slug.trim().toLowerCase();
  if (!SLUG_RE.test(slug) || slug.length < 2 || slug.length > 40) throw badRequest("Slug must be 2-40 lowercase letters, digits, or hyphens", "INVALID_SLUG");
  const pwErr = passwordProblem(input.adminPassword);
  if (pwErr) throw badRequest(pwErr, "WEAK_PASSWORD");
  const customDomain = input.customDomain?.trim().toLowerCase() || null;
  const features = { ...DEFAULT_TENANT_FEATURES, ...(input.features ?? {}) };
  const hash = await hashPassword(input.adminPassword);
  const tenantId = newId();
  const adminId = newId();

  await runWithBypassRls(async () => {
    await withTransaction(async (trx) => {
      const existing = await trx.selectFrom("tenants").select("id").where("slug", "=", slug).executeTakeFirst();
      if (existing) throw conflict("An institute with this slug already exists", "SLUG_TAKEN");
      if (customDomain) {
        const domainTaken = await trx.selectFrom("tenants").select("id").where("custom_domain", "=", customDomain).executeTakeFirst();
        if (domainTaken) throw conflict("This custom domain is already in use", "DOMAIN_TAKEN");
      }
      await trx
        .insertInto("tenants")
        .values({
          id: tenantId,
          slug,
          name: input.name.trim(),
          custom_domain: customDomain,
          status: "ACTIVE",
          allow_custom_courses: input.allowCustomCourses ?? true,
          features: JSON.stringify(features),
        })
        .execute();

      await trx
        .insertInto("users")
        .values({
          id: adminId,
          tenant_id: tenantId,
          email: input.adminEmail.trim().toLowerCase(),
          username: "admin",
          display_name: input.adminName.trim(),
          password_hash: hash,
          role: "ADMIN",
          status: "ACTIVE",
          email_verified_at: new Date(),
          is_super_admin: false,
        })
        .execute();

      await trx
        .insertInto("settings")
        .values({
          tenant_id: tenantId,
          key: "academy",
          value: JSON.stringify({
            academyName: input.name.trim(),
            seller: { legalName: input.name.trim(), address: "", taxId: null, email: input.adminEmail.trim().toLowerCase() },
          }),
          updated_by: actor.id,
        })
        .execute();

      if (input.courseIds?.length) {
        await provisionCoursesTx(tenantId, input.courseIds, trx);
      }
      await audit({ actorId: actor.id, action: "superadmin.tenant.create", entityType: "tenant", entityId: tenantId, ip: meta.ip, data: { slug, name: input.name } }, trx);
    });
  });

  clearTenantCache();
  const all = await listAllTenants(actor);
  const created = all.find((t) => t.id === tenantId);
  if (!created) throw notFound("Tenant not found");
  return created;
}

export async function updateTenant(
  actor: Actor,
  tenantId: string,
  patch: {
    name?: string;
    customDomain?: string | null;
    status?: "ACTIVE" | "SUSPENDED";
    allowCustomCourses?: boolean;
    features?: Partial<TenantFeatures>;
  },
  meta: RequestMeta,
): Promise<SuperAdminTenant> {
  requireSuperAdmin(actor);
  await runWithBypassRls(async () => {
    await withTransaction(async (trx) => {
      const existing = await trx.selectFrom("tenants").selectAll().where("id", "=", tenantId).executeTakeFirst();
      if (!existing) throw notFound("Institute not found", "TENANT_NOT_FOUND");
      if (tenantId === ROOT_TENANT_ID && patch.status === "SUSPENDED") {
        throw badRequest("The root platform tenant cannot be suspended", "ROOT_PROTECTED");
      }
      const nextFeatures = patch.features ? { ...normalizeFeatures(existing.features), ...patch.features } : undefined;
      const customDomain = patch.customDomain === undefined ? undefined : patch.customDomain?.trim().toLowerCase() || null;
      if (customDomain) {
        const clash = await trx.selectFrom("tenants").select("id").where("custom_domain", "=", customDomain).where("id", "<>", tenantId).executeTakeFirst();
        if (clash) throw conflict("This custom domain is already in use", "DOMAIN_TAKEN");
      }
      await trx
        .updateTable("tenants")
        .set({
          ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
          ...(customDomain !== undefined ? { custom_domain: customDomain } : {}),
          ...(patch.status !== undefined ? { status: patch.status } : {}),
          ...(patch.allowCustomCourses !== undefined ? { allow_custom_courses: patch.allowCustomCourses } : {}),
          ...(nextFeatures !== undefined ? { features: JSON.stringify(nextFeatures) } : {}),
          updated_at: new Date(),
        })
        .where("id", "=", tenantId)
        .execute();
      await audit({ actorId: actor.id, action: "superadmin.tenant.update", entityType: "tenant", entityId: tenantId, ip: meta.ip, data: patch as Record<string, unknown> }, trx);
    });
  });
  clearTenantCache();
  const all = await listAllTenants(actor);
  return all.find((t) => t.id === tenantId)!;
}

async function provisionCoursesTx(tenantId: string, courseIds: string[], trx: Executor): Promise<void> {
  await trx.deleteFrom("tenant_courses").where("tenant_id", "=", tenantId).execute();
  const uniqueIds = [...new Set(courseIds)];
  if (!uniqueIds.length) return;
  await trx
    .insertInto("tenant_courses")
    .values(uniqueIds.map((courseId) => ({ tenant_id: tenantId, course_id: courseId, enabled: true })))
    .onConflict((oc) => oc.columns(["tenant_id", "course_id"]).doUpdateSet({ enabled: true }))
    .execute();

  // Copy initial active prices from the root course if the institute does not yet have local prices for that course.
  const rootPrices = await trx
    .selectFrom("prices")
    .select(["sellable_type", "sellable_id", "currency", "amount_minor", "compare_at_minor", "interval"])
    .where("tenant_id", "=", ROOT_TENANT_ID)
    .where("sellable_type", "=", "COURSE")
    .where("sellable_id", "in", uniqueIds)
    .where("active", "=", true)
    .execute();

  for (const p of rootPrices) {
    const exists = await trx
      .selectFrom("prices")
      .select("id")
      .where("tenant_id", "=", tenantId)
      .where("sellable_type", "=", "COURSE")
      .where("sellable_id", "=", p.sellable_id)
      .where("currency", "=", p.currency)
      .where("active", "=", true)
      .executeTakeFirst();
    if (!exists) {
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

export async function listTenantCourses(actor: Actor, tenantId: string): Promise<SuperAdminTenantCourse[]> {
  requireSuperAdmin(actor);
  return runWithBypassRls(async () => {
    const exists = await db.selectFrom("tenants").select("id").where("id", "=", tenantId).executeTakeFirst();
    if (!exists) throw notFound("Institute not found", "TENANT_NOT_FOUND");
    const masterCourses = await db
      .selectFrom("courses")
      .select(["id", "title", "slug", "status"])
      .where("tenant_id", "=", ROOT_TENANT_ID)
      .orderBy("created_at", "desc")
      .execute();
    const assigned = await db
      .selectFrom("tenant_courses")
      .select(["course_id", "enabled"])
      .where("tenant_id", "=", tenantId)
      .execute();
    const map = new Map(assigned.map((a) => [a.course_id, a.enabled]));
    return masterCourses.map((c) => ({
      courseId: c.id,
      title: c.title,
      slug: String(c.slug),
      status: c.status,
      enabled: tenantId === ROOT_TENANT_ID ? true : map.get(c.id) === true,
    }));
  });
}

export async function setTenantCourses(actor: Actor, tenantId: string, courseIds: string[], meta: RequestMeta): Promise<SuperAdminTenantCourse[]> {
  requireSuperAdmin(actor);
  if (tenantId === ROOT_TENANT_ID) throw badRequest("Root tenant owns all master courses directly", "ROOT_PROTECTED");
  await runWithBypassRls(async () => {
    await withTransaction(async (trx) => {
      const exists = await trx.selectFrom("tenants").select("id").where("id", "=", tenantId).executeTakeFirst();
      if (!exists) throw notFound("Institute not found", "TENANT_NOT_FOUND");
      await provisionCoursesTx(tenantId, courseIds, trx);
      await audit({ actorId: actor.id, action: "superadmin.tenant.courses", entityType: "tenant", entityId: tenantId, ip: meta.ip, data: { count: courseIds.length } }, trx);
    });
  });
  return listTenantCourses(actor, tenantId);
}

/** Run a callback sequentially across all active tenants (used by scheduled worker jobs). */
export async function runForAllActiveTenants(fn: (tenant: TenantInfo) => Promise<void>): Promise<void> {
  const tenants = await runWithBypassRls(() =>
    db.selectFrom("tenants").select(["id", "slug", "name", "custom_domain", "status", "allow_custom_courses", "features"]).where("status", "=", "ACTIVE").execute(),
  );
  for (const row of tenants) {
    const info = toTenantInfo(row);
    await runWithTenant(info, () => fn(info));
  }
}
