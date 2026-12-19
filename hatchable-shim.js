import pg from 'pg';

const { Pool } = pg;

export const db = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL ? { rejectUnauthorized: false } : false,
});

// Hatchable auth shim (self-hosting)
export const auth = {
  async getUser(req) {
    return req.user || null;
  },
  async requireUser(req) {
    return req.user || null;
  },
  async requireAdmin(req) {
    return req.user || null;
  },
};
