import React,{useCallback,useEffect,useRef,useState} from 'react';
import {ChannelPublishBindingMatrix,PublishActivityCalendar,TermReviewPanel,Button} from '../library';
import {invokeHandler as invoke} from './invoke-handler.mjs';

async function json(url,options){const response=await fetch(url,options);const data=await response.json();if(!response.ok)throw new Error(data.error||`HTTP ${response.status}`);return data;}

export default function BatchThreeDemo(){
  const [snapshot,setSnapshot]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[selectedChannel,setSelectedChannel]=useState('');
  const inflight=useRef(false);
  const refresh=useCallback(async()=>{if(inflight.current)return;inflight.current=true;try{setSnapshot(await json('/api/component-batch-three'));setError('');}catch(e){setError(e.message);}finally{inflight.current=false;}},[]);
  useEffect(()=>{let alive=true;const tick=async()=>{if(inflight.current)return;inflight.current=true;try{const value=await json('/api/component-batch-three');if(alive){setSnapshot(value);setError('');}}catch(e){if(alive)setError(e.message);}finally{inflight.current=false;}};tick();const timer=setInterval(tick,12000);return()=>{alive=false;clearInterval(timer);};},[]);
  const action=async(target,data,type='Volatile')=>{setBusy(true);setError('');try{await invoke(target,data,type);await refresh();}catch(e){setError(e.message);}finally{setBusy(false);}};
  const termError=snapshot?.errors?.find(item=>item.source==='terms')?.error||'';
  const termRoutes=snapshot?.term_handlers?.routes||[];
  return <section id="batch-three" className="batch-three">
    <div className="batch-heading"><div><h3>第三批 · 账号绑定、活动与知识维护</h3><p className="muted">按 scheduler、daemons、publishers 和视频管线的现有字段展示。频道活跃度统计源频道上传时间。</p></div><Button disabled={busy} onClick={refresh}>刷新实际数据</Button></div>
    {error&&<p role="alert" className="error-text">{error}</p>}
    {snapshot?.errors?.filter(item=>item.source!=='terms').map(item=><p role="status" className="muted" key={item.source}>{item.source}：{item.error}</p>)}
    <div className="batch-three-stack">
      <ChannelPublishBindingMatrix channels={snapshot?.channels||[]} accounts={snapshot?.accounts||[]} bindings={snapshot?.bindings||[]} selectedChannel={selectedChannel} onSelectChannel={setSelectedChannel} busy={busy} onSave={(channel_id,targets)=>action('scheduler.channel_targets_edit',{channel_id,targets},'Durable')}/>
      <PublishActivityCalendar accounts={snapshot?.accounts||[]} channels={snapshot?.channels||[]} bindings={snapshot?.bindings||[]} videos={snapshot?.videos||[]} selectedChannel={selectedChannel} onSelectChannel={setSelectedChannel}/>
      <TermReviewPanel terms={snapshot?.terms||[]} loading={!snapshot} busy={busy} error={termError}
        readOnlyReason={termRoutes.includes('pipelines.video_term_edit')?'':'尚未发现 pipelines.video_term_edit，术语保持只读。'}
        onSetStatus={termRoutes.includes('pipelines.video_term_edit')?(row,status)=>action('pipelines.video_term_edit',{row_id:row.id,values:{status}},'Durable'):undefined}
        onRemove={termRoutes.includes('pipelines.video_term_remove')?row=>action('pipelines.video_term_remove',{row_id:row.id},'Durable'):undefined}
        onClearCandidates={termRoutes.includes('pipelines.video_term_clear')?()=>action('pipelines.video_term_clear',{},'Durable'):undefined}/>
    </div>
  </section>;
}
