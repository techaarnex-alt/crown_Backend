const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const app = require('../src/app');

test('formula, parameter configuration, and report preview routes reject unauthenticated access', async () => {
  const base = request(app);
  const id = '0123456789abcdef01234567';
  for (const [method, url] of [
    ['get', '/api/v1/formulas'],
    ['post', '/api/v1/formulas/preview'],
    ['patch', '/api/v1/test-catalogue/tests/' + id + '/parameters/primary/result-config'],
    ['patch', '/api/v1/test-catalogue/tests/' + id + '/parameters/primary/configuration-draft'],
    ['get', '/api/v1/test-catalogue/tests/' + id + '/parameters/primary/dependency-candidates'],
    ['patch', '/api/v1/reports/' + id + '/results/calculation-inputs'],
    ['post', '/api/v1/reports/' + id + '/results/preview'],
  ]) {
    const response = await base[method](url);
    assert.equal(response.status, 401, url);
  }
});

test('Swagger publishes the clinical configuration and preview paths', async () => {
  const response = await request(app).get('/api-docs.json');
  assert.equal(response.status, 200);
  assert.ok(response.body.paths['/api/v1/formulas/{id}/restore'].post);
  assert.ok(response.body.paths['/api/v1/reports/{id}/results/preview'].post);
});
