import React,{useState,useEffect,useRef,useCallback} from 'react';
import {LogCard,Button,Badge} from './library';
import {causalCardFacts,projectCausalChildren} from './log-stream-model.mjs';

async function query(params,signal){
 const response=await fetch('/api/logs?'+new URLSearchParams(params),{signal});
 const data=await response.json();
 if(!response.ok)throw new Error(data.error||String(response.status));
 return data;
}
const rowKey=row=>row.causal?.event_id??row.id??row.stream_key??JSON.stringify([row.ts,row.message]);
function RawLog({row,resolveMedia,onDetails}){
 return <LogCard record={row} displayMode="record" resolveMedia={resolveMedia} onDetails={onDetails}/>;
}
const asChild=node=>({key:'message:'+node.message_id,messageId:node.message_id,node,
 record:{ts:node.lifecycle?.receipt_timestamp!=null?node.lifecycle.receipt_timestamp/1000:undefined,source_domain:node.source_domain,component:node.target,message:node.target||node.message_id,phase:'',level:'INFO',causal:node},records:[],mode:'record'});

export function CausalLogCard({item,expanded:controlled,onExpandedChange,resolveMedia,onDetails}){
 const [local,setLocal]=useState(false),expanded=controlled??local;
 const [detail,setDetail]=useState(null),[relations,setRelations]=useState(null);
 const [loading,setLoading]=useState(false),[error,setError]=useState(''),[summaryNode,setSummaryNode]=useState(null);
 const request=useRef(null);
 const id=item.messageId;
 const load=useCallback(async(kind='both',cursor=null)=>{
   request.current?.abort();const controller=new AbortController();request.current=controller;
   setLoading(true);setError('');
   try{
     const params={message_id:id,limit:'100'};
     const [d,r]=await Promise.all([
      kind==='children'?null:query({...params,...(cursor?{before_id:cursor}:{})},controller.signal),
      kind==='detail'?null:query({...params,relation:'children',...(cursor?{relation_cursor:cursor}:{})},controller.signal),
     ]);
     if(controller.signal.aborted)return;
     if(d)setDetail(old=>({...d,logs:kind==='detail'&&cursor?[...(old?.logs||[]),...d.logs]:d.logs,
       period_ends_unknown:kind==='detail'&&cursor?[...(old?.period_ends_unknown||[]),...(d.period_ends_unknown||[])]:d.period_ends_unknown}));
     if(r)setRelations(old=>({...r,nodes:kind==='children'&&cursor?[...(old?.nodes||[]),...r.nodes]:r.nodes,
       evidence_incomplete:r.evidence_incomplete||!!(kind==='children'&&cursor&&old?.evidence_incomplete)}));
   }catch(e){if(!controller.signal.aborted)setError(e.message);}
   finally{if(!controller.signal.aborted)setLoading(false);}
 },[id]);
 useEffect(()=>{if(expanded)load();return()=>request.current?.abort();},[expanded,load]);
 useEffect(()=>{
   if(item.node?.lifecycle||!id)return;
   const controller=new AbortController();
   query({message_id:id,relation:'subtree',limit:'1'},controller.signal)
     .then(page=>{if(!controller.signal.aborted)setSummaryNode(page.nodes.find(node=>node.message_id===id)||null);})
     .catch(()=>{}); // The open card exposes errors and can explicitly retry.
   return()=>controller.abort();
 },[id,item.node?.lifecycle]);
 const rows=[...new Map([...(item.records||[]),...(detail?.logs||[])].map(row=>[rowKey(row),row])).values()];
 const facts=causalCardFacts(summaryNode??item.node,rows);
 const knownChildren=[...(item.entries||[]).filter(entry=>entry.messageId)];
 const childMap=new Map(knownChildren.map(entry=>[entry.messageId,entry]));
 for(const node of relations?.nodes||[]){const old=childMap.get(node.message_id);childMap.set(node.message_id,old?{...old,node}:asChild(node));}
 const projection=projectCausalChildren(rows,[...childMap.values()],detail?.period_ends_unknown||[]);
 const base=item.record;
 const summary={...base,phase:'',message:base.message||item.node?.target||id};
 const renderChild=entry=><CausalLogCard key={entry.key} item={entry} resolveMedia={resolveMedia} onDetails={onDetails}/>;
 return <div data-causal-message={id}><LogCard record={summary}
    displayMode="lifecycle" startedAt={facts.startedAt} endedAt={facts.endedAt}
    outcome={facts.outcome} statusLabel={facts.label}
    expandable expanded={expanded} onExpandedChange={value=>onExpandedChange?onExpandedChange(value):setLocal(value)}
    resolveMedia={resolveMedia} onDetails={()=>onDetails?.(base)}
    childrenContent={<>
      {loading&&<p>正在读取内核日志…</p>}{error&&<p role="alert">{error}</p>}
      {relations?.evidence_incomplete&&<Badge tone="warning">关联证据不完整</Badge>}
      {relations?.anchor_missing&&<Badge tone="warning">锚点缺失</Badge>}
      {detail?.records_missed>0&&<Badge tone="warning">内核报告遗漏 {detail.records_missed}</Badge>}
      {projection.periods.map(period=><LogCard key={period.key} record={period.record} displayMode="lifecycle"
        startedAt={period.startedAt} endedAt={period.endedAt} outcome={period.outcome} statusLabel={period.label}
        expandable resolveMedia={resolveMedia} onDetails={onDetails} childrenContent={<>
          {period.rows.map(row=><RawLog key={rowKey(row)} row={row} resolveMedia={resolveMedia} onDetails={onDetails}/>)}
          {period.children.map(renderChild)}
        </>}/>)}
      {projection.children.map(renderChild)}
      {projection.rows.map(row=><RawLog key={rowKey(row)} row={row} resolveMedia={resolveMedia} onDetails={onDetails}/>)}
      {relations?.has_more&&<Button disabled={loading} size="small" onClick={()=>load('children',relations.next_relation_cursor)}>更多子调用</Button>}
      {detail?.has_more&&<Button disabled={loading} size="small" onClick={()=>load('detail',detail.next_before_id)}>更多日志</Button>}
      <Button size="small" variant="ghost" disabled={loading} onClick={()=>load()}>刷新此卡片</Button>
    </>}
 /></div>;
}
