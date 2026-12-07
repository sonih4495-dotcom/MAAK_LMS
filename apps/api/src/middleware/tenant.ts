/**
 * Tenant resolution middleware: derives the active institute from the incoming
 * Host / X-Forwarded-Host / X-Tenant-Host header (or X-Tenant-Slug in dev/test)
 * and runs the rest of the request inside `runWithTenant`.
 */
import type { NextFunction, Request, Response } from "express";
import type { TenantFeatureKey } from "@open-lms/types";
import { config } from "../core/config";
import { runWithTenant } from "../core/tenant-context";
import { requireTenantFeature, resolveTenantByHost, resolveTenantBySlug } from "../services/tenant.service";

export function requireFeature(feature: TenantFeatureKey) {
  return (_req: Request, _res: Response, next: NextFunction) => {
    requireTenantFeature(feature);
    next();
  };
}

export async function tenantMiddleware(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    // Health endpoints do not depend on tenant context.
    if (req.path === "/up" || req.path === "/api/ready") {
      next();
      return;
    }

    const slugHeader = req.get("x-tenant-slug")?.trim();
    const hostHeader = req.get("x-tenant-host") || req.get("x-forwarded-host") || req.get("host");

    let tenant = slugHeader && config.NODE_ENV !== "production" ? await resolveTenantBySlug(slugHeader) : null;
    if (!tenant) {
      tenant = await resolveTenantByHost(hostHeader);
    }

    if (tenant.status === "SUSPENDED" && !req.path.startsWith("/api/super-admin") && !req.path.startsWith("/api/auth")) {
      res.status(403).json({ error: "This institute is currently suspended", code: "TENANT_SUSPENDED", requestId: req.requestId });
      return;
    }

    runWithTenant(tenant, () => next());
  } catch (err) {
    next(err);
  }
}
