import test from 'node:test';
import assert from 'node:assert/strict';

import { breakdownLabel, buildChannelNameMap } from '../src/channel-directory.mjs';

test('channel breakdown labels come from the live daemons.channels response', () => {
  const channels = buildChannelNameMap([
    { channel_id: 'UCL3jfM5-S_lwcurdCFiolHg', channel_name: 'Art 3 Studio' },
    { channel_id: 'UCr-5TdGkKszdbboXXsFZJTQ', channel_name: 'Gamefromscratch' },
  ]);

  assert.equal(breakdownLabel('channel_id', 'UCL3jfM5-S_lwcurdCFiolHg', channels), 'Art 3 Studio');
  assert.equal(breakdownLabel('channel_id', 'UCr-5TdGkKszdbboXXsFZJTQ', channels), 'Gamefromscratch');
});

test('unknown or unnamed channels keep their channel id instead of becoming 未分类', () => {
  const channels = buildChannelNameMap([
    { channel_id: 'named', channel_name: '  Named channel  ' },
    { channel_id: 'empty-name', channel_name: '   ' },
    { channel_id: '', channel_name: 'missing id' },
    null,
  ]);

  assert.equal(breakdownLabel('channel_id', 'named', channels), 'Named channel');
  assert.equal(breakdownLabel('channel_id', 'empty-name', channels), 'empty-name');
  assert.equal(breakdownLabel('channel_id', 'not-listed', channels), 'not-listed');
  assert.equal(breakdownLabel('channel_id', '', channels), '未分类');
  assert.equal(breakdownLabel('task_type', 'video_translate', channels), 'video_translate');
});

test('non-array channel responses produce an empty lookup without hiding raw group values', () => {
  const channels = buildChannelNameMap(null);
  assert.equal(channels.size, 0);
  assert.equal(breakdownLabel('channel_id', 'UCunknown', channels), 'UCunknown');
  assert.equal(breakdownLabel('channel_id', '', channels), '未分类');
});
