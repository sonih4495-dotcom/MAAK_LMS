/** Platform Super-Admin endpoints: manage B2B institutes, feature modules, and provisioned courses. */
import { TENANT_FEATURE_KEYS, type TenantFeatureKey } from "@open-lms/types";
import type { Request, Response } from "express";
import { z } from "zod";
import { id, idParam, parse, text } from "../core/validate";
import { actorOf, meta } from "../middleware/http";
import * as tenants from "../services/tenant.service";

const featuresSchema = z.object(Object.fromEntries(TENANT_FEATURE_KEYS.map((k) => [k, z.boolean()])) as Record<TenantFeatureKey, z.ZodBoolean>).partial().strict();

const createTenantBody = z
  .object({
    slug: z.string().trim().min(2).max(40).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "must be a lowercase slug"),
    name: text(120, 1),
    customDomain: z.string().trim().max(255).nullable().optional(),
    adminEmail: z.string().trim().email().max(200),
    adminName: text(80, 1),
    adminPassword: z.string().min(8).max(200),
    allowCustomCourses: z.boolean().optional(),
    features: featuresSchema.optional(),
    courseIds: z.array(id()).max(500).optional(),
  })
  .strict();

const patchTenantBody = z
  .object({
    name: text(120, 1).optional(),
    customDomain: z.string().trim().max(255).nullable().optional(),
    status: z.enum(["ACTIVE", "SUSPENDED"]).optional(),
    allowCustomCourses: z.boolean().optional(),
    features: featuresSchema.optional(),
  })
  .strict();

const setCoursesBody = z
  .object({
    courseIds: z.array(id()).max(1000),
  })
  .strict();

export async function listTenants(req: Request, res: Response) {
  res.json(await tenants.listAllTenants(actorOf(req)));
}

export async function createTenant(req: Request, res: Response) {
  res.status(201).json(await tenants.createTenant(actorOf(req), parse(createTenantBody, req.body), meta(req)));
}

export async function updateTenant(req: Request, res: Response) {
  res.json(await tenants.updateTenant(actorOf(req), parse(idParam, req.params).id, parse(patchTenantBody, req.body), meta(req)));
}

export async function listTenantCourses(req: Request, res: Response) {
  res.json(await tenants.listTenantCourses(actorOf(req), parse(idParam, req.params).id));
}

export async function setTenantCourses(req: Request, res: Response) {
  const { courseIds } = parse(setCoursesBody, req.body);
  res.json(await tenants.setTenantCourses(actorOf(req), parse(idParam, req.params).id, courseIds, meta(req)));
}
