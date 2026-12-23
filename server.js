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

// Ensure offers table exists with image_url & milestones_json
db.query(`
  CREATE TABLE IF NOT EXISTS offers (
    id SERIAL PRIMARY KEY,
    title VARCHAR(200) NOT NULL,
    description TEXT DEFAULT '',
    category VARCHAR(60) DEFAULT 'Apps',
    step_type VARCHAR(30) DEFAULT 'single',
    image_url TEXT DEFAULT '',
    tracking_url TEXT DEFAULT '',
    advertiser_bid_inr NUMERIC(12, 2) DEFAULT 0,
    payout_inr NUMERIC(12, 2) DEFAULT 0,
    admin_margin_pct NUMERIC(5, 2) DEFAULT 35,
    est_minutes INT DEFAULT 5,
    milestones_json JSONB DEFAULT '[]'::jsonb,
    status VARCHAR(30) DEFAULT 'live',
    created_at TIMESTAMPTZ DEFAULT NOW()
  )
`).catch(() => {});


// Ensure offers table has auto-cap & wallet tracking columns
db.query(`ALTER TABLE offers ADD COLUMN IF NOT EXISTS advertiser_email VARCHAR(180) DEFAULT ''`).catch(() => {});
db.query(`ALTER TABLE offers ADD COLUMN IF NOT EXISTS daily_cap_inr NUMERIC(12, 2) DEFAULT 0`).catch(() => {});
db.query(`ALTER TABLE offers ADD COLUMN IF NOT EXISTS spent_today_inr NUMERIC(12, 2) DEFAULT 0`).catch(() => {});
db.query(`ALTER TABLE offers ADD COLUMN IF NOT EXISTS last_reset_date DATE DEFAULT CURRENT_DATE`).catch(() => {});
db.query(`ALTER TABLE offers ADD COLUMN IF NOT EXISTS pause_reason VARCHAR(60) DEFAULT ''`).catch(() => {});

// Public Offerwall offers (fetches live Neon DB offers with margin-adjusted publisher payout)
app.get('/api/wall/offers', async (req, res) => {
  try {
    // Auto-reset daily spend if date rolled over
    await db.query(
      `UPDATE offers SET spent_today_inr = 0, last_reset_date = CURRENT_DATE,
       status = CASE WHEN pause_reason = 'daily_cap' THEN 'live' ELSE status END,
       pause_reason = CASE WHEN pause_reason = 'daily_cap' THEN '' ELSE pause_reason END
       WHERE last_reset_date < CURRENT_DATE`
    ).catch(() => {});

    const { rows } = await db.query(
      `SELECT o.id, o.title, o.description, o.category, o.step_type, o.image_url, o.tracking_url,
              o.advertiser_bid_inr, o.payout_inr, o.est_minutes, o.milestones_json, o.status, o.created_at,
              o.daily_cap_inr, o.spent_today_inr, o.advertiser_email
       FROM offers o
       LEFT JOIN advertiser_wallets w ON LOWER(w.advertiser_email) = LOWER(o.advertiser_email)
       WHERE o.status = 'live'
         AND (o.daily_cap_inr <= 0 OR o.spent_today_inr + o.advertiser_bid_inr <= o.daily_cap_inr)
         AND (o.advertiser_email = '' OR o.advertiser_email IS NULL OR COALESCE(w.balance_inr, 0) >= o.advertiser_bid_inr)
       ORDER BY o.id DESC LIMIT 100`
    ).catch(() => ({ rows: [] }));

    const formatted = rows.map(r => ({
      ...r,
      advertiser_bid_inr: Number(r.advertiser_bid_inr || 0),
      payout_inr: Number(r.payout_inr || 0),
      developer_payout_inr: Number(r.payout_inr || 0),
      est_minutes: Number(r.est_minutes || 5),
      milestones: Array.isArray(r.milestones_json) ? r.milestones_json : []
    }));
    res.json({ ok: true, offers: formatted });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Admin: Get all offers
app.get('/api/admin/offers', async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT id, title, description, category, step_type, image_url, tracking_url,
              advertiser_bid_inr, payout_inr, admin_margin_pct, est_minutes, milestones_json, status, created_at
       FROM offers
       ORDER BY id DESC LIMIT 200`
    );
    res.json({ ok: true, offers: rows });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Admin: Publish a new offer directly to Neon PostgreSQL
app.post('/api/admin/offers', async (req, res) => {
  try {
    const {
      title, description, category, step_type, image_url, tracking_url,
      advertiser_bid_inr, admin_margin_pct, est_minutes, milestones
    } = req.body || {};

    if (!title) return res.status(400).json({ error: 'Task title is required' });

    const marginPct = Math.min(85, Math.max(0, Number(admin_margin_pct ?? 35)));
    const pubShareFactor = (100 - marginPct) / 100;

    let cleanMilestones = [];
    let grossBid = Number(advertiser_bid_inr || 0);

    if (step_type === 'multi' && Array.isArray(milestones) && milestones.length) {
      cleanMilestones = milestones
        .map(m => ({
          title: String(m.title || '').trim(),
          bid_inr: Math.max(0, Number(m.bid_inr || m.reward || 0)),
          reward_inr: Math.round(Math.max(0, Number(m.bid_inr || m.reward || 0)) * pubShareFactor * 100) / 100
        }))
        .filter(m => m.title);
      if (cleanMilestones.length) {
        const sumBid = cleanMilestones.reduce((s, m) => s + m.bid_inr, 0);
        if (sumBid > 0) grossBid = sumBid;
      }
    }

    const payoutInr = Math.round(grossBid * pubShareFactor * 100) / 100;

    const { rows } = await db.query(
      `INSERT INTO offers
        (title, description, category, step_type, image_url, tracking_url,
         advertiser_bid_inr, payout_inr, admin_margin_pct, est_minutes, milestones_json, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'live')
       RETURNING *`,
      [
        String(title).trim(),
        String(description || '').trim(),
        String(category || 'Apps').trim(),
        String(step_type || 'single').trim(),
        String(image_url || '').trim(),
        String(tracking_url || '').trim(),
        grossBid,
        payoutInr,
        marginPct,
        Math.max(1, Number(est_minutes || 5)),
        JSON.stringify(cleanMilestones)
      ]
    );
    res.json({ ok: true, offer: rows[0] });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Admin: Delete an offer from Neon PostgreSQL
app.delete('/api/admin/offers/:id', async (req, res) => {
  try {
    await db.query(`DELETE FROM offers WHERE id = $1`, [req.params.id]);
    res.json({ ok: true });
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

    // Auto-deduct wallet & enforce daily cap if offer_id is passed
    const offerId = Number(payload.offer_id || 0);
    if (offerId > 0) {
      const oRes = await db.query(`SELECT * FROM offers WHERE id = $1 LIMIT 1`, [offerId]).catch(() => ({ rows: [] }));
      if (oRes.rows.length) {
        const off = oRes.rows[0];
        const bid = Number(off.advertiser_bid_inr || 0);
        const cap = Number(off.daily_cap_inr || 0);
        const advEm = String(off.advertiser_email || '').toLowerCase().trim();

        // Update daily spend
        const newSpent = Number(off.spent_today_inr || 0) + bid;
        let newStatus = off.status;
        let reason = off.pause_reason || '';

        if (cap > 0 && newSpent >= cap) {
          newStatus = 'paused';
          reason = 'daily_cap';
        }

        if (advEm && bid > 0) {
          const wRes = await db.query(
            `UPDATE advertiser_wallets
             SET balance_inr = GREATEST(0, balance_inr - $2),
                 total_spent_inr = total_spent_inr + $2,
                 updated_at = NOW()
             WHERE advertiser_email = $1
             RETURNING balance_inr`,
            [advEm, bid]
          ).catch(() => ({ rows: [] }));

          if (wRes.rows.length && Number(wRes.rows[0].balance_inr) < bid) {
            newStatus = 'paused';
            reason = 'low_balance';
          }
        }

        await db.query(
          `UPDATE offers SET spent_today_inr = $1, status = $2, pause_reason = $3 WHERE id = $4`,
          [newSpent, newStatus, reason, offerId]
        ).catch(() => {});
      }
    }

    res.status(200).json({ ok: true, received: payload });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});


// ============================================================
// 3. APP SETTINGS & DYNAMIC CURRENCY CONFIG (Neon PostgreSQL)
// ============================================================

// Ensure table exists (safe to run automatically)
db.query(`
  CREATE TABLE IF NOT EXISTS app_settings (
    app_id VARCHAR(120) PRIMARY KEY,
    app_name VARCHAR(160) DEFAULT '',
    currency_singular VARCHAR(80) DEFAULT 'Coin',
    currency_plural VARCHAR(80) DEFAULT 'Coins',
    exchange_rate NUMERIC(12, 4) DEFAULT 1,
    postback_url TEXT DEFAULT '',
    theme_color VARCHAR(32) DEFAULT '#00D2B8',
    updated_at TIMESTAMPTZ DEFAULT NOW()
  )
`).catch(() => {});

// Save / Update Developer App Settings (Currency & Exchange Rate)
app.post('/api/developer/app-settings', async (req, res) => {
  try {
    const {
      app_id, app_name, currency_singular, currency_plural,
      exchange_rate, postback_url, theme_color
    } = req.body || {};

    if (!app_id) return res.status(400).json({ error: 'app_id is required' });
    const rate = Math.max(0.01, Number(exchange_rate || 1));

    const { rows } = await db.query(
      `INSERT INTO app_settings (app_id, app_name, currency_singular, currency_plural, exchange_rate, postback_url, theme_color, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,NOW())
       ON CONFLICT (app_id) DO UPDATE SET
         app_name = EXCLUDED.app_name,
         currency_singular = EXCLUDED.currency_singular,
         currency_plural = EXCLUDED.currency_plural,
         exchange_rate = EXCLUDED.exchange_rate,
         postback_url = EXCLUDED.postback_url,
         theme_color = EXCLUDED.theme_color,
         updated_at = NOW()
       RETURNING *`,
      [
        String(app_id).trim(),
        String(app_name || '').trim(),
        String(currency_singular || 'Coin').trim(),
        String(currency_plural || 'Coins').trim(),
        rate,
        String(postback_url || '').trim(),
        String(theme_color || '#00D2B8').trim()
      ]
    );
    res.json({ ok: true, settings: rows[0] });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Public Wall Config (fetch currency name & exchange rate by ?app=APP_ID)
app.get('/api/wall/config', async (req, res) => {
  const appId = String(req.query.app || '').trim();
  const fallback = {
    app_id: appId || 'default',
    currency_singular: 'Coin',
    currency_plural: 'Coins',
    exchange_rate: 1,
    theme_color: '#00D2B8'
  };
  if (!appId) return res.json({ ok: true, config: fallback });
  try {
    const { rows } = await db.query(
      `SELECT app_id, app_name, currency_singular, currency_plural, exchange_rate, theme_color
       FROM app_settings WHERE app_id = $1 LIMIT 1`,
      [appId]
    );
    if (!rows.length) return res.json({ ok: true, config: fallback });
    res.json({
      ok: true,
      config: {
        ...rows[0],
        exchange_rate: Number(rows[0].exchange_rate || 1)
      }
    });
  } catch (e) {
    res.json({ ok: true, config: fallback });
  }
});


// ============================================================
// 4. ADVERTISER WALLETS, CAMPAIGNS & ADMIN MANAGEMENT (Neon DB)
// ============================================================

// Auto-create tables for advertiser wallets & pending campaigns
db.query(`
  CREATE TABLE IF NOT EXISTS advertiser_wallets (
    advertiser_email VARCHAR(180) PRIMARY KEY,
    balance_inr NUMERIC(12, 2) DEFAULT 0,
    total_spent_inr NUMERIC(12, 2) DEFAULT 0,
    updated_at TIMESTAMPTZ DEFAULT NOW()
  )
`).catch(() => {});

db.query(`
  CREATE TABLE IF NOT EXISTS advertiser_campaigns (
    id SERIAL PRIMARY KEY,
    advertiser_email VARCHAR(180) NOT NULL,
    title VARCHAR(200) NOT NULL,
    tracking_url TEXT NOT NULL,
    category VARCHAR(60) DEFAULT 'Games',
    step_type VARCHAR(30) DEFAULT 'single',
    bid_inr NUMERIC(12, 2) NOT NULL DEFAULT 0,
    daily_cap_inr NUMERIC(12, 2) DEFAULT 500,
    description TEXT DEFAULT '',
    milestones_json JSONB DEFAULT '[]'::jsonb,
    status VARCHAR(30) DEFAULT 'pending',
    created_at TIMESTAMPTZ DEFAULT NOW()
  )
`).catch(() => {});

// Get advertiser wallet balance & campaigns
app.get('/api/advertiser/wallet', async (req, res) => {
  const email = String(req.query.email || '').toLowerCase().trim();
  if (!email) return res.json({ ok: true, balance_inr: 0, total_spent_inr: 0 });
  try {
    const { rows } = await db.query(
      `SELECT advertiser_email, balance_inr, total_spent_inr, updated_at
       FROM advertiser_wallets WHERE advertiser_email = $1 LIMIT 1`,
      [email]
    );
    if (!rows.length) {
      return res.json({ ok: true, advertiser_email: email, balance_inr: 0, total_spent_inr: 0 });
    }
    res.json({
      ok: true,
      advertiser_email: rows[0].advertiser_email,
      balance_inr: Number(rows[0].balance_inr || 0),
      total_spent_inr: Number(rows[0].total_spent_inr || 0),
      updated_at: rows[0].updated_at
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// Advertiser: Submit a new campaign (saved as pending for Admin approval)
app.post('/api/advertiser/campaigns', async (req, res) => {
  try {
    const {
      advertiser_email, title, tracking_url, category, step_type,
      bid_inr, daily_cap_inr, description, milestones
    } = req.body || {};

    if (!advertiser_email || !title || !tracking_url) {
      return res.status(400).json({ error: 'advertiser_email, title and tracking_url are required.' });
    }
    const cleanEmail = String(advertiser_email).toLowerCase().trim();
    const { rows } = await db.query(
      `INSERT INTO advertiser_campaigns
        (advertiser_email, title, tracking_url, category, step_type, bid_inr, daily_cap_inr, description, milestones_json, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'pending')
       RETURNING *`,
      [
        cleanEmail,
        String(title).trim(),
        String(tracking_url).trim(),
        String(category || 'Games').trim(),
        String(step_type || 'single').trim(),
        Math.max(0, Number(bid_inr || 0)),
        Math.max(50, Number(daily_cap_inr || 500)),
        String(description || '').trim(),
        JSON.stringify(Array.isArray(milestones) ? milestones : [])
      ]
    );
    res.json({ ok: true, campaign: rows[0] });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// Advertiser: List own campaigns
app.get('/api/advertiser/campaigns', async (req, res) => {
  const email = String(req.query.email || '').toLowerCase().trim();
  try {
    const { rows } = email
      ? await db.query(`SELECT * FROM advertiser_campaigns WHERE advertiser_email = $1 ORDER BY id DESC`, [email])
      : await db.query(`SELECT * FROM advertiser_campaigns ORDER BY id DESC LIMIT 100`);
    res.json({ ok: true, campaigns: rows });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// Admin: Get all advertiser wallets + campaigns summary
app.get('/api/admin/advertisers', async (req, res) => {
  try {
    const apps = await db.query(
      `SELECT id, name, studio_or_brand, email, app_or_site_url, status, created_at
       FROM applications WHERE role = 'advertiser' ORDER BY created_at DESC`
    ).catch(() => ({ rows: [] }));

    const wallets = await db.query(`SELECT * FROM advertiser_wallets`).catch(() => ({ rows: [] }));
    const campaigns = await db.query(`SELECT * FROM advertiser_campaigns ORDER BY id DESC`).catch(() => ({ rows: [] }));

    const wMap = {};
    for (const w of wallets.rows) wMap[w.advertiser_email] = w;

    const list = apps.rows.map(a => {
      const em = String(a.email || '').toLowerCase().trim();
      const w = wMap[em] || { balance_inr: 0, total_spent_inr: 0 };
      const cList = campaigns.rows.filter(c => String(c.advertiser_email || '').toLowerCase() === em);
      return {
        ...a,
        balance_inr: Number(w.balance_inr || 0),
        total_spent_inr: Number(w.total_spent_inr || 0),
        campaigns_count: cList.length,
        pending_count: cList.filter(c => c.status === 'pending').length
      };
    });

    res.json({ ok: true, advertisers: list, campaigns: campaigns.rows });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// Admin: Add or set prepaid funds (INR) in an advertiser's wallet
app.post('/api/admin/advertiser-funds', async (req, res) => {
  try {
    const { email, amount_inr } = req.body || {};
    const cleanEmail = String(email || '').toLowerCase().trim();
    const amt = Number(amount_inr || 0);
    if (!cleanEmail || isNaN(amt) || amt === 0) {
      return res.status(400).json({ error: 'Valid email and non-zero amount_inr are required.' });
    }
    const { rows } = await db.query(
      `INSERT INTO advertiser_wallets (advertiser_email, balance_inr, updated_at)
       VALUES ($1, GREATEST(0, $2), NOW())
       ON CONFLICT (advertiser_email) DO UPDATE SET
         balance_inr = GREATEST(0, advertiser_wallets.balance_inr + $2),
         updated_at = NOW()
       RETURNING *`,
      [cleanEmail, amt]
    );
    res.json({ ok: true, wallet: rows[0] });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// Admin: Approve advertiser campaign -> automatically push live to `offers` table
app.post('/api/admin/campaigns/:id/approve', async (req, res) => {
  try {
    const cid = req.params.id;
    const marginPct = Math.min(85, Math.max(0, Number(req.body?.admin_margin_pct ?? 50)));
    const { rows } = await db.query(`SELECT * FROM advertiser_campaigns WHERE id = $1 LIMIT 1`, [cid]);
    if (!rows.length) return res.status(404).json({ error: 'Campaign not found' });

    const c = rows[0];
    const pubShareFactor = (100 - marginPct) / 100;
    const grossBid = Number(c.bid_inr || 0);
    const payoutInr = Math.round(grossBid * pubShareFactor * 100) / 100;
    const rawMs = Array.isArray(c.milestones_json) ? c.milestones_json : [];
    const cleanMs = rawMs.map(m => ({
      title: String(m.title || '').trim(),
      bid_inr: Number(m.bid_inr || 0),
      reward_inr: Math.round(Number(m.bid_inr || 0) * pubShareFactor * 100) / 100
    })).filter(m => m.title);

    await db.query(
      `INSERT INTO offers
        (title, description, category, step_type, image_url, tracking_url,
         advertiser_bid_inr, payout_inr, admin_margin_pct, est_minutes, milestones_json,
         advertiser_email, daily_cap_inr, spent_today_inr, last_reset_date, status)
       VALUES ($1,$2,$3,$4,'',$5,$6,$7,$8,10,$9,$10,$11,0,CURRENT_DATE,'live')`,
      [
        c.title, c.description || '', c.category || 'Games', c.step_type || 'single',
        c.tracking_url, grossBid, payoutInr, marginPct, JSON.stringify(cleanMs),
        String(c.advertiser_email || '').toLowerCase().trim(),
        Number(c.daily_cap_inr || 0)
      ]
    );

    const upd = await db.query(
      `UPDATE advertiser_campaigns SET status = 'approved' WHERE id = $1 RETURNING *`,
      [cid]
    );
    res.json({ ok: true, campaign: upd.rows[0] });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// Admin: Reject advertiser campaign
app.post('/api/admin/campaigns/:id/reject', async (req, res) => {
  try {
    const { rows } = await db.query(
      `UPDATE advertiser_campaigns SET status = 'rejected' WHERE id = $1 RETURNING *`,
      [req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Campaign not found' });
    res.json({ ok: true, campaign: rows[0] });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// Clean route fallbacks
app.get('/wall', (req, res) => res.sendFile(path.join(__dirname, 'public/wall/index.html')));
app.get('/developer', (req, res) => res.sendFile(path.join(__dirname, 'public/developer/index.html')));
app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'public/admin/index.html')));
app.get('/advertiser', (req, res) => res.sendFile(path.join(__dirname, 'public/advertiser/index.html')));

app.listen(PORT, () => {
  console.log(`Drexi 10 Offerwall server running on port ${PORT}`);
});
