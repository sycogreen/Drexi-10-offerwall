import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import pg from "pg";
import crypto from "crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import nodemailer from "nodemailer";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true }));

const PORT = process.env.PORT || 3000;
const DATABASE_URL = process.env.DATABASE_URL;
const JWT_SECRET = process.env.JWT_SECRET || "drexi10_super_secret_change_me";
const SMTP_USER = process.env.SMTP_USER || "drexi10studio@gmail.com";
const SMTP_PASS = process.env.SMTP_PASS || "";

const pool = new pg.Pool({
  connectionString: DATABASE_URL,
  ssl: DATABASE_URL && DATABASE_URL.includes("neon.tech") ? { rejectUnauthorized: false } : false,
});

// Nodemailer transporter for drexi10studio@gmail.com
const mailer =
  SMTP_USER && SMTP_PASS
    ? nodemailer.createTransport({
        service: "gmail",
        auth: { user: SMTP_USER, pass: SMTP_PASS },
      })
    : null;

async function sendStatusEmail({ to, name, role, status, reason = "" }) {
  if (!mailer || !to) {
    console.log(`[MAIL SKIPPED] SMTP not configured. Would send ${status} to ${to}`);
    return false;
  }
  const isApproved = status === "approved";
  const subject = isApproved
    ? `Your Drexi 10 ${role} account is approved!`
    : `Update on your Drexi 10 ${role} application`;

  const loginUrl =
    role === "advertiser"
      ? "https://drexi-10-offerwall.onrender.com/advertiser/login.html"
      : "https://drexi-10-offerwall.onrender.com/developer/login.html";

  const html = isApproved
    ? `<div style="font-family:Inter,Arial,sans-serif;max-width:520px;margin:auto;padding:24px;border:1px solid #E5EAE8;border-radius:14px;background:#FFFFFF">
         <h2 style="color:#00A896;margin:0 0 10px">Welcome to Drexi 10, ${name}!</h2>
         <p style="color:#334155;font-size:14px;line-height:1.6">Your <strong>${role}</strong> application has been <strong>approved</strong>.</p>
         <p style="color:#334155;font-size:14px;line-height:1.6">You can now log in to your dashboard and start right away:</p>
         <p style="margin:20px 0"><a href="${loginUrl}" style="background:#00D2B8;color:#fff;padding:11px 18px;border-radius:10px;text-decoration:none;font-weight:700;display:inline-block">Open ${role === "advertiser" ? "Advertiser" : "Developer"} Login →</a></p>
         <p style="color:#64748B;font-size:12px">Sent from Drexi 10 Studio (${SMTP_USER})</p>
       </div>`
    : `<div style="font-family:Inter,Arial,sans-serif;max-width:520px;margin:auto;padding:24px;border:1px solid #E5EAE8;border-radius:14px;background:#FFFFFF">
         <h2 style="color:#0F172A;margin:0 0 10px">Application Update</h2>
         <p style="color:#334155;font-size:14px;line-height:1.6">Hi ${name}, thank you for applying to <strong>Drexi 10</strong> as a ${role}.</p>
         <p style="color:#334155;font-size:14px;line-height:1.6">At this time, we are unable to approve your application.</p>
         ${reason ? `<p style="color:#DC2626;font-size:13px;background:#FEECEC;padding:10px 12px;border-radius:8px"><strong>Reason:</strong> ${reason}</p>` : ""}
         <p style="color:#64748B;font-size:12px">If you have questions, reply to ${SMTP_USER}.</p>
       </div>`;

  try {
    await mailer.sendMail({
      from: `"Drexi 10 Studio" <${SMTP_USER}>`,
      to,
      subject,
      html,
    });
    return true;
  } catch (err) {
    console.error("[MAIL ERROR]", err.message);
    return false;
  }
}

// Auto-ensure auth columns & advertisers table exist
async function ensureSchema() {
  if (!DATABASE_URL) return;
  try {
    await pool.query(`
      ALTER TABLE developers
        ADD COLUMN IF NOT EXISTS password_hash TEXT,
        ADD COLUMN IF NOT EXISTS studio_name TEXT,
        ADD COLUMN IF NOT EXISTS app_url TEXT,
        ADD COLUMN IF NOT EXISTS platform TEXT,
        ADD COLUMN IF NOT EXISTS mau TEXT,
        ADD COLUMN IF NOT EXISTS traffic_source TEXT,
        ADD COLUMN IF NOT EXISTS description TEXT,
        ADD COLUMN IF NOT EXISTS rejection_reason TEXT;
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS advertisers (
        id BIGSERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        brand_name TEXT,
        email TEXT UNIQUE NOT NULL,
        phone TEXT,
        password_hash TEXT NOT NULL,
        website_url TEXT,
        campaign_goals TEXT,
        monthly_budget TEXT,
        target_states TEXT,
        gstin TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        rejection_reason TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    console.log("[DB] Auth schema verified.");
  } catch (err) {
    console.error("[DB SCHEMA ERROR]", err.message);
  }
}

// 1. Publisher Apply (Signup -> status: pending)
app.post("/api/auth/publisher-apply", async (req, res) => {
  try {
    const {
      name,
      studio,
      email,
      password,
      appUrl,
      platforms,
      platform,
      mau,
      trafficSources,
      traffic,
      description,
    } = req.body || {};

    const cleanEmail = String(email || "").trim().toLowerCase();
    if (!name || !cleanEmail || !password || password.length < 6) {
      return res.status(400).json({ error: "Name, valid email, and password (min 6 chars) are required." });
    }

    const password_hash = await bcrypt.hash(String(password), 10);
    const platStr = Array.isArray(platforms) ? platforms.join(", ") : String(platform || "Android");
    const trafficStr = Array.isArray(trafficSources) ? trafficSources.join(", ") : String(traffic || "In-App Traffic");

    await pool.query(
      `INSERT INTO developers (name, email, status, password_hash, studio_name, app_url, platform, mau, traffic_source, description)
       VALUES ($1, $2, 'pending', $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (email) DO UPDATE SET
         name = EXCLUDED.name,
         password_hash = EXCLUDED.password_hash,
         studio_name = EXCLUDED.studio_name,
         app_url = EXCLUDED.app_url,
         platform = EXCLUDED.platform,
         mau = EXCLUDED.mau,
         traffic_source = EXCLUDED.traffic_source,
         description = EXCLUDED.description,
         status = 'pending',
         rejection_reason = NULL`,
      [name.trim(), cleanEmail, password_hash, studio || "", appUrl || "", platStr, mau || "Under 10K", trafficStr, description || ""]
    );

    res.json({ ok: true, status: "pending", message: "Application submitted. Wait for admin approval." });
  } catch (err) {
    console.error("[PUB APPLY ERROR]", err);
    res.status(500).json({ error: "Database error while submitting application." });
  }
});

// 2. Publisher Login (Only approved can log in)
app.post("/api/auth/publisher-login", async (req, res) => {
  try {
    const cleanEmail = String(req.body?.email || "").trim().toLowerCase();
    const password = String(req.body?.password || "");
    const { rows } = await pool.query(`SELECT * FROM developers WHERE email = $1 LIMIT 1`, [cleanEmail]);
    if (!rows.length) {
      return res.status(401).json({ error: "Account not found. Please apply first." });
    }
    const dev = rows[0];
    if (!dev.password_hash || !(await bcrypt.compare(password, dev.password_hash))) {
      return res.status(401).json({ error: "Invalid email or password." });
    }
    if (dev.status === "pending") {
      return res.status(403).json({ status: "pending", error: "Your application is still pending admin approval." });
    }
    if (dev.status === "rejected") {
      return res.status(403).json({ status: "rejected", error: dev.rejection_reason || "Your application was rejected." });
    }
    const token = jwt.sign({ id: dev.id, email: dev.email, role: "publisher" }, JWT_SECRET, { expiresIn: "7d" });
    res.json({ ok: true, status: "approved", token, id: dev.id, name: dev.name, studio: dev.studio_name, email: dev.email });
  } catch (err) {
    console.error("[PUB LOGIN ERROR]", err);
    res.status(500).json({ error: "Login failed." });
  }
});

// 3. Advertiser Apply (Signup -> status: pending)
app.post("/api/auth/advertiser-apply", async (req, res) => {
  try {
    const { name, brand, email, phone, password, url, goals, budget, states, gst } = req.body || {};
    const cleanEmail = String(email || "").trim().toLowerCase();
    if (!name || !cleanEmail || !password || password.length < 6) {
      return res.status(400).json({ error: "Name, valid email, and password (min 6 chars) are required." });
    }
    const password_hash = await bcrypt.hash(String(password), 10);
    const goalStr = Array.isArray(goals) ? goals.join(", ") : String(goals || "App Installs (CPI)");
    const stateStr = Array.isArray(states) ? states.join(", ") : String(states || "Pan-India");

    await pool.query(
      `INSERT INTO advertisers (name, brand_name, email, phone, password_hash, website_url, campaign_goals, monthly_budget, target_states, gstin, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'pending')
       ON CONFLICT (email) DO UPDATE SET
         name = EXCLUDED.name,
         brand_name = EXCLUDED.brand_name,
         phone = EXCLUDED.phone,
         password_hash = EXCLUDED.password_hash,
         website_url = EXCLUDED.website_url,
         campaign_goals = EXCLUDED.campaign_goals,
         monthly_budget = EXCLUDED.monthly_budget,
         target_states = EXCLUDED.target_states,
         gstin = EXCLUDED.gstin,
         status = 'pending',
         rejection_reason = NULL`,
      [name.trim(), brand || "", cleanEmail, phone || "", password_hash, url || "", goalStr, budget || "", stateStr, gst || ""]
    );
    res.json({ ok: true, status: "pending", message: "Advertiser application submitted." });
  } catch (err) {
    console.error("[ADV APPLY ERROR]", err);
    res.status(500).json({ error: "Database error while submitting advertiser application." });
  }
});

// 4. Admin: List All Applications (Publishers + Advertisers)
app.get("/api/admin/applications", async (req, res) => {
  try {
    const pubs = await pool.query(
      `SELECT id, name, studio_name AS studio, email, app_url, platform, mau, traffic_source, description, status, created_at FROM developers ORDER BY created_at DESC`
    );
    const advs = await pool.query(
      `SELECT id, name, brand_name AS brand, email, phone, website_url AS app_url, campaign_goals, monthly_budget, target_states, status, created_at FROM advertisers ORDER BY created_at DESC`
    );
    const combined = [
      ...pubs.rows.map((r) => ({ ...r, role: "publisher" })),
      ...advs.rows.map((r) => ({ ...r, role: "advertiser" })),
    ];
    res.json({ ok: true, applications: combined });
  } catch (err) {
    console.error("[ADMIN APPS ERROR]", err);
    res.status(500).json({ error: "Failed to load applications." });
  }
});

// 5. Admin: Approve / Reject Application + Auto Email from drexi10studio@gmail.com
app.post("/api/admin/application-status", async (req, res) => {
  try {
    const { role, id, status, reason } = req.body || {};
    if (!["publisher", "advertiser"].includes(role) || !id || !["approved", "rejected"].includes(status)) {
      return res.status(400).json({ error: "Invalid request payload." });
    }
    const table = role === "publisher" ? "developers" : "advertisers";
    const { rows } = await pool.query(
      `UPDATE ${table} SET status = $1, rejection_reason = $2 WHERE id = $3 RETURNING id, name, email, status`,
      [status, status === "rejected" ? (reason || "") : null, id]
    );
    if (!rows.length) {
      return res.status(404).json({ error: "Account not found." });
    }
    const acct = rows[0];
    const mailSent = await sendStatusEmail({
      to: acct.email,
      name: acct.name,
      role,
      status,
      reason: reason || "",
    });
    res.json({ ok: true, account: acct, mailSent });
  } catch (err) {
    console.error("[ADMIN STATUS ERROR]", err);
    res.status(500).json({ error: "Failed to update status." });
  }
});

// 6. Admin: Permanently Delete Application/Account
app.delete("/api/admin/application/:role/:id", async (req, res) => {
  try {
    const { role, id } = req.params;
    if (!["publisher", "advertiser"].includes(role)) {
      return res.status(400).json({ error: "Invalid role." });
    }
    if (role === "publisher") {
      await pool.query(`DELETE FROM developer_apps WHERE developer_id = $1`, [id]);
      await pool.query(`DELETE FROM developers WHERE id = $1`, [id]);
    } else {
      await pool.query(`DELETE FROM advertisers WHERE id = $1`, [id]);
    }
    res.json({ ok: true, deleted: true });
  } catch (err) {
    console.error("[ADMIN DELETE ERROR]", err);
    res.status(500).json({ error: "Failed to delete account." });
  }
});

// Health & Static Files
app.get("/api/health", (req, res) => res.json({ ok: true, mailConfigured: Boolean(mailer) }));

app.use(express.static(path.join(__dirname, "public")));
app.get("/", (req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
app.get("/wall/*", (req, res) => res.sendFile(path.join(__dirname, "public", "wall", "index.html")));
app.get("/developer/*", (req, res) => res.sendFile(path.join(__dirname, "public", "developer", "index.html")));
app.get("/admin/*", (req, res) => res.sendFile(path.join(__dirname, "public", "admin", "index.html")));

ensureSchema().finally(() => {
  app.listen(PORT, () => {
    console.log(`Drexi 10 Offerwall server running on port ${PORT}`);
  });
});
