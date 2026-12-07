"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { Badge, Button, Checkbox, Dialog, DialogContent, DialogTitle, Field, Input, Skeleton, Switch, toast } from "@open-lms/ui";
import { DEFAULT_TENANT_FEATURES, TENANT_FEATURE_KEYS, type SuperAdminTenant, type TenantFeatureKey, type TenantFeatures } from "@open-lms/types";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { qk } from "@/lib/query-keys";
import { ErrorState } from "@/components/common/states";
import { AdminPage, ForbiddenArea, useAdminSession } from "../shell";

const tenantsKey = qk.admin.list("super-admin-tenants", {});

const FEATURE_LABELS: Record<TenantFeatureKey, string> = {
  payments: "Payments & checkout",
  subscriptions: "All-access subscriptions",
  bundles: "Course bundles",
  coupons: "Discount coupons",
  quizzes: "Quizzes",
  assignments: "Assignments & grading",
  certificates: "Certificates",
  community: "Q&A, reviews & moderation",
  ai: "AI authoring & grading assist",
  mobile: "Mobile app & offline downloads",
};

export function SuperAdminConsole() {
  const session = useAdminSession();
  if (!session.isSuperAdmin) {
    return <ForbiddenArea title="Super-admin access required" description="Only the platform owner on the root institute can manage B2B institutes." homeHref="/admin" homeLabel="Back to admin" />;
  }
  return <SuperAdminInner />;
}

function SuperAdminInner() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: tenantsKey, queryFn: () => api().superAdmin.tenants() });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const selected = q.data?.find((t) => t.id === selectedId) ?? q.data?.[0] ?? null;

  return (
    <AdminPage
      title="Institutes (B2B)"
      description="Onboard white-label institutes, enable or disable platform modules per institute, and provision master courses."
      actions={
        <Button size="sm" onClick={() => setCreating(true)} data-testid="super-admin-create-tenant">
          <Plus className="size-4" /> New institute
        </Button>
      }
      testId="super-admin"
    >
      {q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : !q.data ? (
        <div className="space-y-3"><Skeleton className="h-16" /><Skeleton className="h-16" /></div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[340px_1fr]">
          <ul className="divide-y divide-border rounded-lg border border-border bg-card">
            {q.data.map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  onClick={() => setSelectedId(t.id)}
                  className={`flex w-full items-center justify-between gap-3 p-3.5 text-left ${selected?.id === t.id ? "bg-primary/5" : "hover:bg-muted/50"}`}
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium">{t.name}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {t.slug} {t.customDomain ? `(${t.customDomain})` : ""} · {t.userCount} users · {t.courseCount} courses
                    </p>
                  </div>
                  <Badge tone={t.status === "ACTIVE" ? "success" : "danger"}>{t.status}</Badge>
                </button>
              </li>
            ))}
          </ul>

          {selected ? <TenantEditor tenant={selected} /> : null}
        </div>
      )}

      <CreateTenantDialog
        open={creating}
        onOpenChange={setCreating}
        onCreated={(t) => {
          void qc.invalidateQueries({ queryKey: tenantsKey });
          setSelectedId(t.id);
        }}
      />
    </AdminPage>
  );
}

function TenantEditor({ tenant }: { tenant: SuperAdminTenant }) {
  const qc = useQueryClient();
  const isRoot = tenant.id === "00000000000000000000000000";
  const [name, setName] = useState(tenant.name);
  const [customDomain, setCustomDomain] = useState(tenant.customDomain ?? "");
  const [status, setStatus] = useState<"ACTIVE" | "SUSPENDED">(tenant.status);
  const [allowCustom, setAllowCustom] = useState(tenant.allowCustomCourses);
  const [features, setFeatures] = useState<TenantFeatures>(tenant.features);
  const [enabledCourses, setEnabledCourses] = useState<Set<string>>(new Set());

  const coursesQ = useQuery({
    queryKey: qk.admin.detail("super-admin-courses", tenant.id),
    queryFn: () => api().superAdmin.tenantCourses(tenant.id),
  });

  useEffect(() => {
    setName(tenant.name);
    setCustomDomain(tenant.customDomain ?? "");
    setStatus(tenant.status);
    setAllowCustom(tenant.allowCustomCourses);
    setFeatures(tenant.features);
  }, [tenant]);

  useEffect(() => {
    if (coursesQ.data) {
      setEnabledCourses(new Set(coursesQ.data.filter((c) => c.enabled).map((c) => c.courseId)));
    }
  }, [coursesQ.data]);

  const saveTenant = useMutation({
    mutationFn: async () => {
      await api().superAdmin.updateTenant(tenant.id, {
        name: name.trim(),
        customDomain: customDomain.trim() || null,
        status,
        allowCustomCourses: allowCustom,
        features,
      });
      if (!isRoot) {
        await api().superAdmin.setTenantCourses(tenant.id, [...enabledCourses]);
      }
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: tenantsKey });
      void qc.invalidateQueries({ queryKey: qk.admin.detail("super-admin-courses", tenant.id) });
      toast.success({ title: `Updated ${name}` });
    },
  });

  return (
    <div className="space-y-6 rounded-lg border border-border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
        <div>
          <h3 className="font-display text-lg font-semibold">{tenant.name}</h3>
          <p className="text-xs text-muted-foreground">
            Subdomain: <code>{tenant.slug}.localhost:3530</code> (or <code>{tenant.slug}.yourdomain.com</code>)
          </p>
        </div>
        <Button size="sm" loading={saveTenant.isPending} onClick={() => saveTenant.mutate()} data-testid="super-admin-save-tenant">
          Save institute
        </Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Institute name" htmlFor="sa-name">
          <Input id="sa-name" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Custom domain" htmlFor="sa-domain" optional hint="Optional CNAME domain, e.g. lms.client.com">
          <Input id="sa-domain" value={customDomain} onChange={(e) => setCustomDomain(e.target.value)} placeholder="lms.client.com" />
        </Field>
      </div>

      <div className="space-y-3 border-t border-border pt-4">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm font-medium">Institute active</p>
            <p className="text-xs text-muted-foreground">Suspended institutes cannot be accessed by learners or staff.</p>
          </div>
          <Switch checked={status === "ACTIVE"} disabled={isRoot} onCheckedChange={(v) => setStatus(v ? "ACTIVE" : "SUSPENDED")} />
        </div>
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm font-medium">Allow institute to create its own courses</p>
            <p className="text-xs text-muted-foreground">When off, this institute can only offer courses provisioned below.</p>
          </div>
          <Switch checked={allowCustom} onCheckedChange={setAllowCustom} />
        </div>
      </div>

      <div className="space-y-3 border-t border-border pt-4">
        <h4 className="text-sm font-semibold">Enabled modules</h4>
        <div className="grid gap-2 sm:grid-cols-2">
          {TENANT_FEATURE_KEYS.map((key) => (
            <label key={key} className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2 text-sm">
              <span>{FEATURE_LABELS[key]}</span>
              <Switch
                checked={features[key] !== false}
                onCheckedChange={(v) => setFeatures((f) => ({ ...f, [key]: v }))}
              />
            </label>
          ))}
        </div>
      </div>

      {!isRoot ? (
        <div className="space-y-3 border-t border-border pt-4">
          <h4 className="text-sm font-semibold">Provisioned platform courses</h4>
          <p className="text-xs text-muted-foreground">Unchecked courses are completely hidden and inaccessible to this institute&apos;s admin and students.</p>
          {coursesQ.isPending ? (
            <Skeleton className="h-32" />
          ) : (
            <div className="max-h-64 space-y-2 overflow-y-auto rounded-md border border-border p-3">
              {coursesQ.data?.map((c) => (
                <label key={c.courseId} className="flex items-center justify-between gap-3 py-1 text-sm">
                  <span className="flex items-center gap-2">
                    <Checkbox
                      checked={enabledCourses.has(c.courseId)}
                      onCheckedChange={(v) =>
                        setEnabledCourses((prev) => {
                          const next = new Set(prev);
                          if (v === true) next.add(c.courseId);
                          else next.delete(c.courseId);
                          return next;
                        })
                      }
                    />
                    <span>{c.title}</span>
                  </span>
                  <Badge tone="outline">{c.status}</Badge>
                </label>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

function CreateTenantDialog({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (v: boolean) => void; onCreated: (t: SuperAdminTenant) => void }) {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [customDomain, setCustomDomain] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [adminName, setAdminName] = useState("");
  const [adminPassword, setAdminPassword] = useState("");
  const [allowCustom, setAllowCustom] = useState(true);

  const create = useMutation({
    mutationFn: () =>
      api().superAdmin.createTenant({
        name: name.trim(),
        slug: slug.trim().toLowerCase(),
        customDomain: customDomain.trim() || null,
        adminEmail: adminEmail.trim(),
        adminName: adminName.trim(),
        adminPassword,
        allowCustomCourses: allowCustom,
        features: { ...DEFAULT_TENANT_FEATURES },
      }),
    onSuccess: (t) => {
      toast.success({ title: `Onboarded ${t.name}` });
      setName("");
      setSlug("");
      setCustomDomain("");
      setAdminEmail("");
      setAdminName("");
      setAdminPassword("");
      onOpenChange(false);
      onCreated(t);
    },
    onError: (e) => toast.error({ title: errorMessage(e) }),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogTitle>Onboard new institute</DialogTitle>
        <form
          className="mt-4 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          <Field label="Institute name" htmlFor="nt-name">
            <Input
              id="nt-name"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (!slug) setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""));
              }}
              placeholder="Acme Tech Academy"
              required
            />
          </Field>
          <Field label="Subdomain slug" htmlFor="nt-slug" hint={`Accessible at ${slug || "slug"}.localhost:3530`}>
            <Input id="nt-slug" value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="acme" required />
          </Field>
          <Field label="Custom domain" htmlFor="nt-domain" optional>
            <Input id="nt-domain" value={customDomain} onChange={(e) => setCustomDomain(e.target.value)} placeholder="lms.acmetech.com" />
          </Field>
          <Field label="Initial admin name" htmlFor="nt-aname">
            <Input id="nt-aname" value={adminName} onChange={(e) => setAdminName(e.target.value)} placeholder="Admin Name" required />
          </Field>
          <Field label="Initial admin email" htmlFor="nt-aemail">
            <Input id="nt-aemail" type="email" value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} placeholder="admin@acmetech.com" required />
          </Field>
          <Field label="Initial admin password" htmlFor="nt-apw" hint="At least 8 characters with letters and numbers.">
            <Input id="nt-apw" type="password" value={adminPassword} onChange={(e) => setAdminPassword(e.target.value)} required />
          </Field>
          <div className="flex items-center justify-between py-1">
            <span className="text-sm">Allow custom course creation</span>
            <Switch checked={allowCustom} onCheckedChange={setAllowCustom} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" loading={create.isPending}>Create institute</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
