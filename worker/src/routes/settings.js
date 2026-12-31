// ═══════════════════════════════════════════════════════════════
// Settings Routes — User preferences & configuration
// ═══════════════════════════════════════════════════════════════
import { Hono } from 'hono';

export const settingsRouter = new Hono();

const ALLOWED_SETTINGS_KEYS = new Set([
  'notifications_enabled',
  'quiet_hours_start',
  'quiet_hours_end',
  'remind_overdue_hours',
  'remind_due_today',
  'remind_due_tomorrow',
  'weekly_digest',
  'weekly_digest_day',
  'theme',
  'timezone',
]);

// ── GET /api/settings — Get all settings ──
settingsRouter.get('/', async (c) => {
  const db = c.env.DB;

  try {
    const { results } = await db.prepare('SELECT key, value FROM settings').all();

    const settings = {};
    for (const row of results) {
      // Auto-parse booleans and numbers
      if (row.value === 'true') settings[row.key] = true;
      else if (row.value === 'false') settings[row.key] = false;
      else if (!isNaN(row.value) && row.value.trim() !== '') settings[row.key] = Number(row.value);
      else settings[row.key] = row.value;
    }

    return c.json({ settings });
  } catch (err) {
    console.error('Failed to fetch settings:', err.message);
    return c.json({ error: 'Failed to fetch settings' }, 500);
  }
});

// ── POST /api/settings — Save settings (batch) ──
settingsRouter.post('/', async (c) => {
  const db = c.env.DB;
  let body;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body' }, 400);
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return c.json({ error: 'Settings object is required' }, 400);
  }

  const entries = Object.entries(body).filter(([key]) => ALLOWED_SETTINGS_KEYS.has(key));
  if (entries.length === 0) {
    return c.json({ error: 'No valid settings keys provided' }, 400);
  }

  try {
    const now = new Date().toISOString();
    const batch = entries.map(([key, value]) =>
      db.prepare(
        `INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)`
      ).bind(key, String(value), now)
    );

    await db.batch(batch);

    return c.json({ success: true, updated: entries.map(([k]) => k) });
  } catch (err) {
    console.error('Failed to save settings:', err.message);
    return c.json({ error: 'Failed to save settings' }, 500);
  }
});

// ── PUT /api/settings/:key — Update a single setting ──
settingsRouter.put('/:key', async (c) => {
  const db = c.env.DB;
  const key = c.req.param('key');
  if (!ALLOWED_SETTINGS_KEYS.has(key)) {
    return c.json({ error: `Unknown setting key: ${key}` }, 400);
  }

  let body;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON request body' }, 400);
  }

  const { value } = body || {};
  if (value === undefined) return c.json({ error: 'Value is required' }, 400);

  try {
    await db.prepare(
      `INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))`
    ).bind(key, String(value)).run();

    return c.json({ success: true, key, value });
  } catch (err) {
    console.error('Failed to update setting:', err.message);
    return c.json({ error: 'Failed to update setting' }, 500);
  }
});
