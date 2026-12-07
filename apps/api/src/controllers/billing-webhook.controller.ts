/** Gateway webhooks. The body is the raw Buffer (app.ts mounts these routes before the JSON parser). */
import type { Request, Response } from "express";
import { runWithTenant } from "../core/tenant-context";
import { handleWebhook } from "../services/payments/webhook.service";
import { resolveTenantBySlug } from "../services/tenant.service";

async function respond(gateway: "STRIPE" | "RAZORPAY", req: Request, res: Response) {
  const slug = typeof req.params.tenantSlug === "string" ? req.params.tenantSlug : undefined;
  if (slug) {
    const tenant = await resolveTenantBySlug(slug);
    if (!tenant) {
      res.status(404).json({ received: false, error: "Unknown institute" });
      return;
    }
    const r = await runWithTenant(tenant, () => handleWebhook(gateway, req.body, req.headers));
    res.status(r.status).json(r.body);
    return;
  }
  const r = await handleWebhook(gateway, req.body, req.headers);
  res.status(r.status).json(r.body);
}

export const stripe = (req: Request, res: Response) => respond("STRIPE", req, res);
export const razorpay = (req: Request, res: Response) => respond("RAZORPAY", req, res);
