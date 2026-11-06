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

test('ready only after the owner is active and its declaration matches the kernel instance', async () => {
  const {registry, calls} = setup();
  let view = await registry.view();
  assert.equal(view.pipeline_registry.ready, false);
  assert.equal(view.pipeline_registry.owner_active, false);

  registry.onDomainStates([owner(7)]);
  await tick();
  view = await registry.view();
  assert.equal(view.pipeline_registry.owner_active, true);
  assert.equal(calls.length, 1, '缺声明时应直接向管线域取值');
  assert.equal(calls[0].target, 'pipelines.describe');
  assert.equal(view.pipeline_registry.ready, true, '取值成功后应立刻就绪，不再等推送');
  assert.deepEqual(view.pipelines.map(item => item.id), ['video_translate']);
});

test('a new instance triggers one pull and invalidates the old declaration', async () => {
  const {registry, calls} = setup();
  registry.accept(declaration('7'));
  registry.onDomainStates([owner(7)]);
  registry.onDomainStates([owner(7)]);
  await tick();
  assert.equal(calls.length, 0, '已有匹配声明时不应发请求');

  registry.onDomainStates([owner(8)]);
  await tick();
  assert.equal(calls.length, 1, '代际变化应取一次');
  assert.equal(calls[0].target, 'pipelines.describe');
  const view = await registry.view();
  assert.equal(view.pipeline_registry.ready, true, '取回后应以新一代际就绪');
  assert.equal(view.pipeline_registry.owner_epoch, '8');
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

test('a failed pull keeps the previous declaration but reports not ready for the new epoch', async () => {
  const {registry, calls} = setup({reply: () => { throw new Error('pipe closed'); }});
  registry.accept(declaration('7'));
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
