
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE TABLE IF NOT EXISTS users (
 id BIGSERIAL PRIMARY KEY, username VARCHAR(32) NOT NULL UNIQUE,
 password_hash TEXT NOT NULL, display_name VARCHAR(80) NOT NULL,
 email VARCHAR(254), status VARCHAR(16) NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended','blocked')),
 player_id VARCHAR(64), created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), last_login_at TIMESTAMPTZ,
 failed_login_count INTEGER NOT NULL DEFAULT 0, locked_until TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS permissions (
 id BIGSERIAL PRIMARY KEY, code VARCHAR(80) NOT NULL UNIQUE, description VARCHAR(180) NOT NULL
);
CREATE TABLE IF NOT EXISTS admins (
 user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 rank_title VARCHAR(80) NOT NULL DEFAULT 'مدیر', role VARCHAR(20) NOT NULL DEFAULT 'admin' CHECK(role IN ('owner','admin')),
 is_active BOOLEAN NOT NULL DEFAULT true, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS admin_permissions (
 admin_user_id BIGINT NOT NULL REFERENCES admins(user_id) ON DELETE CASCADE,
 permission_id BIGINT NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
 PRIMARY KEY(admin_user_id,permission_id)
);
CREATE TABLE IF NOT EXISTS announcements (
 id BIGSERIAL PRIMARY KEY, title VARCHAR(120) NOT NULL, body TEXT NOT NULL,
 status VARCHAR(16) NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','published')),
 published_at TIMESTAMPTZ, created_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS tickets (
 id BIGSERIAL PRIMARY KEY, public_id VARCHAR(20) NOT NULL UNIQUE,
 user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 assigned_admin_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
 title VARCHAR(140) NOT NULL, category VARCHAR(40) NOT NULL DEFAULT 'عمومی',
 priority VARCHAR(16) NOT NULL DEFAULT 'normal' CHECK(priority IN ('low','normal','high','urgent')),
 status VARCHAR(24) NOT NULL DEFAULT 'open' CHECK(status IN ('open','in_progress','answered','closed')),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ticket_messages (
 id BIGSERIAL PRIMARY KEY, ticket_id BIGINT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
 sender_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
 sender_name VARCHAR(80) NOT NULL,
 body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 5000),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS audit_logs (
 id BIGSERIAL PRIMARY KEY, actor_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
 action VARCHAR(100) NOT NULL, entity_type VARCHAR(60), entity_id VARCHAR(80),
 details JSONB NOT NULL DEFAULT '{}'::jsonb, ip_address INET, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sessions (
 sid VARCHAR NOT NULL PRIMARY KEY, sess JSON NOT NULL, expire TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_expire ON sessions(expire);
CREATE INDEX IF NOT EXISTS idx_users_status ON users(status);
CREATE INDEX IF NOT EXISTS idx_tickets_user_updated ON tickets(user_id,updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_tickets_status_updated ON tickets(status,updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_ticket_messages_ticket ON ticket_messages(ticket_id,created_at);
CREATE INDEX IF NOT EXISTS idx_announcements_status_date ON announcements(status,published_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
DROP INDEX IF EXISTS idx_audit_active_created;
ALTER TABLE audit_logs DROP COLUMN IF EXISTS archived_at;
ALTER TABLE audit_logs DROP COLUMN IF EXISTS archived_by;
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS severity VARCHAR(12) NOT NULL DEFAULT 'info';
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS user_agent TEXT;
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS request_method VARCHAR(12);
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS request_path TEXT;
CREATE INDEX IF NOT EXISTS idx_audit_active_created ON audit_logs(created_at DESC);
INSERT INTO permissions(code,description) VALUES
 ('dashboard.view','مشاهده داشبورد'),('players.view','مشاهده بازیکنان'),('players.manage','مدیریت بازیکنان'),
 ('admins.view','مشاهده مدیران'),('admins.manage','مدیریت مدیران'),('announcements.manage','مدیریت اطلاعیه‌ها'),
 ('tickets.view_all','مشاهده همه تیکت‌ها'),('tickets.reply','پاسخ به تیکت‌ها'),('tickets.manage','مدیریت وضعیت و ارجاع تیکت‌ها'),
 ('audit.view','مشاهده گزارش فعالیت‌ها'),('settings.manage','مدیریت تنظیمات')
ON CONFLICT(code) DO NOTHING;


-- ارتقای ایمن نسخه کنترل‌سنتر؛ داده‌های قبلی حذف نمی‌شوند.
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM admins WHERE role='owner' GROUP BY role HAVING count(*) > 1) THEN
  CREATE UNIQUE INDEX IF NOT EXISTS idx_admins_single_owner ON admins(role) WHERE role='owner';
 END IF;
END $$;
CREATE TABLE IF NOT EXISTS system_errors (
 id BIGSERIAL PRIMARY KEY,
 message VARCHAR(500) NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_system_errors_created ON system_errors(created_at DESC);
INSERT INTO permissions(code,description) VALUES
 ('database.view','مشاهده ساختار پایگاه داده'),('settings.manage','مشاهده وضعیت و تنظیمات سامانه')
ON CONFLICT(code) DO NOTHING;

-- نام کاربری بدون حساسیت به بزرگی/کوچکی حروف یکتا می‌ماند؛ در صورت وجود داده‌های قدیمی متعارض، migration داده را حذف یا تغییر نمی‌دهد.
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM users GROUP BY lower(username) HAVING count(*) > 1) THEN
  CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_lower ON users (lower(username));
 END IF;
END $$;


-- تیم مدیریتی قابل ویرایش از پنل Owner و نمایش در صفحه اصلی
CREATE TABLE IF NOT EXISTS site_managers (
 id BIGSERIAL PRIMARY KEY,
 rank_title VARCHAR(80) NOT NULL,
 display_name VARCHAR(80) NOT NULL,
 sort_order INTEGER NOT NULL DEFAULT 0 CHECK(sort_order BETWEEN 0 AND 999),
 is_active BOOLEAN NOT NULL DEFAULT true,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO site_managers(rank_title,display_name,sort_order)
SELECT seed.rank_title,seed.display_name,seed.sort_order FROM (VALUES
 ('SERVER OWNER','Arad-akrami',1),
 ('SUPREME COMMANDER','Taha-azad',2),
 ('GENERAL MANAGER','Ojilo-apex',3),
 ('FOUNDER','Rayan-asghari',4)
) AS seed(rank_title,display_name,sort_order)
WHERE NOT EXISTS (SELECT 1 FROM site_managers);
