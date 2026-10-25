import React,{useEffect,useState} from 'react';
import {Panel,TaskCreatePanel,TaskCard,TaskDetailsDrawer} from '../../library';
async function json(url,options){const r=await fetch(url,options),data=await r.json();if(!r.ok)throw new Error(data.error||`HTTP ${r.status}`);return data;}
export default function PipelineLab(){
 const [snapshot,setSnapshot]=useState(null),[error,setError]=useState(''),[selected,setSelected]=useState(null);
 useEffect(()=>{const abort=new AbortController();let inflight=false;const tick=async()=>{if(inflight)return;inflight=true;try{const value=await json('/api/component-data',{signal:abort.signal});if(!abort.signal.aborted){setSnapshot(value);setError('');}}catch(e){if(!abort.signal.aborted)setError(e.message);}finally{inflight=false;}};tick();const timer=setInterval(tick,5000);return()=>{abort.abort();clearInterval(timer);};},[]);
 return <div className="pipeline-lab">{error&&<p role="alert" className="error-text">{error}</p>}<TaskCreatePanel pipelines={snapshot?.pipelines||[]} pipelineRegistry={snapshot?.pipeline_registry} accounts={snapshot?.accounts||[]} onSubmit={payload=>json('/api/command',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({operation:'submit',...payload})})}/><Panel><h3>实际任务</h3>{snapshot?.jobs?.map(job=><TaskCard key={job.job_id} job={job} onOpen={setSelected}/>)}{snapshot&&!snapshot.jobs?.length&&<p className="muted">暂无实际任务。</p>}</Panel><TaskDetailsDrawer open={!!selected} job={selected} onClose={()=>setSelected(null)}/></div>;
}
