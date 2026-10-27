import React from 'react';
import {Badge,EmptyState,Button} from '../ui';
import {taskLabels,taskTone} from './TaskCard';
/** Declared steps + task run.steps; unmatched runtime steps remain visible. */
export function PipelineSteps({definition,run,checkpoints=[],onStepSelect}){
  const declared=(definition?.steps||[]).filter(step=>!step.enabled_by||run?.params?.[step.enabled_by]!==false);const steps=[...declared,...(run?.steps||[]).filter(step=>!declared.some(item=>item.id===step.id))];
  if(!steps.length)return <EmptyState title="暂无步骤声明"/>;
  return <section className="pipeline-steps"><header><strong>{definition?.label||definition?.id||'管线步骤'}</strong><small>{run?`第 ${run.attempt} 次 · ${taskLabels[run.status]||run.status}`:'尚未执行'}</small></header><ol>{steps.map((step,index)=>{const actual=run?.steps?.find(item=>item.id===step.id);const checkpoint=checkpoints.find(item=>item.step_name===step.id);return <li key={step.id}><span className="step-index">{String(index+1).padStart(2,'0')}</span><div><strong>{step.label||step.id}</strong><small>{actual?.engine||step.engine||step.id}{actual?.duration_ms!=null&&` · ${actual.duration_ms} ms`}</small>{actual?.message_id&&<code title={actual.message_id}>{actual.message_id}</code>}{actual?.error&&<p className="error-text">{actual.error}</p>}</div><Badge tone={taskTone(actual?.status)}>{taskLabels[actual?.status]||(checkpoint?'检查点可用':'待执行')}</Badge>{checkpoint&&<small>有检查点</small>}{onStepSelect&&(actual||checkpoint)&&<Button variant="plain" className="step-open" onClick={()=>onStepSelect(actual||{...checkpoint,id:step.id,label:step.label})}>详情 →</Button>}</li>;})}</ol>{run?.error&&<p role="alert" className="error-text">{run.error}</p>}</section>;
}
