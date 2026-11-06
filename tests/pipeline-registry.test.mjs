import test from 'node:test';
import assert from 'node:assert/strict';
import {PipelineRegistry} from '../pipeline-registry.mjs';

const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const owner = (instance_id, status = 'Active') => ({domain_id: 'pipelines', status, instance_id});
const declaration = (owner_epoch, revision = 1) => ({data: {owner_epoch, revision, pipelines: [{id: 'video_translate'}]}});

function setup() {
  const calls = [];
  const domain = {
    request: async (target, type, params, data) => {
      calls.push({target, type, data});
      return {data: {}};
    },
  };
  return {registry: new PipelineRegistry(domain), calls};
}

test('ready only after the owner is active and its declaration matches the kernel instance', async () => {
  const {registry, calls} = setup();
  let view = await registry.view();
  assert.equal(view.pipeline_registry.ready, false);
  assert.equal(view.pipeline_registry.owner_active, false);
  assert.equal(view.pipeline_registry.error, '管线域当前未运行');

  registry.onDomainStates([owner(7)]);
  await tick();
  view = await registry.view();
  assert.equal(view.pipeline_registry.owner_active, true);
  assert.equal(view.pipeline_registry.ready, false);
  assert.equal(calls.length, 1, '缺声明时应请求一次重放');
  assert.equal(calls[0].target, 'pipelines.consumer_ready');
  assert.deepEqual(calls[0].data, {consumer_epoch: '7'});

  registry.accept(declaration('7'));
  view = await registry.view();
  assert.equal(view.pipeline_registry.ready, true);
  assert.equal(view.pipelines.length, 1);
});

test('one replay request per epoch, and a new instance invalidates the declaration', async () => {
  const {registry, calls} = setup();
  registry.accept(declaration('7'));
  registry.onDomainStates([owner(7)]);
  registry.onDomainStates([owner(7)]);
  await tick();
  assert.equal(calls.length, 0, '已有匹配声明时不应请求重放');

  registry.onDomainStates([owner(8)]);
  registry.onDomainStates([owner(8)]);
  await tick();
  assert.equal(calls.length, 1, '同一代际只请求一次');
  assert.deepEqual(calls[0].data, {consumer_epoch: '8'});
  const view = await registry.view();
  assert.equal(view.pipeline_registry.ready, false, '旧代际声明必须失效');
  assert.equal(view.pipelines.length, 0);
});

test('a stopped owner clears readiness without sending any message', async () => {
  const {registry, calls} = setup();
  registry.accept(declaration('7'));
  registry.onDomainStates([owner(7)]);
  registry.onDomainStates([owner(7, 'Stopped')]);
  await tick();
  const view = await registry.view();
  assert.equal(view.pipeline_registry.owner_active, false);
  assert.equal(view.pipeline_registry.ready, false);
  assert.equal(calls.length, 0);
});

test('a declaration from an older epoch is rejected as stale', () => {
  const {registry} = setup();
  registry.accept(declaration('9'));
  const result = registry.accept(declaration('8', 5));
  assert.equal(result.accepted, false);
  assert.equal(result.reason, 'stale_owner_epoch');
});

test('resends the replay when the declaration belongs to an older epoch', async () => {
  const requests = [];
  const registry = new PipelineRegistry({ request: async (target, type, params, data) => { requests.push([target, data]); } });
  registry.accept({ data: { owner_epoch: '7', revision: 2, pipelines: [{ id: 'video_translate' }] } });
  registry.onDomainStates([{ domain_id: 'pipelines', status: 'active', instance_id: 12 }]);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(requests.length, 1, '旧代际的声明不能让重放请求被永久跳过');
});
