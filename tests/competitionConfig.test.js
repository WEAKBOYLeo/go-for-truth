import test from 'node:test';
import assert from 'node:assert/strict';
import { assertCompetitionConfig, validateCompetitionConfig } from '../src/config/env.js';

function competitionConfig(overrides = {}) {
  return {
    runtimeProfile: 'competition', competitionMode: true, useMocks: false, modelProvider: 'gonka',
    searchProvider: 'api', tavilyApiKey: 'tvly-test', enableUrlFetch: true,
    gonka: { baseUrl: 'https://api.gonkarouter.io/v1', apiKey: 'gonka-test', defaultModel: 'model-a' },
    ...overrides,
  };
}

test('competition config accepts official Gonka endpoint and real search configuration', () => {
  const result = validateCompetitionConfig(competitionConfig());
  assert.equal(result.competitionReady, true);
  assert.deepEqual(result.reasons, []);
  assert.doesNotThrow(() => assertCompetitionConfig(competitionConfig()));
});

test('competition config rejects non-Gonka endpoint and missing credentials', () => {
  const config = competitionConfig({ tavilyApiKey: '', gonka: { baseUrl: 'https://api.gonkascan.com/v1', apiKey: '', defaultModel: 'model-a' } });
  const result = validateCompetitionConfig(config);
  assert.equal(result.competitionReady, false);
  assert.equal(result.checks.gonkaEndpointConfigured, false);
  assert.equal(result.checks.gonkaApiKeyConfigured, false);
  assert.equal(result.checks.searchConfigured, false);
  assert.throws(() => assertCompetitionConfig(config), (error) => error.code === 'competition_config_invalid' && error.statusCode === 503);
});
