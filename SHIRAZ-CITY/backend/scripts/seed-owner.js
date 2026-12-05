
require("dotenv").config();

const bcrypt = require("bcryptjs");
const { pool } = require("../config/db");

async function main() {
  const username = String(process.env.OWNER_USERNAME || "")
    .trim()
    .toLowerCase();

  const password = process.env.OWNER_PASSWORD;

  if (
    !username ||
    !password ||
    password.length < 12 ||
    Buffer.byteLength(password, "utf8") > 72
  ) {
    throw new Error(
      "OWNER_USERNAME و OWNER_PASSWORD را در .env تنظیم کنید. رمز باید حداقل ۱۲ نویسه باشد."
    );
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const hash = await bcrypt.hash(password, 12);

    // بررسی حساب Owner موجود
    const owner = await client.query(`
      SELECT u.id, u.username
      FROM admins a
      JOIN users u ON u.id = a.user_id
      WHERE a.role = 'owner'
      FOR UPDATE OF a, u
    `);

    if (owner.rowCount > 0) {
      if (owner.rowCount > 1) {
        throw new Error(
          "بیش از یک حساب Owner پیدا شد. عملیات متوقف شد."
        );
      }

      const existingOwner = owner.rows[0];

      if (process.env.OWNER_RESET_PASSWORD === "true") {
        await client.query(
          `UPDATE users SET password_hash = $1, failed_login_count = 0, locked_until = NULL WHERE id = $2`,
          [hash, existingOwner.id]
        );
        await client.query("DELETE FROM sessions WHERE sess->>'userId'=$1", [String(existingOwner.id)]);
        await client.query("COMMIT");
        console.log("رمز عبور Owner با درخواست صریح OWNER_RESET_PASSWORD به‌روزرسانی شد.");
      } else {
        await client.query("COMMIT");
        console.log("حساب Owner از قبل وجود دارد؛ هیچ تغییری در حساب انجام نشد.");
      }
      console.log("نام کاربری Owner:", existingOwner.username);
      return;
    }

    // اگر Owner وجود ندارد، نام کاربری انتخابی بررسی شود
    const existingUser = await client.query(
      `SELECT id
       FROM users
       WHERE lower(username) = lower($1)
       FOR UPDATE`,
      [username]
    );

    if (existingUser.rowCount > 0) {
      throw new Error(
        "این نام کاربری قبلاً وجود دارد و به‌صورت خودکار Owner نمی‌شود."
      );
    }

    // ساخت حساب Owner جدید
    const user = await client.query(
      `INSERT INTO users
       (username, password_hash, display_name)
       VALUES ($1, $2, $3)
       RETURNING id`,
      [
        username,
        hash,
        process.env.OWNER_DISPLAY_NAME || "مدیر کل"
      ]
    );

    await client.query(
      `INSERT INTO admins
       (user_id, rank_title, role, is_active)
       VALUES ($1, 'Owner', 'owner', true)`,
      [user.rows[0].id]
    );

    await client.query("COMMIT");

    console.log("حساب Owner با موفقیت ایجاد شد.");
    console.log("نام کاربری:", username);

  } catch (error) {
    await client.query("ROLLBACK");
    throw error;

  } finally {
    client.release();
  }
}

main()
  .catch((error) => {
    console.error("خطا:", error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
