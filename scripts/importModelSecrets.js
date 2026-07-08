#!/usr/bin/env node
import { existsSync, readFileSync, chmodSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { initModelSecretDb, resolveSecretDbPath, upsertProviderSecret, listProviderSecretIds } from '../src/models/modelSecretStore.js';

function parseArgs(argv) {
  const args = {
    source: join(homedir(), '.pi', 'agent', 'models.json'),
    db: process.env.GTA_MODEL_SECRET_DB || '.local/model-secrets.sqlite',
  };
  for (let index = 0; index < argv.length; index += 1) {
    const item = argv[index];
    if (item === '--source') args.source = argv[++index];
    else if (item === '--db') args.db = argv[++index];
    else if (item === '--help' || item === '-h') args.help = true;
  }
  return args;
}

function printHelp() {
  console.log(`Import provider API keys into local SQLite secret DB.\n\nUsage:\n  node scripts/importModelSecrets.js [--source ~/.pi/agent/models.json] [--db .local/model-secrets.sqlite]\n\nNo API key is printed. Existing provider rows are updated.`);
}

const args = parseArgs(process.argv.slice(2));
if (args.help) {
  printHelp();
  process.exit(0);
}

const sourcePath = args.source.replace(/^~(?=$|\/)/, homedir());
if (!existsSync(sourcePath)) throw new Error(`source models file not found: ${sourcePath}`);
const dbPath = resolveSecretDbPath({ cwd: process.cwd(), modelSecretDbPath: args.db }, {});
const payload = JSON.parse(readFileSync(sourcePath, 'utf8'));
const providers = payload.providers || {};

initModelSecretDb(dbPath).close();
let imported = 0;
for (const [providerId, provider] of Object.entries(providers)) {
  if (!provider.apiKey) continue;
  upsertProviderSecret(dbPath, {
    providerId,
    apiKey: provider.apiKey,
    baseUrl: provider.baseUrl,
    api: provider.api,
  });
  imported += 1;
}
try { chmodSync(dbPath, 0o600); } catch {}
const rows = listProviderSecretIds(dbPath);
console.log(JSON.stringify({
  dbPath: resolve(dbPath),
  importedProviders: imported,
  providerIds: rows.map((row) => row.providerId),
}, null, 2));
