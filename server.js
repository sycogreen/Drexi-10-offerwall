import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import pg from 'pg';
import crypto from 'crypto';

const { Pool } = pg;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Neon PostgreSQL Pool
const db = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL ? { rejectUnauthorized: false } : false
});

function hashPassword(pwd) {
  return crypto.createHash('sha256').update(String(pwd || '')).digest('hex');
}

// Serve static frontend files from /public
app.use(express.static(path.join(__dirname, 'public')));

// Health check
app.get('/api/health', async (req, res) => {
  try {
    await db.query('SELECT 1');
    res.json({ ok: true, db: 'connected' });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ============================================================
// 1. REAL APPLICATIONS & LOGIN AUTH (Neon PostgreSQL)
// ============================================================

// Submit Publisher or Advertiser Application
app.post('/api/applications/apply', async (req, res) => {
  try {
    const {
      role, name, studio_or_brand, email, password,
      app_or_site_url, platforms, mau, traffic_sources, description
    } = req.body || {};

    if (!role || !name || !email || !password) {
      return res.status(400).json({ error: 'Role, name, email and password are required.' });
    }
    const cleanEmail = String(email).toLowerCase().trim();
    const existing = await db.query(
      `SELECT id, status FROM applications WHERE email = $1 AND role = $2`,
      [cleanEmail, role]
    );
    if (existing.rows.length > 0) {
      return res.status(409).json({
        error: `An application with this email already exists (Status: ${existing.rows[0].status}).`
      });
    }

    const { rows } = await db.query(
      `INSERT INTO applications
        (role, name, studio_or_brand, email, password_hash, app_or_site_url, platforms, mau, traffic_sources, description, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'pending')
       RETURNING id, role, name, studio_or_brand, email, status, created_at`,
      [
        role,
        String(name).trim(),
        String(studio_or_brand || '').trim(),
        cleanEmail,
        hashPassword(password),
        String(app_or_site_url || '').trim(),
        String(platforms || '').trim(),
        String(mau || '').trim(),
        String(traffic_sources || '').trim(),
        String(description || '').trim()
      ]
    );
    res.json({ ok: true, application: rows[0] });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Login for Approved Publishers & Advertisers
app.post('/api/applications/login', async (req, res) => {
  try {
    const { role, email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }
    const cleanEmail = String(email).toLowerCase().trim();
    const { rows } = await db.query(
      `SELECT id, role, name, studio_or_brand, email, password_hash, status
       FROM applications WHERE email = $1 ${role ? 'AND role = $2' : ''} LIMIT 1`,
      role ? [cleanEmail, role] : [cleanEmail]
    );
    if (!rows.length) {
      return res.status(404).json({ error: 'Account not found. Please apply first.' });
    }
    const user = rows[0];
    if (user.password_hash !== hashPassword(password)) {
      return res.status(401).json({ error: 'Incorrect password.' });
    }
    if (user.status === 'pending') {
      return res.status(403).json({ error: 'Your application is still pending review (24-48 hours).' });
    }
    if (user.status === 'rejected') {
      return res.status(403).json({ error: 'Your application was rejected. Contact drexi10studio@gmail.com.' });
    }
    res.json({
      ok: true,
      user: {
        id: user.id,
        role: user.role,
        name: user.name,
        studio_or_brand: user.studio_or_brand,
        email: user.email,
        status: user.status
      }
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Admin: Get all applications
app.get('/api/admin/applications', async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT id, role, name, studio_or_brand, email, app_or_site_url, platforms, mau, traffic_sources, description, status, created_at
       FROM applications ORDER BY created_at DESC`
    );
    res.json({ ok: true, applications: rows });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Admin: Approve / Reject application
app.post('/api/admin/applications/:id/status', async (req, res) => {
  try {
    const { status } = req.body || {};
    if (!['approved', 'rejected', 'pending'].includes(status)) {
      return res.status(400).json({ error: 'Invalid status' });
    }
    const { rows } = await db.query(
      `UPDATE applications SET status = $1 WHERE id = $2 RETURNING id, role, email, status`,
      [status, req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Application not found' });
    res.json({ ok: true, application: rows[0] });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Admin: Permanently delete application
app.delete('/api/admin/applications/:id', async (req, res) => {
  try {
    await db.query(`DELETE FROM applications WHERE id = $1`, [req.params.id]);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ============================================================
// 2. ADMIN & DEVELOPER OVERVIEW APIs
// ============================================================

app.get('/api/admin/overview', async (req, res) => {
  try {
    const devs = await db.query(`SELECT id, name, email, status FROM developers ORDER BY id DESC LIMIT 50`).catch(() => ({ rows: [] }));
    const ledger = await db.query(`SELECT * FROM ledger_entries ORDER BY id DESC LIMIT 100`).catch(() => ({ rows: [] }));
    const postbacks = await db.query(`SELECT * FROM postback_logs ORDER BY id DESC LIMIT 100`).catch(() => ({ rows: [] }));
    const gross = ledger.rows.reduce((s, r) => s + Number(r.amount_inr || 0), 0);
    res.json({
      ok: true,
      kpis: {
        gross_advertiser_inr: gross,
        platform_margin_inr: gross * 0.35
      },
      developers: devs.rows,
      ledger: ledger.rows,
      postbacks: postbacks.rows,
      states: []
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/developer/overview', async (req, res) => {
  try {
    const ledger = await db.query(`SELECT * FROM ledger_entries ORDER BY id DESC LIMIT 100`).catch(() => ({ rows: [] }));
    const postbacks = await db.query(`SELECT * FROM postback_logs ORDER BY id DESC LIMIT 100`).catch(() => ({ rows: [] }));
    const earnings = ledger.rows.reduce((s, r) => s + Number(r.amount_inr || 0), 0);
    res.json({
      ok: true,
      kpis: { earnings_inr: earnings },
      ledger: ledger.rows,
      postbacks: postbacks.rows,
      states: []
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Public Offerwall offers
app.get('/api/wall/offers', async (req, res) => {
  try {
    const { rows } = await db.query(`SELECT * FROM offers ORDER BY id DESC LIMIT 50`).catch(() => ({ rows: [] }));
    res.json({ ok: true, offers: rows });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Partner S2S Postback receiver
app.all('/api/partner/postback', async (req, res) => {
  const payload = { ...req.query, ...req.body };
  try {
    await db.query(
      `INSERT INTO postback_logs (provider, click_id, event_type, accepted, http_status)
       VALUES ($1,$2,$3,$4,$5)`,
      [payload.provider || 'direct', payload.click_id || '', payload.event || 'conversion', true, 200]
    ).catch(() => {});
    res.status(200).json({ ok: true, received: payload });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// Clean route fallbacks
app.get('/wall', (req, res) => res.sendFile(path.join(__dirname, 'public/wall/index.html')));
app.get('/developer', (req, res) => res.sendFile(path.join(__dirname, 'public/developer/index.html')));
app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'public/admin/index.html')));

app.listen(PORT, () => {
  console.log(`Drexi 10 Offerwall server running on port ${PORT}`);
});
