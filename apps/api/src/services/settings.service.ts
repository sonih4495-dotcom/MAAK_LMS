/**
 * Academy settings: one JSON document in the `settings` table, merged over the defaults
 * below, cached for a few seconds per process. Admins edit it through
 * /api/admin/settings; every save is audited with the before and after values.
 */
import type { LmsSettings } from "@open-lms/types";
import { config } from "../core/config";
import { getTenantId, getTenantInfo } from "../core/tenant-context";
import { db, type Executor } from "../db/kysely";

export const DEFAULT_SETTINGS: LmsSettings = {
  academyName: config.PRODUCT_NAME,
  tagline: "Learn by doing, at your own pace.",
  logoUploadId: null,
  brandColor: null,
  registration: "OPEN",
  supportEmail: null,
  currencies: { enabled: ["USD"], default: "USD" },
  gateways: { routing: { INR: "RAZORPAY" }, fallback: "STRIPE" },
  tax: { enabled: false, mode: "EXCLUSIVE", rules: [] },
  seller: { legalName: config.PRODUCT_NAME, address: "", taxId: null, email: null },
  learning: { videoCompletePercent: 90, reviewMinProgressPercent: 20, subscriptionGraceDays: 3, orderTtlMinutes: 60, catalogPricingMode: "PAID", offline: { enabled: true, days: 30, maxPerUser: 25 } },
  certificates: { signatoryName: "", signatoryTitle: "", footer: "" },
  analytics: { timezone: "UTC" },
  mobile: { iosWebPurchaseLink: false, minSupportedVersion: null },
};

const TTL_MS = 5_000;
const cache = new Map<string, { at: number; value: LmsSettings }>();

/** Every group is merged key by key (learning.offline one level deeper), so a stored document from an older release keeps working. */
export function mergeSettings(base: LmsSettings, stored: Partial<LmsSettings>): LmsSettings {
  return {
    ...base,
    ...stored,
    currencies: { ...base.currencies, ...(stored.currencies ?? {}) },
    gateways: { ...base.gateways, ...(stored.gateways ?? {}), routing: { ...(stored.gateways?.routing ?? base.gateways.routing) } },
    tax: { ...base.tax, ...(stored.tax ?? {}) },
    seller: { ...base.seller, ...(stored.seller ?? {}) },
    learning: { ...base.learning, ...(stored.learning ?? {}), offline: { ...base.learning.offline, ...(stored.learning?.offline ?? {}) } },
    certificates: { ...base.certificates, ...(stored.certificates ?? {}) },
    analytics: { ...base.analytics, ...(stored.analytics ?? {}) },
    mobile: { ...base.mobile, ...(stored.mobile ?? {}) },
  };
}

function defaultsForCurrentTenant(): LmsSettings {
  const tenant = getTenantInfo();
  if (!tenant) return DEFAULT_SETTINGS;
  return {
    ...DEFAULT_SETTINGS,
    academyName: tenant.name,
    seller: { ...DEFAULT_SETTINGS.seller, legalName: tenant.name },
  };
}

export async function getSettings(exec: Executor = db): Promise<LmsSettings> {
  const tid = getTenantId();
  const hit = cache.get(tid);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const row = await exec.selectFrom("settings").select("value").where("key", "=", "academy").where("tenant_id", "=", tid).executeTakeFirst();
  const value = mergeSettings(defaultsForCurrentTenant(), (row?.value as Partial<LmsSettings>) ?? {});
  cache.set(tid, { at: Date.now(), value });
  return value;
}

export async function saveSettings(patch: Partial<LmsSettings>, actorId: string | null, exec: Executor = db): Promise<{ before: LmsSettings; after: LmsSettings }> {
  const tid = getTenantId();
  const before = await getSettings(exec);
  const after = mergeSettings(before, patch);
  await exec
    .insertInto("settings")
    .values({ tenant_id: tid, key: "academy", value: JSON.stringify(after), updated_by: actorId })
    .onConflict((oc) => oc.columns(["tenant_id", "key"]).doUpdateSet({ value: JSON.stringify(after), updated_by: actorId, updated_at: new Date() }))
    .execute();
  cache.delete(tid);
  return { before, after };
}

export function clearSettingsCache(): void {
  cache.delete(getTenantId());
}

/** The name to show for this academy (emails, page titles, certificates). */
export async function academyName(exec: Executor = db): Promise<string> {
  return (await getSettings(exec)).academyName?.trim() || getTenantInfo()?.name || config.PRODUCT_NAME;
}
