import React,{useCallback,useEffect,useRef,useState} from 'react';
import {MediaAssetLibrary} from '../composites/MediaAssetLibrary';
import {Panel} from '../ui';

async function json(url){const response=await fetch(url);const value=await response.json();if(!response.ok)throw new Error(value.error||`HTTP ${response.status}`);return value;}

export default function BatchFourDemo(){
  const [snapshot,setSnapshot]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),inflight=useRef(false);
  const refresh=useCallback(async()=>{if(inflight.current)return;inflight.current=true;setBusy(true);try{const value=await json('/api/component-batch-four');setSnapshot(value);setError('');}catch(reason){setError(reason.message);}finally{inflight.current=false;setBusy(false);}},[]);
  useEffect(()=>{refresh();},[refresh]);
  const errors=snapshot?.errors||[];
  return <section id="batch-four" className="batch-four">
    <div className="batch-heading"><div><h3>第四批 · 媒体资产库</h3><p className="muted">对照 Studio 旧版 Assets 页，按 media 域实际类型声明与资产记录展示；本批只读，不伪造文件预览和写入能力。</p></div></div>
    {errors.map(item=><p key={item.source} role="status" className="muted">{item.target}：{item.error}</p>)}
    {error?<Panel className="batch-panel"><p role="alert" className="error-text">资产数据读取失败：{error}</p></Panel>:<MediaAssetLibrary kinds={snapshot?.kinds||[]} assets={snapshot?.assets||[]} loading={busy} error={errors.map(item=>item.error).join('；')} onRefresh={refresh}/>}
  </section>;
}
