import test from 'node:test';
import assert from 'node:assert/strict';
import { isPrivateIp } from '../src/input/normalizeInput.js';

test('IPv4 SSRF guard accepts public 192.0.x addresses outside reserved blocks', () => {
  assert.equal(isPrivateIp('192.0.66.108'), false);
  assert.equal(isPrivateIp('192.0.10.20'), false);
});

test('IPv6 SSRF guard blocks bracketed, mapped, unique-local, and link-local addresses', () => {
  for (const address of [
    '[::1]',
    '::ffff:127.0.0.1',
    '::ffff:0a00:0001',
    'fc00::1',
    'fd12:3456::1',
    'fe90::1',
  ]) {
    assert.equal(isPrivateIp(address), true, address);
  }
  assert.equal(isPrivateIp('2606:4700:4700::1111'), false);
});

test('IPv4 SSRF guard blocks private and documentation ranges precisely', () => {
  for (const address of [
    '10.0.0.1',
    '127.0.0.1',
    '172.16.0.1',
    '192.168.1.1',
    '100.64.0.1',
    '192.0.0.8',
    '192.0.2.1',
    '198.51.100.1',
    '203.0.113.1',
  ]) {
    assert.equal(isPrivateIp(address), true, address);
  }
});
