import assert from 'node:assert/strict';
import test from 'node:test';
import { deploymentLink } from '../apps/web/src/railway-setup';
const official = 'https://watchsesh.com';
const code = 'fixtureOnly';
test('the Railway handoff only opens from Host on the official site, with a reviewed code', () => {
  assert.equal(deploymentLink(official, '/host', ''), undefined);
  for (const path of ['/host', '/host/']) {
    assert.equal(deploymentLink(official, path), 'https://railway.com/new/template/NZHDGX');
    const target = deploymentLink(official, path, code);
    assert.equal(target, 'https://railway.com/new/template/fixtureOnly');
    assert.equal(new URL(target).search, '');
    assert.equal(new URL(target).hash, '');
  }
});
test('guests, independent sites and invalid settings never start a deployment', () => {
  for (const path of ['/', '/join', '/install', '/owner', '/host/setup']) {
    assert.equal(deploymentLink(official, path), undefined);
  }
  for (const origin of [
    'https://movie-night.example',
    'https://movie-night.up.railway.app',
    'https://www.watchsesh.com',
  ]) {
    assert.equal(deploymentLink(origin, '/host'), undefined);
  }
  for (const bad of ['', ' ', '#room=test', 'a/b/c/d', 'text?example', 'https://example.org/']) {
    assert.equal(deploymentLink(official, '/host', bad), undefined);
  }
});
