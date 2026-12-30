import {logKey,filterLogs} from './log-model.mjs';
export {phaseInfo} from './log-model.mjs';
export const isOrdinaryLog=row=>!row.causal?.event||row.causal.event==='log';

// Only the kernel's message identity groups records. A text phase/key/time is not a causal edge.
export function buildLogCards(rows,{progress=[],filters={}}={}) {
  const groups=new Map(),plain=[],seen=new Set();
  for(const row of rows){
    const identity=row.causal?.event_id||logKey(row);
    if(seen.has(identity))continue;
    seen.add(identity);
    const id=row.causal?.message_id;
    if(!id&&row.causal?.event&&row.causal.event!=='log')continue;
    if(!id){plain.push({key:logKey(row),record:row,records:[row],mode:'record'});continue;}
    if(!groups.has(id))groups.set(id,[]);
    groups.get(id).push(row);
  }
  // A lifecycle fact may enrich a card, but cannot create a card by itself.
  // In particular, QueryLogs observations must never trigger another QueryLogs.
  const cards=[...groups].flatMap(([id,records])=>{
    const ordered=[...records].sort((a,b)=>b.ts-a.ts||(b.id??0)-(a.id??0));
    const ordinary=ordered.filter(isOrdinaryLog);
    if(!ordinary.length)return [];
    const node=ordered.find(row=>row.causal?.attribution==='verified')?.causal||ordinary[0].causal;
    return [{key:'message:'+id,messageId:id,node,record:ordinary[0],records:ordered,mode:'record',entries:[]}];
  });
  const byId=new Map(cards.map(item=>[item.messageId,item]));
  const children=new Set();
  for(const item of cards){
    const parent=item.node?.attribution==='verified'&&byId.get(item.node.source_message_id);
    if(parent&&parent!==item){parent.entries.push(item);children.add(item.messageId);}
  }
  const matches=(card,seen=new Set())=>{
    if(seen.has(card.key))return false;seen.add(card.key);
    return filterLogs(card.records.filter(isOrdinaryLog),filters).length||card.entries?.some(child=>matches(child,seen));
  };
  for(const row of progress)plain.push({key:'progress:'+JSON.stringify([row.source_domain,row.key]),record:row,records:[row],mode:'progress'});
  return [...cards.filter(card=>!children.has(card.messageId)),...plain].filter(card=>matches(card)).sort((a,b)=>b.record.ts-a.record.ts);
}

const outcomes={completed:'completed',execution_failed:'failed',contract_invalid:'failed',target_invalid:'failed',failed:'failed',cancelled:'cancelled',interrupted:'interrupted'};
const labels={completed:'已完成',execution_failed:'执行失败',contract_invalid:'契约拒绝',target_invalid:'目标无效',failed:'已失败',cancelled:'已取消',interrupted:'已中断',sent:'已发送',received:'已接收',started:'运行中'};
const numeric=value=>typeof value==='number'&&Number.isFinite(value);
export function causalCardFacts(node,rows){
  const statuses=rows.filter(row=>row.causal?.event==='message_status').map(row=>row.causal);
  if(node?.lifecycle?.status)statuses.push(node.lifecycle);
  if(node?.event==='submission_rejected'&&node.status)statuses.push(node);
  const ordered=statuses.sort((a,b)=>(a.receipt_timestamp??0)-(b.receipt_timestamp??0)||(a.sequence??0)-(b.sequence??0));
  const terminal=ordered.findLast(meta=>outcomes[meta.status]),latest=terminal||ordered.at(-1);
  const start=ordered.find(meta=>meta.status==='sent');
  return {outcome:outcomes[latest?.status]||'unknown',label:labels[latest?.status]||latest?.status||'状态待确认',
    startedAt:numeric(start?.receipt_timestamp)&&(!terminal||numeric(terminal.receipt_timestamp))?start.receipt_timestamp/1000:undefined,
    endedAt:terminal&&numeric(terminal.receipt_timestamp)?terminal.receipt_timestamp/1000:undefined};
}
export function projectCausalChildren(rows,children,unknownEnds=[]){
  const periods=new Map(),loose=[];
  for(const row of rows){
    const id=row.causal?.period_instance;
    if(id==null){if(isOrdinaryLog(row))loose.push(row);continue;}
    const key=JSON.stringify([row.causal.kernel_instance,row.causal.producer_generation,id]);
    if(!periods.has(key))periods.set(key,{key,instance:id,generation:row.causal.producer_generation,rows:[],children:[]});
    periods.get(key).rows.push(row);
  }
  const direct=[];
  for(const child of children){
    if(!child.records?.some(isOrdinaryLog))continue;
    const node=child.node;
    const matches=[...periods.values()].filter(period=>node?.attribution==='verified'&&node.source_period_instance===period.instance&&node.source_generation===period.generation);
    if(matches.length===1)matches[0].children.push(child);else direct.push(child);
  }
  return {rows:loose.sort((a,b)=>b.ts-a.ts),children:direct,periods:[...periods.values()].map(period=>{
    const start=period.rows.find(row=>row.causal.event==='period_start');
    const end=period.rows.find(row=>['period_finish','period_interrupted'].includes(row.causal.event));
    const fact=start||end||period.rows[0],state=end?.causal.scope_status;
    const ordinary=period.rows.filter(isOrdinaryLog);
    const record=ordinary[0]||period.children[0]?.record||fact;
    const unknown=unknownEnds.some(item=>item.message_id===fact.causal.message_id&&item.period_instance===period.instance);
    return {...period,rows:ordinary,record:{...record,phase:'',message:fact.causal.period_name||'周期'},startedAt: end?start?.ts:undefined,endedAt:end?.ts,
      outcome:outcomes[state]||'unknown',label:unknown?'结束证据缺失':labels[state]||state||(start?'已观察到开始':'开始证据缺失')};
  }).filter(period=>period.rows.length||period.children.length)};
}
