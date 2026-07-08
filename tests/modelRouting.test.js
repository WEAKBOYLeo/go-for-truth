import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadModelRouting, resolveRoute, buildV3ParticipantsFromRouting, describeLoadedRouting } from '../src/models/modelRouting.js';
import { upsertProviderSecret } from '../src/models/modelSecretStore.js';

async function createRoutingFixture() {
  const cwd = await mkdtemp(join(tmpdir(), 'gta-routing-'));
  const secretDbPath = join(cwd, 'model-secrets.sqlite');
  const routingPath = join(cwd, 'model-routing.json');
  await mkdir(cwd, { recursive: true });
  upsertProviderSecret(secretDbPath, {
    providerId: 'deepseek',
    apiKey: 'secret-key-must-not-leak',
    baseUrl: 'https://api.deepseek.com',
    api: 'openai-completions',
  });
  await writeFile(routingPath, JSON.stringify({
    secretDatabase: secretDbPath,
    providers: {
      deepseek: {
        baseUrl: 'https://api.deepseek.com',
        api: 'openai-completions',
        models: [{ id: 'deepseek-v4-flash', api: 'openai-completions', maxTokens: 1234 }],
      },
    },
    defaultRoute: 'deepseek/deepseek-v4-flash',
    roles: { verifier_a: 'deepseek/deepseek-v4-flash', v3_juror: 'deepseek/deepseek-v4-flash' },
    v3Participants: [
      { label: 'judge_a', route: 'deepseek/deepseek-v4-flash', realIdentity: false },
      { label: 'judge_b', route: 'deepseek/deepseek-v4-flash', realIdentity: false },
      { label: 'judge_c', route: 'deepseek/deepseek-v4-flash', realIdentity: false },
    ],
  }), 'utf8');
  return { cwd, routingPath };
}

test('model routing resolves roles from project config and sanitizes report description', async () => {
  const { cwd, routingPath } = await createRoutingFixture();
  const warnings = [];
  const loaded = loadModelRouting({ cwd, modelRoutingPath: routingPath }, warnings);
  const route = resolveRoute(loaded, 'verifier_a');
  assert.equal(route.providerId, 'deepseek');
  assert.equal(route.modelId, 'deepseek-v4-flash');
  assert.equal(route.provider.apiKey, 'secret-key-must-not-leak');

  const participants = buildV3ParticipantsFromRouting({ cwd, modelRoutingPath: routingPath }, warnings);
  assert.equal(participants.length, 3);
  assert.equal(participants.every((item) => item.model === 'deepseek/deepseek-v4-flash'), true);

  const description = describeLoadedRouting(loaded);
  assert.equal(JSON.stringify(description).includes('secret-key-must-not-leak'), false);
  assert.equal(description.secretDbPath.endsWith('model-secrets.sqlite'), true);
  assert.equal(description.roles.verifier_a.providerId, 'deepseek');
  await rm(cwd, { recursive: true, force: true });
});
