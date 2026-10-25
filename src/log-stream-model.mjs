import {logKey, filterLogs} from './log-model.mjs';
import {logCardMode} from './log-card-model.mjs';
export function phaseInfo(phase='') {
  const match=phase.match(/^(?:([^:]+):)?(start|finish|fail|cancel|interrupted)(?::(.+))?$/);
  return match?{kind:match[1]||'',status:match[2],id:match[3]||''}:null;
}
// Projection only: all original records stay intact and available in details/export.
export function buildLogCards(rows, {progress=[],runtime=null,filters={},aggregateBatches=true}={}) {
  const items=[],open=new Map();
  // Older batches have no log envelope; the engine's own invocation audit supplies exact boundaries.
  const input=[...rows];
  for(const invocation of aggregateBatches?(runtime?.invocations||[]):[]){
    if(!(invocation.batch_size>1)||!Number.isFinite(invocation.started_at))continue;
    if(rows.some(row=>row.phase===`batch:start:${invocation.call_id}`))continue;
    const relevant=rows.some(row=>row.source_domain==='engines'&&row.component===invocation.engine&&row.ts>=invocation.started_at&&row.ts<=(invocation.finished_at??Infinity));
    if(!relevant)continue;
    const base={source_domain:'engines',component:invocation.engine,level:'INFO',audit_projection:true};
    input.push({...base,ts:invocation.started_at,phase:`batch:start:${invocation.call_id}`,message:`批量执行，共 ${invocation.batch_size} 项（引擎调用审计）`});
    if(Number.isFinite(invocation.finished_at))input.push({...base,ts:invocation.finished_at,phase:`batch:${({succeeded:'finish',cancelled:'cancel'})[invocation.status]||'fail'}:${invocation.call_id}`,message:`批量执行 ${invocation.status}，共 ${invocation.batch_size} 项（引擎调用审计）`});
  }
  for(const row of input.sort((a,b)=>a.ts-b.ts||(a.id||0)-(b.id||0))) {
    const phase=phaseInfo(row.phase);
    if(!phase){items.push({key:logKey(row),record:row,records:[row],mode:logCardMode(row)});continue;}
    const identity=JSON.stringify([row.source_domain,row.component,phase.kind,phase.id]);
    let item=open.get(identity);
    if(phase.status==='start') {
      // Legacy phases have no operation ID; pair FIFO within source/component/kind only.
      if(!phase.id||!item){item={key:`op:${identity}:${row.id??row.ts}`,record:row,records:[],mode:'lifecycle',kind:phase.kind,opId:phase.id,startedAt:row.ts};items.push(item);}
      if(!open.has(identity))open.set(identity,item);
      item.records.push(row);
    } else {
      if(!item){item={key:`op:${identity}:${row.id??row.ts}`,record:row,records:[],mode:'lifecycle',kind:phase.kind,opId:phase.id};items.push(item);}
      item.record=row;item.records.push(row);item.endedAt=row.ts;item.outcome=phase.status==='finish'?'completed':phase.status==='cancel'?'cancelled':phase.status==='fail'?'failed':'interrupted';
      if(item.startedAt==null){const elapsed=row.message.match(/耗时\s*[=:：]?\s*(\d+(?:\.\d+)?)\s*(?:秒|s)/);if(elapsed){item.startedAt=row.ts-Number(elapsed[1]);item.durationSource='log_message';}}
      open.delete(identity);
      if(!phase.id){const next=items.find(i=>i!==item&&i.endedAt==null&&i.key.startsWith(`op:${identity}:`));if(next)open.set(identity,next);}
    }
  }
  // Batch lifecycle owns nested inference/load rows, not unrelated components or plain diagnostics.
  const batches=items.filter(i=>i.kind==='batch');
  const hidden=new Set();
  for(const batch of batches)for(const item of items){
    if(item===batch||item.kind==='batch')continue;
    if(item.record.source_domain===batch.record.source_domain&&item.record.component===batch.record.component&&item.record.ts>=batch.startedAt&&item.record.ts<=(batch.endedAt??Infinity)){
      batch.records.push(...item.records);hidden.add(item);
    }
  }
  for(const item of items){
    if(item.mode!=='lifecycle'||item.endedAt!=null)continue;
    const audit=(runtime?.invocations||[]).find(r=>r.call_id===item.opId&&Number.isFinite(r.finished_at));
    if(audit){item.endedAt=audit.finished_at;item.outcome=({succeeded:'completed',cancelled:'cancelled'})[audit.status]||'failed';continue;}
    const state=runtime?.domains?.find(d=>d.domain_id===item.record.source_domain);
    const checked=runtime?.checked_at;
    // Never use a stale snapshot to terminate a newly started operation.
    if(checked==null||checked<item.startedAt)continue;
    if((state&&String(state.status).toLowerCase()!=='active')||(Array.isArray(runtime?.domains)&&!state)){
      item.endedAt=checked;item.outcome='interrupted';item.estimatedEnd=true;
    } else if(item.record.source_domain==='engines'&&runtime.engines){
      const engine=runtime.engines;
      const active=engine.executions;
      const matching=Array.isArray(active)?active.some(e=>(e.component==null||e.component===item.record.component)&&(e.started_at==null||e.started_at<=item.startedAt)):engine.active_calls>0;
      if(!matching){item.endedAt=checked;item.outcome='interrupted';item.estimatedEnd=true;}
    }
    if(item.endedAt==null&&runtime?.error){item.outcome='unknown';item.frozenAt=checked;}
  }
  for(const row of progress){
    const batch=batches.find(b=>b.record.source_domain===row.source_domain&&row.key===`batch:${b.opId}`);
    if(batch){batch.progress=row;continue;}
    const domain=runtime?.domains?.find(d=>d.domain_id===row.source_domain);
    const ended=runtime?.checked_at>=row.ts&&((domain&&String(domain.status).toLowerCase()!=='active')||(row.source_domain==='engines'&&runtime.engines?.active_calls===0));
    const record=!row.done&&ended?{...row,interrupted:true}:!row.done&&runtime?.error?{...row,state_unknown:true}:row;
    items.push({key:`progress:${row.source_domain}:${row.key}`,record,records:[row],mode:'progress'});
  }
  for(const batch of batches){
    const audit=(runtime?.invocations||[]).find(r=>r.call_id===batch.opId);
    const active=runtime?.engines?.executions?.find(r=>r.call_id===batch.opId);
    const total=audit?.batch_size??active?.batch_size??Number(batch.record.message.match(/共\s*(\d+)\s*项/)?.[1]);
    const completed=batch.outcome==='completed'?total:(active?.completed_items??audit?.completed_items??(Number.isFinite(batch.progress?.frac)&&total>0?Math.round(batch.progress.frac*total):null));
    const fraction=Number.isFinite(completed)&&total>0?completed/total:(batch.progress?.frac??null);
    const summary=Number.isFinite(completed)&&total>0?`${completed} / ${total} 项`:total>0?`共 ${total} 项 · 已完成数量未知`:'批量执行';
    batch.key=`batch:${batch.record.source_domain}:${batch.opId}`;
    batch.mode='progress';
    batch.entries=buildLogCards(batch.records.filter(r=>!r.audit_projection&&phaseInfo(r.phase)?.kind!=='batch'),{runtime,aggregateBatches:false});
    batch.record={...batch.record,key:`batch:${batch.opId}`,ephemeral:true,frac:fraction,
      done:batch.outcome==='completed',cancelled:batch.outcome==='cancelled',failed:batch.outcome==='failed',
      interrupted:batch.outcome==='interrupted',state_unknown:batch.outcome==='unknown',message:summary};
  }
  return items.filter(i=>!hidden.has(i)&&i.records.some(r=>filterLogs([r],filters).length)).sort((a,b)=>{
    const running=i=>(i.mode==='lifecycle'||i.kind==='batch')&&i.endedAt==null&&i.outcome!=='unknown';
    return Number(running(b))-Number(running(a))||(b.endedAt??b.record.ts)-(a.endedAt??a.record.ts);
  });
}
