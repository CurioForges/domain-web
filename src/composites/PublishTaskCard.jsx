import React from 'react';
import {PublishExecutionProgress} from './PublishExecutionProgress.jsx';
import {PublishRetryAction} from './PublishRetryAction.jsx';
import {Badge,Button} from '../ui';
import {publisherText} from '../publishers-view.mjs';
import {PublishUploadProgress} from './PublishUploadProgress.jsx';

const labels={queued:'排队中',running:'执行中',succeeded:'已完成',done:'已完成',failed:'失败',cancelled:'已取消',interrupted:'已中断',needs_human:'需要人工处理'};
const kinds={publish:'发布',login:'登录',session:'会话'};
const stages={opening_browser:'正在打开浏览器',awaiting_login:'等待扫码登录',binding_account:'正在绑定账号'};
const tones={succeeded:'success',done:'success',failed:'danger',needs_human:'warning',interrupted:'warning'};

function timestamp(value){
  const seconds=Number(value);
  return Number.isFinite(seconds)&&seconds>0
    ?new Date(seconds*1000).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})
    :'—';
}

/** Render the current publishers TaskView contract without inventing a percent. */
export function PublishTaskCard({task,onOpen,onCancel,onRetry,busy=false}){
  const taskId=publisherText(task.task_id||task.id,'');
  const progress=task.progress;
  const stepCount=progress&&progress.completed_steps!=null&&progress.total_steps!=null&&Number.isFinite(Number(progress.completed_steps))&&Number.isFinite(Number(progress.total_steps))
    ?'完成项目 '+progress.completed_steps+' / '+progress.total_steps
    :'';
  const cancelable=task.kind==='publish'&&['queued','running'].includes(task.status);
  const sessionText=task.session_open===true?'本机会话窗口仍打开':task.session_open===false?'本机会话窗口已关闭':'会话窗口状态未知';

  return <article className="publish-task-card">
    <header>
      <div className="publish-task-title"><strong>{publisherText(task.title,'')||((publisherText(task.platform,'发布平台')+' · '+(kinds[task.kind]||publisherText(task.kind,'任务'))))}</strong><small>{kinds[task.kind]||publisherText(task.kind,'任务')} · {publisherText(task.platform,'平台未知')}</small></div>
      <Badge tone={tones[task.status]||'neutral'}>{labels[task.status]||publisherText(task.status,'状态未知')}</Badge>
    </header>
    <div className="publish-task-meta">
      <span>{publisherText(task.account_name||task.account_key,'未绑定账号')}</span>
      <span>更新于 {timestamp(task.updated_at)}</span>
      {taskId&&<span className="publish-task-id">{taskId}</span>}
    </div>
    {task.message&&<p className="publish-task-message">{publisherText(task.message)}</p>}
    <div className="compound-facts">
      <span>阶段 {stages[task.stage]||publisherText(task.stage)}</span>
      {stepCount&&<span>{stepCount}</span>}
      {task.job_id&&<span>任务 {publisherText(task.job_id)}</span>}
      {['login','session'].includes(task.kind)&&<span>{sessionText}</span>}
    </div>
    {task.kind==='publish'&&<PublishExecutionProgress progress={progress}/>}
    {task.kind==='publish'&&<PublishUploadProgress upload={progress?.upload} waitingForUpload={progress?.waiting_for_upload===true}/>}
    {task.status==='needs_human'&&<p className="publish-task-human-note">需要人工确认当前平台页面状态；系统不会自动重试。</p>}
    <footer>
      <PublishRetryAction task={task} onRetry={onRetry} busy={busy}/>
      {cancelable&&onCancel&&<Button size="small" variant="danger" disabled={busy} onClick={()=>onCancel(task)}>取消发布</Button>}
      {onOpen&&<Button size="small" onClick={()=>onOpen(task)}>查看详情</Button>}
    </footer>
  </article>;
}
