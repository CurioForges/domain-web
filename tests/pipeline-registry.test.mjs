import test from 'node:test';
import assert from 'node:assert/strict';
import {PipelineRegistry} from '../pipeline-registry.mjs';

const owner = (instance_id, status = 'Active') => ({domain_id: 'pipelines', status, instance_id});
const declaration = (owner_epoch, revision = 1) => ({data: {owner_epoch, revision, pipelines: [{id: 'video_translate'}]}});

function setup() {
  const calls = [];
  const domain = { request: async (...args) => { calls.push(args); return {data: {}}; } };
  return {registry: new PipelineRegistry(domain), calls};
}

test('域上线前不可用，且不会主动发任何请求', () => {
  const {registry, calls} = setup();
  registry.onDomainStates([owner(7)]);
  assert.equal(calls.length, 0, '上线事件不应触发请求');
});

test('收到推送即就绪，不需要代际匹配', async () => {
  const {registry} = setup();
  registry.onDomainStates([owner(12)]);
  registry.accept(declaration('7', 2));
  const view = await registry.view();
  assert.equal(view.pipeline_registry.ready, true);
  assert.equal(view.pipelines.length, 1);
  assert.equal(view.pipeline_registry.owner_epoch, '12');
});

test('管线域下线后清空声明，重新上线仍需等推送', async () => {
  const {registry} = setup();
  registry.onDomainStates([owner(7)]);
  registry.accept(declaration('7', 2));
  registry.onDomainStates([owner(7, 'Stopped')]);
  let view = await registry.view();
  assert.equal(view.pipeline_registry.ready, false);
  assert.equal(view.pipelines.length, 0);

  registry.onDomainStates([owner(8)]);
  view = await registry.view();
  assert.equal(view.pipeline_registry.ready, false, '重新上线但没有推送时仍是等待状态');
  registry.accept(declaration('8', 1));
  view = await registry.view();
  assert.equal(view.pipeline_registry.ready, true);
});

test('源域快照无条件替换：后到的快照生效', async () => {
  const {registry} = setup();
  registry.onDomainStates([owner(7)]);
  registry.accept(declaration('7', 5));
  assert.equal(registry.accept(declaration('7', 4)).accepted, true);
  const view = await registry.view();
  assert.equal(view.pipeline_registry.revision, 4);
});

test('源域快照无条件替换：同 revision 不同内容也直接接受', async () => {
  const {registry} = setup();
  registry.onDomainStates([owner(7)]);
  registry.accept(declaration('7', 2));
  assert.equal(registry.accept({data: {owner_epoch: '7', revision: 2, pipelines: [{id: 'other'}]}}).accepted, true);
  const view = await registry.view();
  assert.deepEqual(view.pipelines.map(item => item.id), ['other']);
});

test('管线域换代后 revision 从 1 重来仍接收新代际声明', async () => {
  const {registry} = setup();
  registry.onDomainStates([owner(8)]);
  registry.accept(declaration('7', 5));
  const result = registry.accept({data: {owner_epoch: '8', revision: 1, pipelines: [{id: 'video_translate_v2'}]}});
  assert.equal(result.accepted, true);
  const view = await registry.view();
  assert.equal(view.pipeline_registry.owner_epoch, '8');
  assert.deepEqual(view.pipelines.map(item => item.id), ['video_translate_v2']);
});

test('声明必须合法', () => {
  const {registry} = setup();
  assert.throws(() => registry.accept({data: {owner_epoch: '0', revision: 1, pipelines: []}}));
  assert.throws(() => registry.accept({data: {owner_epoch: '7', revision: 0, pipelines: []}}));
  assert.throws(() => registry.accept({data: {owner_epoch: '7', revision: 1, pipelines: {}}}));
});
