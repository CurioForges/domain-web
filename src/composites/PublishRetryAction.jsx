import React from 'react';
import { Button } from '../ui';

/** Retry eligibility belongs to the publisher TaskView. */
export function PublishRetryAction({task,onRetry,busy=false}) {
  if(task?.kind!=='publish'||!task.retry||!onRetry)return null;
  if(!task.retry.allowed&&!task.retry.reason)return null;
  const terminalFailure=['failed','cancelled','interrupted','needs_human'].includes(task.status);
  if(!task.retry.allowed&&!terminalFailure)return null;
  return <span className="publish-retry-action">
    <Button size="small" disabled={busy} onClick={()=>onRetry(task)}>{busy?'正在提交…':'重试发布'}</Button>
    {task.retry.reason&&<small>{String(task.retry.reason)}</small>}
  </span>;
}
