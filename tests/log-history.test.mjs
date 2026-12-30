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


test('causal relation returns authoritative page and opaque continuation without querying progress',async()=>{
 const pages={nodes:[{message_id:'a',attribution:'root',lifecycle:{status:'completed'}}],has_more:true,next_relation_cursor:'opaque+=',evidence_incomplete:true,records_missed:2};
 const calls=[];
 const observation=new KernelObservation({onLog(){},queryLogs:async q=>{calls.push(q);return pages;},queryProgress(){throw Error('not a progress query');}});
 const actual=await observation.history(params('message_id=a&relation=subtree&relation_cursor=opaque%2B%3D&limit=5'));
 assert.deepEqual(calls,[{limit:5,message_id:'a',relation:'subtree',relation_cursor:'opaque+='}]);
 assert.deepEqual(actual,pages);
});

test('causal timeline preserves periods, query selectors and missing evidence',async()=>{
 const page={logs:[{id:7,causal:{message_id:'a',event:'period_start',period_instance:12}}],period_ends_unknown:[{message_id:'a',period_instance:12}],records_missed:1,coverage:'observed',has_more:false};
 const calls=[];
 const observation=new KernelObservation({onLog(){},queryLogs:async q=>{calls.push(q);return page;},queryProgress(){throw Error('not a progress query');}});
 assert.deepEqual(await observation.history(params('message_id=a&period_instance=12&before_id=8&source_generation=2')),page);
 assert.deepEqual(calls,[{limit:200,before_id:8,message_id:'a',period_instance:12,source_generation:2}]);
});
