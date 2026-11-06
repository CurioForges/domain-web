import test from 'node:test';
import assert from 'node:assert/strict';
import {PipelineRegistry} from '../pipeline-registry.mjs';

const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const owner = (instance_id, status = 'Active') => ({domain_id: 'pipelines', status, instance_id});
const declaration = (owner_epoch, revision = 1) => ({data: {owner_epoch, revision, pipelines: [{id: 'video_translate'}]}});

function setup({reply} = {}) {
  const calls = [];
  const domain = {
    request: async (target, type, params, data, options) => {
      calls.push({target, type, params, data, options});
      return reply ? reply(target) : {data: {pipelines: [{id: 'video_translate'}], owner_epoch: '7', revision: 2}};
    },
  };
  return {registry: new PipelineRegistry(domain), calls};
}

test('ready once the owner is active and a declaration is present', async () => {
  const {registry, calls} = setup();
  let view = await registry.view();
  assert.equal(view.pipeline_registry.ready, false);
  assert.equal(view.pipeline_registry.owner_active, false);

  registry.onDomainStates([owner(7)]);
  await tick();
  view = await registry.view();
  assert.equal(view.pipeline_registry.owner_active, true);
  assert.equal(calls.length, 1, '域上线时应直接取值');
  assert.equal(calls[0].target, 'pipelines.describe');
  assert.equal(view.pipeline_registry.ready, true);
  assert.deepEqual(view.pipelines.map(item => item.id), ['video_translate']);
});

test('a declaration whose epoch differs from the kernel instance is still served', async () => {
  const {registry} = setup();
  // 内核说 instance=12，管线域自报 owner_epoch=7：不参与就绪判定。
  registry.accept(declaration('7', 2));
  registry.onDomainStates([owner(12)]);
  const view = await registry.view();
  assert.equal(view.pipeline_registry.ready, true, '声明代际不应阻塞展示');
  assert.equal(view.pipelines.length, 1);
});

test('a new instance triggers one refresh', async () => {
  const {registry, calls} = setup();
  registry.onDomainStates([owner(7)]);
  await tick();
  assert.equal(calls.length, 1);
  registry.onDomainStates([owner(7)]);
  await tick();
  assert.equal(calls.length, 1, '同一实例不重复取值');

  registry.onDomainStates([owner(8)]);
  await tick();
  assert.equal(calls.length, 2, '实例变化取一次');
  const view = await registry.view();
  assert.equal(view.pipeline_registry.ready, true);
  assert.equal(view.pipeline_registry.owner_epoch, '8');
});

test('a stopped owner clears readiness without sending any message', async () => {
  const {registry, calls} = setup();
  registry.onDomainStates([owner(7)]);
  await tick();
  registry.onDomainStates([owner(7, 'Stopped')]);
  await tick();
  const view = await registry.view();
  assert.equal(view.pipeline_registry.owner_active, false);
  assert.equal(view.pipeline_registry.ready, false);
  assert.equal(calls.length, 1, '停止后不再发请求');
});

test('a lower revision is ignored, a higher one replaces the declaration', () => {
  const {registry} = setup();
  registry.accept(declaration('7', 5));
  assert.equal(registry.accept(declaration('7', 4)).accepted, false);
  assert.equal(registry.accept(declaration('8', 6)).accepted, true);
});

test('a failed pull keeps the served declaration and reports the error', async () => {
  const {registry, calls} = setup({reply: () => { throw new Error('pipe closed'); }});
  registry.onDomainStates([owner(8)]);
  await tick();
  const view = await registry.view();
  assert.equal(calls.length, 1);
  assert.equal(view.pipeline_registry.ready, false);
  assert.equal(view.pipeline_registry.error, 'pipe closed');
});

test('a push still updates the registry after a pull', async () => {
  const {registry} = setup();
  registry.onDomainStates([owner(7)]);
  await tick();
  registry.accept(declaration('7', 3));
  const view = await registry.view();
  assert.equal(view.pipeline_registry.revision, 3);
});
