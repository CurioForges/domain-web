import test from 'node:test';
import assert from 'node:assert/strict';
import {KernelObservation} from '../kernel-observation.mjs';

function setup({logs = [], total = 0, has_more = false, next_before_id = null} = {}) {
  const calls = [];
  const domain = {
    onLog: () => {},
    queryLogs: async query => { calls.push(query); return { logs, total, has_more, next_before_id }; },
    queryProgress: async () => ({ progress: [] }),
    request: async () => ({ data: {} }),
  };
  return { observation: new KernelObservation(domain), calls };
}

const params = query => new URLSearchParams(query);

test('history forwards every kernel-supported filter as snake_case', async () => {
  const { observation, calls } = setup();
  await observation.history(params('limit=50&level=info&layer=ENGINES&component=Whisper&phase=infer:start:a&source_domain=engines&since_ts=1700000000.5&before_id=42'));
  assert.deepEqual(calls[0], {
    limit: 50,
    before_id: 42,
    level: 'info',
    layer: 'ENGINES',
    component: 'Whisper',
    phase: 'infer:start:a',
    source_domain: 'engines',
    since_ts: 1700000000.5,
  });
});

test('history omits absent filters and echoes the applied set', async () => {
  const { observation, calls } = setup();
  const result = await observation.history(params('level=ERROR'));
  assert.deepEqual(calls[0], { limit: 200, level: 'ERROR' });
  assert.deepEqual(result.meta.filters, { level: 'ERROR' });
});

test('history forwards the keyword filter and rejects oversized keywords', async () => {
  const { observation, calls } = setup();
  const result = await observation.history(params('keyword=%E8%B6%85%E6%97%B6&level=INFO'));
  assert.deepEqual(calls[0], { limit: 200, level: 'INFO', keyword: '超时' });
  assert.deepEqual(result.meta.filters, { level: 'INFO', keyword: '超时' });
  await assert.rejects(observation.history(params('keyword=' + 'x'.repeat(201))), error => error.httpStatus === 400);
});

test('history rejects unknown parameters instead of silently ignoring them', async () => {
  const { observation } = setup();
  await assert.rejects(observation.history(params('bogus=abc')), error => error.httpStatus === 400);
  await assert.rejects(observation.history(params('query=boom')), error => error.httpStatus === 400);
});

test('history validates filter values', async () => {
  const { observation } = setup();
  await assert.rejects(observation.history(params('level=%20')), error => error.httpStatus === 400);
  await assert.rejects(observation.history(params('since_ts=-1')), error => error.httpStatus === 400);
  await assert.rejects(observation.history(params('limit=2001')), error => error.httpStatus === 400);
  await assert.rejects(observation.history(params('before_id=0')), error => error.httpStatus === 400);
});


test('removed relation selectors are not accepted or forwarded',async()=>{
 const {observation,calls}=setup();
 await assert.rejects(observation.history(params('message_id=a&relation=subtree')),e=>e.httpStatus===400);
 await assert.rejects(observation.history(params('relation_cursor=opaque')),e=>e.httpStatus===400);
 assert.deepEqual(calls,[]);
});

test('ordinary history retains the raw causal fields without another query',async()=>{
 const raw={id:7,causal:{event:'log',group_id:'k:7',parent_group_id:'k:3',period_id:'p',source_message_id:'sender'}};
 const {observation,calls}=setup({logs:[raw]});
 const page=await observation.history(params('before_id=8'));
 assert.deepEqual(page.logs,[raw]);assert.deepEqual(calls,[{limit:200,before_id:8}]);
});
