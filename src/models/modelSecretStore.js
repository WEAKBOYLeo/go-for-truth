import { existsSync, mkdirSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { homedir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';

export function resolveSecretDbPath(config = {}, routing = {}) {
  const configured = config.modelSecretDbPath || routing.secretDatabase || process.env.GTA_MODEL_SECRET_DB || '.local/model-secrets.sqlite';
  const expanded = String(configured).replace(/^~(?=$|\/)/, homedir());
  return isAbsolute(expanded) ? expanded : resolve(config.cwd || process.cwd(), expanded);
}

export function initModelSecretDb(dbPath) {
  mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE IF NOT EXISTS provider_secrets (
      provider_id TEXT PRIMARY KEY,
      api_key TEXT NOT NULL,
      base_url TEXT,
      api TEXT,
      updated_at TEXT NOT NULL
    );
  `);
  return db;
}

export function upsertProviderSecret(dbPath, { providerId, apiKey, baseUrl, api }) {
  if (!providerId || !apiKey) throw new Error('providerId and apiKey are required.');
  const db = initModelSecretDb(dbPath);
  try {
    db.prepare(`
      INSERT INTO provider_secrets(provider_id, api_key, base_url, api, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(provider_id) DO UPDATE SET
        api_key = excluded.api_key,
        base_url = excluded.base_url,
        api = excluded.api,
        updated_at = excluded.updated_at
    `).run(providerId, apiKey, baseUrl || null, api || null, new Date().toISOString());
  } finally {
    db.close();
  }
}

export function getProviderSecret(dbPath, providerId) {
  if (!existsSync(dbPath)) return null;
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return db.prepare('SELECT provider_id AS providerId, api_key AS apiKey, base_url AS baseUrl, api, updated_at AS updatedAt FROM provider_secrets WHERE provider_id = ?')
      .get(providerId) || null;
  } finally {
    db.close();
  }
}

export function listProviderSecretIds(dbPath) {
  if (!existsSync(dbPath)) return [];
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return db.prepare('SELECT provider_id AS providerId, updated_at AS updatedAt FROM provider_secrets ORDER BY provider_id').all();
  } finally {
    db.close();
  }
}
