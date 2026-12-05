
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
INSERT INTO permissions(code,description) VALUES
 ('dashboard.view','مشاهده داشبورد'),('players.view','مشاهده بازیکنان'),('players.manage','مدیریت بازیکنان'),
 ('admins.view','مشاهده مدیران'),('admins.manage','مدیریت مدیران'),('announcements.manage','مدیریت اطلاعیه‌ها'),
 ('tickets.view_all','مشاهده همه تیکت‌ها'),('tickets.reply','پاسخ به تیکت‌ها'),('tickets.manage','مدیریت وضعیت و ارجاع تیکت‌ها'),
 ('audit.view','مشاهده گزارش فعالیت‌ها'),('settings.manage','مدیریت تنظیمات')
ON CONFLICT(code) DO NOTHING;
