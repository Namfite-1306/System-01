import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../server.mjs';
import { Store } from '../lib/store.mjs';

test('Malformed Origin, Host and URI return useful 4xx errors', async (t) => {
  const store = new Store({ path: ':memory:' });
  t.after(() => store.close());
  const { server } = await createServer({ store, skipInitialize: true });
  const request = async (headers, url = '/api/health') => {
    const response = {
      setHeader() {},
      writeHead(status) {
        this.status = status;
      },
      end(body) {
        this.body = JSON.parse(body);
      },
    };
    await server.listeners('request')[0]({ url, method: 'GET', headers }, response);
    return response;
  };
  for (const origin of ['null', 'garbage', 'file://localhost']) {
    const result = await request({ host: 'localhost', origin });
    assert.equal(result.status, 403);
    assert.equal(result.body.error, 'Origin không được phép');
  }
  for (const host of [undefined, '[', 'localhost/bad', 'localhost@evil.test']) {
    const result = await request({ ...(host ? { host } : {}) });
    assert.equal(result.status, 400);
  }
  assert.equal((await request({ host: 'localhost' }, '/broken%xy')).status, 400);
  assert.equal((await request({ host: 'localhost' })).status, 200);
});
