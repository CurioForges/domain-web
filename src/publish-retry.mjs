/** Scheduler job -> publisher tasks that can be retried through publishers.publish_retry. */
const RETRYABLE_TARGET_STATUSES = new Set(['failed', 'cancelled', 'interrupted', 'needs_human']);

export function publishRetryTargets(job) {
  const targets = job?.publish_payload?.targets;
  if (!targets || typeof targets !== 'object' || Array.isArray(targets)) return [];
  return Object.entries(targets).flatMap(([platform, target]) => {
    const taskId = typeof target?.task_id === 'string' ? target.task_id : '';
    if (!taskId || !RETRYABLE_TARGET_STATUSES.has(target?.status)) return [];
    return [{
      platform,
      task_id: taskId,
      account_name: target.account_name || target.account || target.account_key || '',
      allowed: target.retry?.allowed === true,
      reason: target.retry?.reason || 'SUBMISSION_STATE_UNVERIFIED',
    }];
  });
}

export function retryPublishPayload(taskId, confirmUnverified = false) {
  return {
    task_id: taskId,
    ...(confirmUnverified ? { confirm_unverified: true } : {}),
  };
}
