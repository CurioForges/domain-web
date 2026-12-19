import test from 'node:test';
import assert from 'node:assert/strict';

import { publishRetryTargets, retryPublishPayload } from '../src/publish-retry.mjs';

test('job-level retry resolves the same failed publisher task ids as the publisher task card', () => {
  const job = {
    publish_payload: {
      targets: {
        douyin: { status: 'failed', task_id: 'failed-douyin', account_name: 'Account', retry: { allowed: false, reason: 'SUBMISSION_STATE_UNVERIFIED' } },
        bilibili: { status: 'published', task_id: 'published-bili' },
        kuaishou: { status: 'failed', task_id: '', account_name: 'No task yet' },
      },
    },
  };
  assert.deepEqual(publishRetryTargets(job), [{
    platform: 'douyin', task_id: 'failed-douyin', account_name: 'Account',
    allowed: false, reason: 'SUBMISSION_STATE_UNVERIFIED',
  }]);
});

test('confirmation payload only adds confirm_unverified when the user confirmed', () => {
  assert.deepEqual(retryPublishPayload('task-1', false), { task_id: 'task-1' });
  assert.deepEqual(retryPublishPayload('task-1', true), { task_id: 'task-1', confirm_unverified: true });
});
