import {controlDomain} from '../domain-control.mjs';
import React,{useEffect,useState} from 'react';
import {DomainAssemblyPanel} from '../library';

/** 展示页负责取得真实数据；公共复合组件不绑定请求与定时器。 */
export default function DomainAssemblyDemo(){
  const [snapshot,setSnapshot]=useState(null),[error,setError]=useState('');
  useEffect(()=>{
    const controller=new AbortController();let inflight=false;
    const refresh=async()=>{
      if(inflight)return;inflight=true;
      try{const r=await fetch('/api/assembly',{signal:controller.signal});const data=await r.json();if(!r.ok)throw new Error(data.error||`HTTP ${r.status}`);if(!controller.signal.aborted){setSnapshot(data);setError('');}}
      catch(e){if(e.name!=='AbortError')setError(e.message);}
      finally{inflight=false;}
    };
    refresh();const timer=setInterval(refresh,5000);
    return()=>{controller.abort();clearInterval(timer);};
  },[]);
  return <DomainAssemblyPanel onDomainAction={async(id,action)=>{await controlDomain(id,action);const r=await fetch('/api/assembly');const data=await r.json();if(!r.ok)throw new Error(data.error);setSnapshot(data);}} snapshot={snapshot} error={error} refreshInterval={5000}/>;
}
