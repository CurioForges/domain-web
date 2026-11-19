import test from 'node:test';
import assert from 'node:assert/strict';

import {
  domainActive,
  publishTargetsVisible,
  effectivePublishFilter,
} from '../src/monitor-publish-view.mjs';

const active = domains => ({ initialized: true, domains });

test('发布目标只在发布域 active 时出现', () => {
  assert.equal(publishTargetsVisible(active([
    { domain_id: 'publishers', status: 'active', instance_id: 'a1' },
  ])), true);
});

test('发布域没装（快照里没有它）时不显示', () => {
  assert.equal(publishTargetsVisible(active([
    { domain_id: 'daemons', status: 'active' },
    { domain_id: 'scheduler', status: 'active' },
  ])), false);
});

test('发布域装了但没跑起来（stopped/failed）不显示', () => {
  for (const status of ['stopped', 'failed', 'starting', 'STOPPED']) {
    assert.equal(publishTargetsVisible(active([{ domain_id: 'publishers', status }])), false, status);
  }
});

test('还没拿到内核快照时不显示，避免先闪一下"未绑定"', () => {
  assert.equal(publishTargetsVisible({ initialized: false, domains: [] }), false);
  assert.equal(publishTargetsVisible(null), false);
  assert.equal(publishTargetsVisible(undefined), false);
});

test('控件隐藏后残留的筛选值不再过滤列表', () => {
  const withoutPublishers = active([{ domain_id: 'daemons', status: 'active' }]);
  assert.equal(effectivePublishFilter(withoutPublishers, '__unbound__'), '');
  assert.equal(effectivePublishFilter(withoutPublishers, 'acc-1'), '');

  const withPublishers = active([{ domain_id: 'publishers', status: 'active' }]);
  assert.equal(effectivePublishFilter(withPublishers, '__unbound__'), '__unbound__');
  assert.equal(effectivePublishFilter(withPublishers, ''), '');
});

test('domainActive 对畸形输入不抛错', () => {
  assert.equal(domainActive(null, 'publishers'), false);
  assert.equal(domainActive([{ domain_id: 'publishers' }], 'publishers'), false);
  assert.equal(domainActive([null], 'publishers'), false);
  assert.equal(domainActive([{ domain_id: 'publishers', status: 'active' }], ''), false);
});
