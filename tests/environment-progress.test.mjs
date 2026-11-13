import test from 'node:test';
import assert from 'node:assert/strict';
import {EnvironmentProgress, validateEnvironmentProgress} from '../environment-progress.mjs';

const owner = (instance_id, status = 'Active') => ({domain_id: 'engines', status, instance_id});
const progress = (data = {}) => ({data: {
  needed: ['hf4-media', 'speech'], missing: ['speech'], total: 2, ready: 1,
  current: 'speech', stage: 'building', failed: [], skipped: ['fara'],
  mode: 'auto', log: 'speech building: + torch==2.7.1', updated_at: 1700000000,
  ...data,
}});

function setup() {
  const published = [];
  const environment = new EnvironmentProgress({}, {onPublish: snapshot => published.push(snapshot)});
  return {environment, published};
}

test('引擎推送即成为界面快照', async () => {
  const {environment, published} = setup();
  environment.onDomainStates([owner(7)]);
  const result = environment.accept(progress());
  assert.equal(result.accepted, true);
  assert.equal(result.stage, 'building');
  assert.equal(result.ready, 1);
  assert.equal(published.length, 1, '推送应该直接转发给 SSE');
  const view = await environment.view();
  assert.equal(view.source, 'engines');
  assert.deepEqual(view.environments.needed, ['hf4-media', 'speech']);
  assert.equal(view.environments.current, 'speech');
});

test('没有推送时回落到账本就绪数，不猜总数', async () => {
  const environment = new EnvironmentProgress({}, {readLedger: async () => ({ready: 2})});
  environment.onDomainStates([owner(7)]);
  const view = await environment.view();
  assert.equal(view.source, 'ledger');
  assert.equal(view.ledger_ready, 2);
  assert.equal(view.environments, null);
  assert.match(view.error, /等待引擎域推送环境进度/);
});

test('账本读不出来时回落也是空的，不抛错', async () => {
  const environment = new EnvironmentProgress({}, {readLedger: async () => { throw new Error('missing'); }});
  const view = await environment.view();
  assert.equal(view.source, 'ledger');
  assert.equal(view.ledger_ready, null);
});

test('引擎域下线后丢弃快照，避免把上一代进度当本次状态', async () => {
  const {environment} = setup();
  environment.onDomainStates([owner(7)]);
  environment.accept(progress());
  environment.onDomainStates([owner(7, 'Stopped')]);
  const view = await environment.view();
  assert.equal(view.source, 'ledger');
  assert.match(view.error, /引擎域当前未运行/);
});

test('引擎域重新上线仍要等新推送', async () => {
  const {environment} = setup();
  environment.onDomainStates([owner(7)]);
  environment.accept(progress());
  environment.onDomainStates([owner(7, 'Stopped')]);
  environment.onDomainStates([owner(8)]);
  assert.equal((await environment.view()).source, 'ledger');
  environment.accept(progress({missing: [], ready: 2, stage: 'done'}));
  const view = await environment.view();
  assert.equal(view.source, 'engines');
  assert.equal(view.environments.stage, 'done');
});

test('缺失字段按缺失数推导，不给界面 NaN', () => {
  const snapshot = validateEnvironmentProgress({needed: ['a', 'b'], missing: ['b']});
  assert.equal(snapshot.total, 2);
  assert.equal(snapshot.ready, 1);
  assert.equal(snapshot.stage, 'pending');
  assert.equal(snapshot.current, null);
  assert.equal(snapshot.mode, 'auto');
});

test('非法进度直接拒绝，不污染界面状态', () => {
  const {environment} = setup();
  for (const bad of [null, [], 'x', {needed: 'hf4-media'}]) {
    assert.throws(() => environment.accept({data: bad}));
  }
  assert.equal(environment.snapshot, null);
});

test('未知 stage 归一化，长日志截断', () => {
  const snapshot = validateEnvironmentProgress({needed: [], stage: 'weird', log: 'x'.repeat(900)});
  assert.equal(snapshot.stage, 'idle');
  assert.equal(snapshot.log.length, 500);
});
