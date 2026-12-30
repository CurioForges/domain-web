import React,{useCallback,useEffect,useRef,useState} from 'react';
import {Badge,Button,Input,LogCard} from './library';
import {flattenRelations} from './log-stream-model.mjs';

const labels={completed:'已完成',target_invalid:'目标无效',execution_failed:'执行失败',contract_invalid:'契约拒绝',sent:'已发送',received:'已接收',started:'已开始'};
const evidenceLabel=node=>node.missing?'记录缺失':node.attribution==='unverified'?'关联未验证':node.evidence_incomplete?'证据不完整':node.attribution==='verified'?'已验证关联':node.attribution==='root'?'根调用':'关联未知';
async function query(params,signal){
  const response=await fetch('/api/logs?'+new URLSearchParams(params),{signal});
  const data=await response.json();
  if(!response.ok)throw new Error(data.error||String(response.status));
  return data;
}
export function CausalLogView({messageId}){
  const [anchor,setAnchor]=useState(messageId||''),[input,setInput]=useState(messageId||'');
  const [tree,setTree]=useState(null),[selected,setSelected]=useState(''),[detail,setDetail]=useState(null),[period,setPeriod]=useState('');
  const [treeLoading,setTreeLoading]=useState(false),[detailLoading,setDetailLoading]=useState(false),[treeError,setTreeError]=useState(''),[detailError,setDetailError]=useState('');
  const treeRequest=useRef(null),detailRequest=useRef(null);
  const loadTree=useCallback(async(cursor)=>{
    treeRequest.current?.abort();const controller=new AbortController();treeRequest.current=controller;
    setTreeLoading(true);setTreeError('');
    try{
      const page=await query({message_id:anchor,relation:'subtree',limit:'100',...(cursor?{relation_cursor:cursor}:{})},controller.signal);
      if(controller.signal.aborted)return;
      setTree(old=>({...page,nodes:cursor?[...(old?.nodes||[]),...page.nodes]:page.nodes,evidence_incomplete:page.evidence_incomplete||!!(cursor&&old?.evidence_incomplete)}));
    }catch(e){if(!controller.signal.aborted)setTreeError(e.message);}
    finally{if(!controller.signal.aborted)setTreeLoading(false);}
  },[anchor]);
  useEffect(()=>{if(!anchor)return;setTree(null);setSelected('');setDetail(null);setPeriod('');loadTree();return()=>treeRequest.current?.abort();},[anchor,loadTree]);
  const loadDetail=useCallback(async(cursor)=>{
    detailRequest.current?.abort();const controller=new AbortController();detailRequest.current=controller;
    setDetailLoading(true);setDetailError('');
    try{
      const page=await query({message_id:selected,limit:'100',...(period?{period_instance:period}:{}),...(cursor?{before_id:cursor}:{})},controller.signal);
      if(controller.signal.aborted)return;
      setDetail(old=>({...page,logs:cursor?[...(old?.logs||[]),...page.logs]:page.logs,period_ends_unknown:cursor?[...(old?.period_ends_unknown||[]),...(page.period_ends_unknown||[])]:page.period_ends_unknown}));
    }catch(e){if(!controller.signal.aborted)setDetailError(e.message);}
    finally{if(!controller.signal.aborted)setDetailLoading(false);}
  },[selected,period]);
  useEffect(()=>{setDetail(null);if(selected)loadDetail();return()=>detailRequest.current?.abort();},[selected,period,loadDetail]);
  const nodes=flattenRelations(tree?.nodes||[]);
  return <section className="stack">
    <form onSubmit={event=>{event.preventDefault();const id=input.trim();if(id===anchor)loadTree();else setAnchor(id);}}>
      <label>消息 ID<Input value={input} onChange={event=>setInput(event.target.value)} placeholder="输入内核 message_id"/></label>
      <Button type="submit" disabled={!input.trim()||treeLoading}>查询因果树</Button>
    </form>
    {treeError&&<p role="alert">{treeError}</p>}
    {tree&&<><div className="row wrap"><Badge tone={tree.evidence_incomplete?'warning':'neutral'}>{tree.evidence_incomplete?'已观察 · 证据不完整':'已观察'}</Badge><span>{tree.nodes.length} 个已载入节点 · 内核报告遗漏 {tree.records_missed??'未知'}</span>{tree.anchor_missing&&<Badge tone="warning">锚点缺失</Badge>}</div>
      {nodes.map(({node,depth})=>{
        const status=node.lifecycle?.status||node.status;
        return <div key={node.message_id} style={{marginInlineStart:Math.min(depth,12)*12}} className="causal-node">
          <div className="row wrap"><Badge tone={status==='completed'?'success':status?.includes('failed')||status?.includes('invalid')?'danger':'neutral'}>{labels[status]||status||'终态未知'}</Badge><strong>{node.source_domain||'未知'} → {node.target||'未知目标'}</strong><Badge tone={node.evidence_incomplete?'warning':'neutral'}>{evidenceLabel(node)}</Badge></div>
          <small style={{overflowWrap:'anywhere'}}>{node.message_id}</small>
          {!!node.source_message_id&&<div><small>父消息：{node.source_message_id}</small> <Button size="small" variant="ghost" onClick={()=>{setInput(node.source_message_id);setAnchor(node.source_message_id);}}>查看父调用</Button></div>}
          <Button size="small" variant="ghost" onClick={()=>{setPeriod('');setSelected(node.message_id);}}>查看详细日志</Button>
        </div>;
      })}
      {tree.has_more&&<Button disabled={treeLoading} onClick={()=>loadTree(tree.next_relation_cursor)}>继续读取关系</Button>}
    </>}
    {treeLoading&&<p>正在读取内核关系…</p>}
    {selected&&<div className="stack"><h3>节点详细日志</h3><small style={{overflowWrap:'anywhere'}}>{selected}</small>
      <form onSubmit={event=>{event.preventDefault();setPeriod(event.currentTarget.elements.period.value.trim());}}><label>周期 ID（可选）<Input name="period" type="number" min="1" defaultValue={period} key={selected+period}/></label><Button type="submit" size="small">筛选</Button></form>
      {detailError&&<p role="alert">{detailError}</p>}{detailLoading&&<p>正在读取详细日志…</p>}
      {detail&&<><span>已观察 {detail.logs.length} 条 · 遗漏 {detail.records_missed??'未知'}</span>
        {!!detail.period_ends_unknown?.length&&<Badge tone="warning">{detail.period_ends_unknown.length} 个周期结束证据缺失</Badge>}
        {detail.logs.map(row=><div key={row.id??row.causal?.event_id}><div className="row wrap"><Badge>{row.causal?.event||'普通日志'}</Badge>{row.causal?.status&&<Badge>{labels[row.causal.status]||row.causal.status}</Badge>}{row.causal?.period_instance!=null&&<Button size="small" onClick={()=>setPeriod(String(row.causal.period_instance))}>周期 {row.causal.period_instance}</Button>}</div><LogCard record={row} displayMode="record"/></div>)}
        {detail.has_more&&<Button disabled={detailLoading} onClick={()=>loadDetail(detail.next_before_id)}>继续读取详细日志</Button>}
      </>}
    </div>}
  </section>;
}
