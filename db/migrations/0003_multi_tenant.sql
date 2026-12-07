-- Multi-tenant white-label B2B support, super-admin provisioning, and student group policies.
--
-- Conventions:
--   * Root platform tenant uses id '00000000000000000000000000' (slug 'default').
--   * current_tenant_id() reads the connection's `app.tenant_id` setting, defaulting to root.
--   * PostgreSQL RLS under non-superuser role `lms_app` enforces tenant isolation at DB level.

-- ─── Tenants & Helper ──────────────────────────────────────────────────────

CREATE TABLE tenants (
  id                   text PRIMARY KEY,
  slug                 citext NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name                 text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  custom_domain        citext UNIQUE,
  status               text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED')),
  allow_custom_courses boolean NOT NULL DEFAULT true,
  features             jsonb NOT NULL DEFAULT '{}',
  payment_config       jsonb NOT NULL DEFAULT '{}',
  created_at           timestamptz(3) NOT NULL DEFAULT now(),
  updated_at           timestamptz(3) NOT NULL DEFAULT now()
);

INSERT INTO tenants (id, slug, name, status, allow_custom_courses, features)
VALUES (
  '00000000000000000000000000',
  'default',
  'HKS Institute',
  'ACTIVE',
  true,
  '{"payments":true,"subscriptions":true,"bundles":true,"coupons":true,"quizzes":true,"assignments":true,"certificates":true,"community":true,"ai":true,"mobile":true}'::jsonb
)
ON CONFLICT (id) DO NOTHING;

CREATE OR REPLACE FUNCTION current_tenant_id() RETURNS text AS $$
  SELECT COALESCE(NULLIF(current_setting('app.tenant_id', true), ''), '00000000000000000000000000');
$$ LANGUAGE sql STABLE;

-- ─── Add tenant_id & Scope Constraints ─────────────────────────────────────

ALTER TABLE users ADD COLUMN tenant_id text NOT NULL DEFAULT current_tenant_id() REFERENCES tenants(id) ON DELETE CASCADE;
ALTER TABLE users ADD COLUMN is_super_admin boolean NOT NULL DEFAULT false;
ALTER TABLE users DROP CONSTRAINT users_email_key;
ALTER TABLE users DROP CONSTRAINT users_username_key;
ALTER TABLE users ADD CONSTRAINT users_tenant_email_key UNIQUE (tenant_id, email);
ALTER TABLE users ADD CONSTRAINT users_tenant_username_key UNIQUE (tenant_id, username);
CREATE INDEX users_tenant_idx ON users (tenant_id, created_at DESC, id DESC);
UPDATE users SET is_super_admin = true WHERE role = 'ADMIN' AND tenant_id = '00000000000000000000000000';

ALTER TABLE media_uploads ADD COLUMN tenant_id text NOT NULL DEFAULT current_tenant_id() REFERENCES tenants(id) ON DELETE CASCADE;
CREATE INDEX media_uploads_tenant_idx ON media_uploads (tenant_id, created_at DESC);

ALTER TABLE categories ADD COLUMN tenant_id text NOT NULL DEFAULT current_tenant_id() REFERENCES tenants(id) ON DELETE CASCADE;
ALTER TABLE categories DROP CONSTRAINT categories_slug_key;
ALTER TABLE categories ADD CONSTRAINT categories_tenant_slug_key UNIQUE (tenant_id, slug);
CREATE INDEX categories_tenant_idx ON categories (tenant_id, position);

ALTER TABLE courses ADD COLUMN tenant_id text NOT NULL DEFAULT current_tenant_id() REFERENCES tenants(id) ON DELETE CASCADE;
ALTER TABLE courses DROP CONSTRAINT courses_slug_key;
ALTER TABLE courses ADD CONSTRAINT courses_tenant_slug_key UNIQUE (tenant_id, slug);
CREATE INDEX courses_tenant_idx ON courses (tenant_id, created_at DESC);

ALTER TABLE bundles ADD COLUMN tenant_id text NOT NULL DEFAULT current_tenant_id() REFERENCES tenants(id) ON DELETE CASCADE;
ALTER TABLE bundles DROP CONSTRAINT bundles_slug_key;
ALTER TABLE bundles ADD CONSTRAINT bundles_tenant_slug_key UNIQUE (tenant_id, slug);
CREATE INDEX bundles_tenant_idx ON bundles (tenant_id, created_at DESC);

ALTER TABLE plans ADD COLUMN tenant_id text NOT NULL DEFAULT current_tenant_id() REFERENCES tenants(id) ON DELETE CASCADE;
ALTER TABLE plans DROP CONSTRAINT plans_slug_key;
ALTER TABLE plans ADD CONSTRAINT plans_tenant_slug_key UNIQUE (tenant_id, slug);
CREATE INDEX plans_tenant_idx ON plans (tenant_id, position);

ALTER TABLE prices ADD COLUMN tenant_id text NOT NULL DEFAULT current_tenant_id() REFERENCES tenants(id) ON DELETE CASCADE;
DROP INDEX prices_one_time_key;
DROP INDEX prices_recurring_key;
CREATE UNIQUE INDEX prices_one_time_key ON prices (tenant_id, sellable_type, sellable_id, currency) WHERE active AND interval IS NULL;
CREATE UNIQUE INDEX prices_recurring_key ON prices (tenant_id, sellable_type, sellable_id, currency, interval) WHERE active AND interval IS NOT NULL;
CREATE INDEX prices_tenant_idx ON prices (tenant_id, sellable_type, sellable_id);

ALTER TABLE coupons ADD COLUMN tenant_id text NOT NULL DEFAULT current_tenant_id() REFERENCES tenants(id) ON DELETE CASCADE;
ALTER TABLE coupons DROP CONSTRAINT coupons_code_key;
ALTER TABLE coupons ADD CONSTRAINT coupons_tenant_code_key UNIQUE (tenant_id, code);
CREATE INDEX coupons_tenant_idx ON coupons (tenant_id, created_at DESC);

ALTER TABLE orders ADD COLUMN tenant_id text NOT NULL DEFAULT current_tenant_id() REFERENCES tenants(id) ON DELETE CASCADE;
ALTER TABLE orders DROP CONSTRAINT orders_number_key;
ALTER TABLE orders ADD CONSTRAINT orders_tenant_number_key UNIQUE (tenant_id, number);
DROP INDEX orders_gateway_ref_key;
CREATE UNIQUE INDEX orders_gateway_ref_key ON orders (tenant_id, gateway, gateway_ref) WHERE gateway_ref IS NOT NULL;
CREATE INDEX orders_tenant_idx ON orders (tenant_id, created_at DESC, id DESC);

ALTER TABLE payment_events ADD COLUMN tenant_id text NOT NULL DEFAULT current_tenant_id() REFERENCES tenants(id) ON DELETE CASCADE;
ALTER TABLE payment_events DROP CONSTRAINT payment_events_gateway_event_id_key;
ALTER TABLE payment_events ADD CONSTRAINT payment_events_tenant_gateway_event_id_key UNIQUE (tenant_id, gateway, event_id);

ALTER TABLE subscriptions ADD COLUMN tenant_id text NOT NULL DEFAULT current_tenant_id() REFERENCES tenants(id) ON DELETE CASCADE;
ALTER TABLE subscriptions DROP CONSTRAINT subscriptions_gateway_gateway_subscription_ref_key;
ALTER TABLE subscriptions ADD CONSTRAINT subscriptions_tenant_gateway_ref_key UNIQUE (tenant_id, gateway, gateway_subscription_ref);
CREATE INDEX subscriptions_tenant_idx ON subscriptions (tenant_id, created_at DESC);

ALTER TABLE invoice_sequences ADD COLUMN tenant_id text NOT NULL DEFAULT current_tenant_id() REFERENCES tenants(id) ON DELETE CASCADE;
ALTER TABLE invoice_sequences DROP CONSTRAINT invoice_sequences_pkey;
ALTER TABLE invoice_sequences ADD PRIMARY KEY (tenant_id, series);

ALTER TABLE invoices ADD COLUMN tenant_id text NOT NULL DEFAULT current_tenant_id() REFERENCES tenants(id) ON DELETE CASCADE;
ALTER TABLE invoices DROP CONSTRAINT invoices_number_key;
ALTER TABLE invoices ADD CONSTRAINT invoices_tenant_number_key UNIQUE (tenant_id, number);
CREATE INDEX invoices_tenant_idx ON invoices (tenant_id, issued_at DESC);

ALTER TABLE enrollments ADD COLUMN tenant_id text NOT NULL DEFAULT current_tenant_id() REFERENCES tenants(id) ON DELETE CASCADE;
CREATE INDEX enrollments_tenant_idx ON enrollments (tenant_id, created_at DESC);

ALTER TABLE certificates ADD COLUMN tenant_id text NOT NULL DEFAULT current_tenant_id() REFERENCES tenants(id) ON DELETE CASCADE;
ALTER TABLE certificates DROP CONSTRAINT certificates_serial_key;
ALTER TABLE certificates ADD CONSTRAINT certificates_tenant_serial_key UNIQUE (tenant_id, serial);
CREATE INDEX certificates_tenant_idx ON certificates (tenant_id, issued_at DESC);

ALTER TABLE reports ADD COLUMN tenant_id text NOT NULL DEFAULT current_tenant_id() REFERENCES tenants(id) ON DELETE CASCADE;
CREATE INDEX reports_tenant_idx ON reports (tenant_id, created_at DESC);

ALTER TABLE notifications ADD COLUMN tenant_id text NOT NULL DEFAULT current_tenant_id() REFERENCES tenants(id) ON DELETE CASCADE;
CREATE INDEX notifications_tenant_idx ON notifications (tenant_id, created_at DESC);

ALTER TABLE settings ADD COLUMN tenant_id text NOT NULL DEFAULT current_tenant_id() REFERENCES tenants(id) ON DELETE CASCADE;
ALTER TABLE settings DROP CONSTRAINT settings_pkey;
ALTER TABLE settings ADD PRIMARY KEY (tenant_id, key);

ALTER TABLE audit_log ADD COLUMN tenant_id text NOT NULL DEFAULT current_tenant_id() REFERENCES tenants(id) ON DELETE CASCADE;
CREATE INDEX audit_log_tenant_idx ON audit_log (tenant_id, created_at DESC);

ALTER TABLE push_devices ADD COLUMN tenant_id text NOT NULL DEFAULT current_tenant_id() REFERENCES tenants(id) ON DELETE CASCADE;
ALTER TABLE push_devices DROP CONSTRAINT push_devices_token_key;
ALTER TABLE push_devices ADD CONSTRAINT push_devices_tenant_token_key UNIQUE (tenant_id, token);

ALTER TABLE offline_downloads ADD COLUMN tenant_id text NOT NULL DEFAULT current_tenant_id() REFERENCES tenants(id) ON DELETE CASCADE;
CREATE INDEX offline_downloads_tenant_idx ON offline_downloads (tenant_id, created_at DESC);

-- ─── Provisioned Courses & Student Groups ──────────────────────────────────

CREATE TABLE tenant_courses (
  tenant_id  text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  course_id  text NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  enabled    boolean NOT NULL DEFAULT true,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, course_id)
);
CREATE INDEX tenant_courses_course_idx ON tenant_courses (course_id);

CREATE TABLE student_groups (
  id                    text PRIMARY KEY,
  tenant_id             text NOT NULL DEFAULT current_tenant_id() REFERENCES tenants(id) ON DELETE CASCADE,
  slug                  citext NOT NULL CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name                  text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  description           text CHECK (length(description) <= 300),
  only_assigned_visible boolean NOT NULL DEFAULT false,
  created_at            timestamptz(3) NOT NULL DEFAULT now(),
  updated_at            timestamptz(3) NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, slug)
);
CREATE INDEX student_groups_tenant_idx ON student_groups (tenant_id, created_at DESC);

CREATE TABLE user_student_groups (
  tenant_id  text NOT NULL DEFAULT current_tenant_id() REFERENCES tenants(id) ON DELETE CASCADE,
  user_id    text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  group_id   text NOT NULL REFERENCES student_groups(id) ON DELETE CASCADE,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, group_id)
);
CREATE INDEX user_student_groups_group_idx ON user_student_groups (group_id);

CREATE TABLE student_group_courses (
  tenant_id  text NOT NULL DEFAULT current_tenant_id() REFERENCES tenants(id) ON DELETE CASCADE,
  group_id   text NOT NULL REFERENCES student_groups(id) ON DELETE CASCADE,
  course_id  text NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  is_free    boolean NOT NULL DEFAULT true,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, course_id)
);
CREATE INDEX student_group_courses_course_idx ON student_group_courses (course_id);

-- ─── Non-Superuser App Role & Row-Level Security ───────────────────────────

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'lms_app') THEN
    CREATE ROLE lms_app NOLOGIN NOBYPASSRLS;
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO lms_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO lms_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO lms_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO lms_app;

-- Helper for standard tenant_id isolation policy.
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'users', 'media_uploads', 'categories', 'bundles', 'plans', 'prices',
    'coupons', 'orders', 'payment_events', 'subscriptions', 'invoice_sequences',
    'invoices', 'enrollments', 'certificates', 'reports', 'notifications',
    'settings', 'audit_log', 'push_devices', 'offline_downloads',
    'student_groups', 'user_student_groups', 'student_group_courses', 'tenant_courses'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I
       USING (current_setting(''app.bypass_rls'', true) = ''on'' OR tenant_id = current_tenant_id())
       WITH CHECK (current_setting(''app.bypass_rls'', true) = ''on'' OR tenant_id = current_tenant_id())',
      tbl
    );
  END LOOP;
END $$;

-- Courses: readable if owned by tenant OR provisioned via tenant_courses; writable only by owning tenant.
ALTER TABLE courses ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON courses;
CREATE POLICY tenant_isolation ON courses
  USING (
    current_setting('app.bypass_rls', true) = 'on'
    OR tenant_id = current_tenant_id()
    OR EXISTS (
      SELECT 1 FROM tenant_courses tc
      WHERE tc.tenant_id = current_tenant_id() AND tc.course_id = courses.id AND tc.enabled = true
    )
  )
  WITH CHECK (
    current_setting('app.bypass_rls', true) = 'on'
    OR tenant_id = current_tenant_id()
  );
