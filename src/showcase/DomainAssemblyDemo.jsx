import {controlDomain} from '../domain-control.mjs';
import React,{useEffect,useMemo,useState,useSyncExternalStore} from 'react';
import {DomainAssemblyPanel} from '../library';
import {getRuntimeAvailability,subscribeRuntimeAvailability} from '../runtime-domains.mjs';

/** 展示页负责取得真实数据；公共复合组件不绑定请求与定时器。 */
export default function DomainAssemblyDemo(){
  const [snapshot,setSnapshot]=useState(null),[error,setError]=useState('');
  const runtimeAvailability=useSyncExternalStore(subscribeRuntimeAvailability,getRuntimeAvailability,getRuntimeAvailability);
  const topology=useMemo(()=>JSON.stringify((runtimeAvailability.domains||[]).map(({domain_id,instance_id,generation,status})=>[domain_id,instance_id??null,generation??null,status]).sort(([left],[right])=>String(left).localeCompare(String(right)))),[runtimeAvailability.domains]);
  useEffect(()=>{
    const controller=new AbortController();let active=true;
    fetch('/api/assembly',{signal:controller.signal}).then(async r=>{const data=await r.json();if(!r.ok)throw new Error(data.error||`HTTP ${r.status}`);return data;})
      .then(data=>{if(active){setSnapshot(data);setError('');}})
      .catch(e=>{if(active&&e.name!=='AbortError')setError(e.message);});
    return()=>{active=false;controller.abort();};
  },[topology]);
  return <DomainAssemblyPanel onDomainAction={async(id,action)=>{await controlDomain(id,action);const r=await fetch('/api/assembly');const data=await r.json();if(!r.ok)throw new Error(data.error);setSnapshot(data);}} snapshot={snapshot} error={error} refreshInterval={0}/>;
}
