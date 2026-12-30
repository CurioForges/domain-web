import React,{useEffect,useState} from 'react';
import {Badge,Button,ConfirmDialog,Icon,Progress} from '../ui';
import {elapsedLabel} from '../log-card-model.mjs';
import {publishAccountHref} from '../publisher-links.mjs';
import {sourceFileName} from '../task-source.mjs';
export const taskLabels={idle:'待启动',queued:'排队中',running:'执行中',succeeded:'已完成',failed:'失败',cancelled:'已取消',cached:'复用检查点'};
export const taskTone=status=>status==='failed'?'danger':status==='succeeded'||status==='cached'?'success':status==='running'?'accent':'neutral';
const date=value=>value?new Date(value*1000).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'—';
const lastErrorLine=value=>String(value??'').split(/\r\n|\n|\r/).map(line=>line.trim()).filter(line=>/[\p{L}\p{N}]/u.test(line)).at(-1)||'';
const publishLabels={waiting_pipeline:'等待管线完成',blocked_pipeline:'管线未完成',pending:'待发布',publishing:'发布中',published:'已发布',failed:'发布失败',discarded:'已放弃',needs_human:'待人工核验',cancelled:'已取消',interrupted:'已中断'};
const publishTone=status=>status==='published'?'success':status==='failed'?'danger':['needs_human','interrupted','blocked_pipeline'].includes(status)?'warning':status==='publishing'?'accent':'neutral';
const pipelinePublishStatus=(job,status)=>status==='pending'&&job.status!=='succeeded'
  ?(['failed','cancelled'].includes(job.status)?'blocked_pipeline':'waiting_pipeline')
  :status;
const targetPublishStatus=(job,target)=>{
  const status=target.status||job.publish_status||'pending';
  if(job.publish_status==='discarded'&&status!=='published')return 'discarded';
  return pipelinePublishStatus(job,status);
};
/** scheduler job + daemons video metadata matched by video_url; never invents cover URLs. */
export function TaskCard({job,media={},publisherAccounts=[],pipelineLabel,onAction,onOpen,onOpenResult,canRepublish=false,canPublishDiscard=false,canDelete=false,showChannel=true,showPublishing=true,publishRoutesKnown=false,busy=false,selected=false}){
  const [now,setNow]=useState(Date.now()/1000),[failedCovers,setFailedCovers]=useState([]);
  const [confirmPublishDiscard,setConfirmPublishDiscard]=useState(false);
  const [confirmDelete,setConfirmDelete]=useState(false);
  const primaryCover=job.thumbnail||media.thumbnail||job.cover_url;
  const fallbackCover=media.thumbnail&&media.thumbnail!==primaryCover?media.thumbnail:null;
  const cover=[primaryCover,fallbackCover].find(src=>src&&!failedCovers.includes(src));
  const imageError=Boolean(primaryCover&&!cover);
  useEffect(()=>setFailedCovers([]),[primaryCover,fallbackCover]);
  useEffect(()=>{if(job.status!=='running')return;setNow(Date.now()/1000);const timer=setInterval(()=>setNow(Date.now()/1000),100);return()=>clearInterval(timer);},[job.status,job.job_id]);
  const [error,setError]=useState(''),[acting,setActing]=useState(false);
  const taskError=lastErrorLine(job.error||job.error_msg);
  const actionError=lastErrorLine(error);
  const publishError=lastErrorLine(job.publish_error);
  const action=async name=>{setActing(true);setError('');try{await onAction(name,job);}catch(e){setError(e.message);}finally{setActing(false);}};
  const end=job.ended_at??(job.status==='running'?now:null);
  const params=job.params||job.pipeline_params||{};
  const title=job.title||media.title||params.text||job.video_url||sourceFileName(job.source_file)||job.job_id;
  const sourceDuration=media.duration??job.source_duration_sec??job.video_duration_sec;
  const steps=job.steps||[],done=steps.filter(step=>['succeeded','cached'].includes(step.status)).length;
  const targets=Object.entries(job.publish_payload?.targets||{});
  const publishStatus=job.publish_status||(targets.length?'pending':'');
  const displayedPublishStatus=pipelinePublishStatus(job,publishStatus);
  const actions=job.status==='idle'?[['start','启动']]:['queued','running'].includes(job.status)?[['cancel','取消']]:['failed','cancelled'].includes(job.status)?[['retry','重试']]:[];
  const canRetryPublish=showPublishing&&job.status==='succeeded'&&['failed','cancelled','interrupted'].includes(publishStatus)&&canRepublish;
  const canDiscardPublish=showPublishing&&job.status==='succeeded'&&publishStatus==='failed'&&canPublishDiscard;
  const retryRoutePending=showPublishing&&job.status==='succeeded'&&['failed','cancelled','interrupted'].includes(publishStatus)&&publishRoutesKnown&&!canRepublish;
  const needsHumanCheck=publishStatus==='needs_human'||targets.some(([,target])=>target.status==='needs_human');
  const deletable=canDelete&&onAction&&['idle','queued','succeeded','failed','cancelled'].includes(job.status);
  const hasSourceLink=/^https?:\/\//i.test(job.video_url||'');
  const hasViewActions=hasSourceLink||onOpen||(onOpenResult&&job.status==='succeeded');
  const hasExecutionActions=onAction&&(actions.length||canRetryPublish||canDiscardPublish);
  useEffect(()=>{if(!deletable)setConfirmDelete(false);},[deletable]);
  const configuredTargets=Array.isArray(params.publish_targets)?params.publish_targets:[];
  const configuredTargetLabels=configuredTargets.map(target=>{
    const connectionId=String(target?.connection_id||'');
    const account=publisherAccounts.find(item=>item.key===connectionId);
    const [keyPlatform,...keyAccount]=connectionId.split(':');
    const platform=account?.platform||keyPlatform;
    const name=account?.name||account?.account_id||keyAccount.join(':')||connectionId;
    return {key:connectionId,label:[platform,name].filter(Boolean).join(' · ')};
  }).filter(item=>item.label);
  const hasConfiguredTargets=configuredTargetLabels.length>0;
  return (
    <>
    <article className={'task-card task-card-wide' + (selected ? ' selected' : '')} aria-label="任务卡片">
      <div className="task-card-main">
        <div className="task-cover">
          {cover && !imageError
            ? <img src={cover} alt={title + ' · 视频封面'} loading="lazy" onError={() => setFailedCovers(old=>old.includes(cover)?old:[...old,cover])} />
            : <div className="task-cover-empty"><Icon name="image" size={25} /><span>{imageError ? '封面加载失败' : '暂无视频封面'}</span></div>}
          {sourceDuration > 0 && <span className="task-video-duration">{elapsedLabel(sourceDuration)}</span>}
        </div>
        <div className="task-card-info">
          <header>
            <div>
              <strong title={title}>{title}</strong>
              <small>{pipelineLabel || job.task_type || job.pipeline} · 第 {job.attempt ?? params.attempt ?? 1} 次</small>
            </div>
            <Badge tone={taskTone(job.status)}>{taskLabels[job.status] || job.status}</Badge>
            {job.started_at && end != null && <code>{elapsedLabel(end - job.started_at)}</code>}
          </header>
          <div className="task-facts">
            <span>任务 ID {job.job_id}</span>
            {showChannel&&<span>频道 {media.channel_name || media.channel_id || job.channel_id || '—'}</span>}
            <span>目标语言 {job.target_lang || '—'}</span>
            <span>优先级 {job.priority ?? '—'}</span>
          </div>
          <div className="task-card-content"><Progress value={Math.round(job.percent ?? job.progress ?? 0)} label="任务进度" /></div>
          <div className="task-times">
            <span>创建 {date(job.created_at)}</span>
            <span>开始 {date(job.started_at)}</span>
            <span>结束 {date(job.ended_at)}</span>
          </div>
          {(taskError || actionError) && (
            <div className="task-card-errors">
              {taskError && <p role="alert" className="error-text" title={taskError}>{taskError}</p>}
              {actionError && <p role="alert" className="error-text" title={actionError}>{actionError}</p>}
            </div>
          )}
        </div>
      </div>
      <footer>
        <div className="task-card-status">
        {showPublishing&&<div className="task-publish-status">
          {targets.length
          ? targets.map(([platform, target]) => {
              const status=targetPublishStatus(job,target);
              const account=target.account_name||target.account||target.account_key||'—';
              const details=[target.task_id&&`发布任务 ID ${target.task_id}`,target.task_status&&`平台任务状态 ${target.task_status}`,target.detail].filter(Boolean).join('\n');
              const accountKey=target.account_key||target.connection_id||publisherAccounts.find(item=>item.platform===platform&&item.account_id===target.account)?.key||(target.account?`${platform}:${target.account}`:'');
              return <a className="task-publish-link" href={publishAccountHref(accountKey)} key={platform} title={details||undefined} aria-label={`${platform} · ${account} · ${publishLabels[status]||status}`}>
                <Badge tone={publishTone(status)}>{platform} · {account} · {publishLabels[status]||status}</Badge>
              </a>;
            })
            : params.publish_to_platform
              ? <>
                {configuredTargetLabels.map(item=><a className="task-publish-link" key={item.key} href={publishAccountHref(item.key)}><Badge>发布到 {item.label}</Badge></a>)}
                <span>发布：{publishLabels[displayedPublishStatus] || displayedPublishStatus || '待确认'}</span>
                {!hasConfiguredTargets && <span>发布目标未设置</span>}
              </>
              : <span>未启用发布</span>}
          {needsHumanCheck&&!publishError&&<span className="task-publish-note" title="发布结果待人工核验；当前没有公开解除或常规重试入口。">发布结果待人工核验；当前没有公开解除或常规重试入口。</span>}
          {publishError && <span title={publishError} className={publishStatus==='failed'?'error-text':needsHumanCheck?'task-publish-warning':'muted'}>{publishError}</span>}
        </div>}
        <div className="task-card-progress-summary">
          {!!steps.length && <span className="task-step-summary">已完成 {done} / {steps.length} 个已记录步骤</span>}
          <span>进度 <span className="task-progress-percent">{Math.round(job.percent ?? job.progress ?? 0)}%</span></span>
          {retryRoutePending&&<span className="muted" role="status">发布重试入口尚未注册</span>}
        </div>
        </div>
        <div className="task-card-actions" role="group" aria-label="任务操作">
          {hasViewActions&&<div className="task-card-action-group" role="group" aria-label="查看任务">
            {hasSourceLink && <a className="btn ghost small" href={job.video_url} target="_blank" rel="noreferrer">源视频 ↗</a>}
            {onOpenResult && job.status === 'succeeded' && <Button size="small" variant="ghost" onClick={() => onOpenResult(job)}>查看结果</Button>}
            {onOpen && <Button size="small" variant="ghost" onClick={() => onOpen(job)}>查看详情</Button>}
          </div>}
          {hasExecutionActions&&<div className="task-card-action-group" role="group" aria-label="控制任务">
            {actions.map(([name, label]) => <Button key={name} size="small" disabled={busy || acting} onClick={() => action(name)}>{acting ? '处理中…' : label}</Button>)}
            {canRetryPublish&&<Button size="small" disabled={busy||acting} onClick={()=>action('republish')}>{acting?'处理中…':'重试发布'}</Button>}
            {canDiscardPublish&&<Button size="small" variant="danger" disabled={busy||acting} onClick={()=>setConfirmPublishDiscard(true)}>放弃发布</Button>}
          </div>}
          {deletable&&<div className="task-card-action-group" role="group" aria-label="删除任务"><Button size="small" variant="danger" disabled={busy||acting} onClick={()=>setConfirmDelete(true)}>删除</Button></div>}
        </div>
      </footer>
    </article>
    <ConfirmDialog open={showPublishing&&confirmPublishDiscard} onClose={()=>setConfirmPublishDiscard(false)} onConfirm={()=>{void action('publish_discard');}} title="放弃发布" confirmLabel="确认放弃">
      <p>只放弃当前失败的发布状态；已成功发布的目标会保留。管线任务本身不会被取消或重试。</p>
    </ConfirmDialog>
    <ConfirmDialog open={confirmDelete} onClose={()=>setConfirmDelete(false)} onConfirm={()=>{if(deletable&&!busy&&!acting)void action('delete');}} title="删除任务" confirmLabel="确认删除">
      <p>确认删除任务“{title}”？将删除调度任务记录及检查点，保留媒体文件和执行审计。</p>
      {showPublishing&&<p>删除任务记录不会停止发布域的上传或投稿，也不会撤回平台稿件。</p>}
    </ConfirmDialog>
    </>
  );
}
