import React,{useEffect,useState} from 'react';
import {Modal,Button,LoadingState} from '../ui';
import {TaskResultPanel} from './TaskResultPanel';

/** Loads the selected job's existing artifact contract; no demo substitutions. */
export function TaskResultDrawer({job,onClose}){
  const [state,setState]=useState({}),[revision,setRevision]=useState(0);
  useEffect(()=>{
    if(!job)return;
    const abort=new AbortController();setState({loading:true});
    (async()=>{try{
      const response=await fetch(`/api/component-job-result?job_id=${encodeURIComponent(job.job_id)}`,{signal:abort.signal});
      const data=await response.json();if(!response.ok)throw new Error(data.error||`HTTP ${response.status}`);
      if(!abort.signal.aborted)setState({data});
    }catch(error){if(!abort.signal.aborted)setState({error:error.message});}})();
    return()=>abort.abort();
  },[job?.job_id,revision]);
  return <Modal title="任务产出结果" open={!!job} onClose={onClose}><div className="task-result-view">
    {job&&<code>{job.job_id}</code>}
    {state.loading?<LoadingState/>:state.error?<div role="alert"><p className="error-text">结果读取失败：{state.error}</p><Button onClick={()=>setRevision(value=>value+1)}>重新读取</Button></div>:state.data&&<TaskResultPanel key={job?.job_id} job={state.data.job} output={state.data.output} media={state.data.media}/>}
  </div></Modal>;
}
