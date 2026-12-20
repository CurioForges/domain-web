import React,{useEffect,useState} from 'react';
import {Drawer,Badge,Button,Select,DetailList,LoadingState} from '../ui';
import {PipelineSteps} from './PipelineSteps';
import {taskLabels,taskTone} from './TaskCard';
import {sourceFileName} from '../task-source.mjs';

export function OutputFields({value}){
  if(value==null)return <p className="muted">此执行尚未返回产物。</p>;
  if(typeof value!=='object')return <pre>{String(value)}</pre>;
  return <dl className="task-output-fields">{Object.entries(value).map(([key,item])=><React.Fragment key={key}><dt>{key}</dt><dd>{item&&typeof item==='object'?<details><summary>{Array.isArray(item)?`${item.length} 项`:'展开内容'}</summary><pre>{JSON.stringify(item,null,2)}</pre></details>:typeof item==='boolean'?<Badge tone={item?'success':'neutral'}>{String(item)}</Badge>:<span>{item==null?'null':String(item)}</span>}</dd></React.Fragment>)}</dl>;
}

/** Job data belongs to scheduler.get; runs and checkpoints come from pipelines.inspect(view=job). */
export function TaskDetailsDrawer({open,onClose,job,definition,inspection,loading=false,error='',onRefresh}){
  const [attempt,setAttempt]=useState(null),[selectedStep,setSelectedStep]=useState(null);
  useEffect(()=>{setAttempt(null);setSelectedStep(null);},[job?.job_id]);
  const currentAttempt=attempt??job?.attempt??1;
  const runs=inspection?.runs||[];
  const run=runs.find(item=>item.attempt===currentAttempt);
  const steps=run?.steps??(currentAttempt===job?.attempt?job?.steps:[])??[];
  const checkpoints=inspection?.checkpoints||[];
  const output=run?.output??(currentAttempt===job?.attempt?job?.output:null);
  const step=steps.find(item=>item.id===selectedStep)||(currentAttempt===job?.attempt?checkpoints.find(item=>item.step_name===selectedStep):null);
  return <Drawer title="任务详情 · 步骤与产物" open={open} onClose={onClose}><div className="task-detail-view">{job&&<><div className="task-detail-heading"><div><h3>{job.title||job.params?.text||job.video_url||sourceFileName(job.source_file)||job.job_id}</h3><code>{job.job_id}</code></div><Badge tone={taskTone(job.status)}>{taskLabels[job.status]||job.status}</Badge></div><DetailList items={[["管线",definition?.label||job.task_type||job.pipeline],["当前尝试",job.attempt],["整体进度",`${job.percent??job.progress??0}%`]]}/></>}{onRefresh&&<Button size="small" onClick={onRefresh}>刷新详情</Button>}{error&&<p role="alert" className="error-text">{error}</p>}{loading?<LoadingState/>:job&&<><section><div className="task-detail-section-title"><h3>管线步骤</h3>{runs.length>1&&<Select aria-label="查看执行次数" value={String(currentAttempt)} options={runs.map(item=>({value:String(item.attempt),label:`第 ${item.attempt} 次 · ${taskLabels[item.status]||item.status}`}))} onChange={event=>{setAttempt(Number(event.target.value));setSelectedStep(null);}}/>}</div><PipelineSteps definition={definition} run={{...(run||{attempt:currentAttempt,status:job.status,steps,error:job.error}),params:job.pipeline_params||job.params}} checkpoints={currentAttempt===job.attempt?checkpoints:[]} onStepSelect={item=>setSelectedStep(item.id)}/>{step&&<div className="task-selected-step"><h4>{step.label||step.id} · 执行记录</h4><pre>{JSON.stringify(step,null,2)}</pre></div>}</section><section><h3>产物与执行结果 · 第 {currentAttempt} 次</h3>{output?.fake===true&&<p className="task-result-note">这是替身引擎的测试结果，不是生成的视频或音频。</p>}<OutputFields value={output}/></section><section><h3>可复用检查点 · {checkpoints.length}</h3><p className="muted">检查点跨重试复用，以下为当前保存内容，不代表历史尝试时的快照。</p>{checkpoints.map(checkpoint=><details key={checkpoint.id||checkpoint.step_name}><summary>{checkpoint.step_name} · 展开步骤产物</summary><OutputFields value={checkpoint.outputs?.output??checkpoint.outputs}/></details>)}{!checkpoints.length&&<p className="muted">暂无已保存检查点。</p>}</section><details><summary>原始任务与所选执行记录</summary><pre>{JSON.stringify({job,run},null,2)}</pre></details></>}</div></Drawer>;
}
