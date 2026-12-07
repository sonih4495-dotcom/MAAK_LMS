/** Gateway name to implementation, with per-tenant credentials and a test override. */
import { getTenantId } from "../../core/tenant-context";
import { getDecryptedGatewayConfig } from "../tenant.service";
import type { PaidGateway, PaymentGateway } from "./gateway";
import { RazorpayGateway, razorpayGateway } from "./razorpay";
import { StripeGateway, stripeGateway } from "./stripe";

const overrides = new Map<PaidGateway, PaymentGateway>();

export function gatewayOf(name: PaidGateway): PaymentGateway {
  return overrides.get(name) ?? (name === "STRIPE" ? stripeGateway : razorpayGateway);
}

/** Resolve the gateway client configured for the active (or given) tenant. */
export async function gatewayForTenant(name: PaidGateway, tenantId: string = getTenantId()): Promise<PaymentGateway> {
  const override = overrides.get(name);
  if (override) return override;
  const cfg = await getDecryptedGatewayConfig(tenantId);
  if (name === "STRIPE") {
    return new StripeGateway({ secretKey: cfg.stripe.secretKey, webhookSecret: cfg.stripe.webhookSecret });
  }
  return new RazorpayGateway({ keyId: cfg.razorpay.keyId, keySecret: cfg.razorpay.keySecret, webhookSecret: cfg.razorpay.webhookSecret });
}

/** Tests: swap one gateway for a fake (null restores the real client). */
export function setGatewayForTests(name: PaidGateway, gateway: PaymentGateway | null): void {
  if (gateway) overrides.set(name, gateway);
  else overrides.delete(name);
}
