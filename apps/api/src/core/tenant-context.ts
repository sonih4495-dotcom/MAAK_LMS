/**
 * Request- and job-scoped tenant context via AsyncLocalStorage.
 *
 * Every HTTP request and BullMQ job sets the active tenantId so database connections
 * (db/kysely.ts), caches, and background jobs operate strictly within that tenant's
 * boundary. Super-admin operations explicitly enter `runWithBypassRls`.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { DEFAULT_TENANT_FEATURES, type TenantFeatures } from "@open-lms/types";

export const ROOT_TENANT_ID = "00000000000000000000000000";
export const ROOT_TENANT_SLUG = "default";

export interface TenantInfo {
  id: string;
  slug: string;
  name: string;
  customDomain: string | null;
  status: "ACTIVE" | "SUSPENDED";
  allowCustomCourses: boolean;
  features: TenantFeatures;
}

export const ROOT_TENANT_FALLBACK: TenantInfo = {
  id: ROOT_TENANT_ID,
  slug: ROOT_TENANT_SLUG,
  name: "HKS Institute",
  customDomain: null,
  status: "ACTIVE",
  allowCustomCourses: true,
  features: { ...DEFAULT_TENANT_FEATURES },
};

interface TenantStore {
  tenantId: string;
  tenantSlug: string;
  tenant?: TenantInfo;
  bypassRls: boolean;
}

const storage = new AsyncLocalStorage<TenantStore>();

export function getTenantId(): string {
  return storage.getStore()?.tenantId ?? ROOT_TENANT_ID;
}

export function getTenantSlug(): string {
  return storage.getStore()?.tenantSlug ?? ROOT_TENANT_SLUG;
}

export function getTenantInfo(): TenantInfo | undefined {
  return storage.getStore()?.tenant;
}

export function isRootTenant(): boolean {
  return getTenantId() === ROOT_TENANT_ID;
}

export function isBypassRls(): boolean {
  return storage.getStore()?.bypassRls ?? false;
}

export function runWithTenant<T>(tenant: TenantInfo | { id: string; slug: string }, fn: () => T): T {
  const full = "features" in tenant ? tenant : undefined;
  return storage.run({ tenantId: tenant.id, tenantSlug: tenant.slug, tenant: full, bypassRls: false }, fn);
}

export function runWithBypassRls<T>(fn: () => T): T {
  const cur = storage.getStore();
  return storage.run({
    tenantId: cur?.tenantId ?? ROOT_TENANT_ID,
    tenantSlug: cur?.tenantSlug ?? ROOT_TENANT_SLUG,
    tenant: cur?.tenant,
    bypassRls: true,
  }, fn);
}
