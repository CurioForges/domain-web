import {useCallback,useEffect,useRef,useState} from 'react';

const empty={messages:[],message_rates:[],progress:[],telemetry:[],notifications:[]};
async function readJson(url,signal) {
  const response=await fetch(url,{signal:AbortSignal.any([signal,AbortSignal.timeout(10000)])});
  const data=await response.json();
  if(!response.ok) throw new Error(data.error||`HTTP ${response.status}`);
  return data;
}
export function useMaintenanceStream() {
  const [snapshot,setSnapshot]=useState(empty),[connection,setConnection]=useState('connecting');
  const [progressError,setProgressError]=useState(''),[query,setQuery]=useState(null);
  const activeRequest=useRef(null);
  useEffect(()=>{
    const abort=new AbortController();
    const stream=new EventSource('/api/maintenance/stream');
    stream.onopen=()=>{
      setConnection('live');
      readJson('/api/maintenance/progress',abort.signal).then(result=>{
        if(abort.signal.aborted)return;
        setProgressError('');
        setSnapshot(current=>current.started_at===result.started_at&&current.revision>result.revision?current:{...current,progress:result.progress,started_at:result.started_at,revision:result.revision});
      }).catch(error=>{if(!abort.signal.aborted)setProgressError(error.message);});
    };
    stream.onerror=()=>setConnection('reconnecting');
    const receive=event=>{
      try {
        const next=JSON.parse(event.data);
        if(!['messages','message_rates','progress','telemetry','notifications'].every(key=>Array.isArray(next[key]))) return;
        setSnapshot(current=>current.started_at===next.started_at&&current.revision>next.revision?current:next);
      } catch {setConnection('reconnecting');}
    };
    stream.addEventListener('snapshot',receive);
    return ()=>{abort.abort();activeRequest.current?.abort();stream.removeEventListener('snapshot',receive);stream.close();};
  },[]);
  const queryObservations=useCallback(async filters=>{
    activeRequest.current?.abort();
    const abort=new AbortController();activeRequest.current=abort;
    setQuery({loading:true,events:[]});
    const params=new URLSearchParams({limit:'200'});
    for(const [key,value] of Object.entries(filters)) if(value?.trim())params.set(key,value.trim());
    try {
      const result=await readJson(`/api/maintenance/observations?${params}`,abort.signal);
      if(!abort.signal.aborted)setQuery({...result,loading:false});
    } catch(error) {if(!abort.signal.aborted)setQuery({events:[],error:error.message,loading:false});}
    finally {if(activeRequest.current===abort)activeRequest.current=null;}
  },[]);
  const resumeLive=useCallback(()=>{activeRequest.current?.abort();setQuery(null);},[]);
  return {snapshot,connection,progressError,query,queryObservations,resumeLive};
}
