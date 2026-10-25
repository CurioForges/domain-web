import React,{useRef,useState} from 'react';
import {Panel,Field,Select,Textarea,Button} from '../ui';
import {SpecForm} from './SpecForm';
import {PublishTargetPicker} from './PublishTargetPicker';
/** Pipeline owner declarations drive the form; the task domain still validates scheduler.submit data. */
export function TaskCreatePanel({pipelines=[],pipelineRegistry,accounts=[],onSubmit,disabled=false}){
  const [pipeline,setPipeline]=useState(''),[params,setParams]=useState(null),[raw,setRaw]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[created,setCreated]=useState(null);
  const lock=useRef(false);
  const definition=pipelines.find(item=>item.id===pipeline)||(!pipeline?pipelines[0]:null);
  const fields=definition?.create_spec||definition?.fields||[];
  const defaults={...Object.fromEntries(fields.filter(field=>field.default!==undefined).map(field=>[field.name,field.default])),...definition?.defaults};
  const values=params??defaults;
  const targetField=fields.find(field=>field.type==='publish_targets');
  const changePipeline=id=>{setPipeline(id);setParams(null);setRaw(null);setError('');setCreated(null);};
  const submit=async event=>{event.preventDefault();if(lock.current||!definition)return;lock.current=true;setBusy(true);setError('');setCreated(null);
    try{const data=fields.length?values:JSON.parse(raw??JSON.stringify(values));if(!data||typeof data!=='object'||Array.isArray(data))throw new Error('参数必须是 JSON 对象');
      const {video_url,target_lang='zh',priority=5,...pipeline_params}=data;
      if(!video_url?.trim())throw new Error('请填写视频源');
      if(targetField)pipeline_params.publish_to_platform=Boolean(pipeline_params.publish_targets?.length);
      const job=await onSubmit({video_url:video_url.trim(),target_lang,priority,task_type:definition.id,pipeline_params});setCreated(job);
    }catch(e){setError(e.message);}finally{lock.current=false;setBusy(false);}};
  const emptyMessage=!pipelineRegistry?'正在读取管线状态…':pipelineRegistry.error||(!pipelineRegistry.owner_active?'管线域当前未运行':pipelineRegistry.ready?'尚无已注册管线。':'等待管线域推送声明…');
  return <Panel className="batch-panel"><form onSubmit={submit}><header><strong>新建任务</strong><span className="muted">来自管线域声明</span></header><Field label="管线"><Select disabled={disabled||busy||!pipelines.length} value={definition?.id||''} onChange={event=>changePipeline(event.target.value)} options={pipelines.map(item=>({value:item.id,label:item.label||item.id}))}/></Field>{!definition?<p role={pipelineRegistry?.error?'alert':'status'} className={pipelineRegistry?.error?'error-text':'muted'}>{emptyMessage}</p>:<><p className="muted">{definition.id} · v{definition.version||'未声明'}</p>{fields.length?<><SpecForm fields={fields.filter(field=>field!==targetField)} value={values} onChange={setParams} disabled={busy||disabled}/>{targetField&&<Field label={targetField.label||'发布目标'}><PublishTargetPicker accounts={accounts} value={values[targetField.name]||[]} onChange={targets=>setParams({...values,[targetField.name]:targets})} disabled={busy||disabled}/></Field>}</>:<Field label="管线参数 · JSON"><p className="muted">此管线只声明了 defaults，未提供 fields。参数由 pipelines.validate 校验。</p><Textarea aria-label="原始管线参数" rows={6} disabled={busy||disabled} value={raw??JSON.stringify(values,null,2)} onChange={event=>setRaw(event.target.value)}/></Field>}<Button type="submit" variant="primary" disabled={disabled||busy||!onSubmit}>{busy?'提交中…':'创建并排队'}</Button></>}{error&&<p role="alert" className="error-text">{error}</p>}{created&&<p role="status">{created.deduplicated?'已存在任务：':'已建立任务：'}{created.job_id} · 提交时：{created.status}</p>}</form></Panel>;
}
