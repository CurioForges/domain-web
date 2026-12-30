let streamSequence=0;
export function logKey(row){
  if(row.id!==undefined&&row.id!==null)return `log:${row.id}`;
  if(row.stream_key)return row.stream_key;
  return JSON.stringify([row.source_domain??null,row.ts,row.level,row.layer,row.component,row.phase,row.message]);
}
export function updateProgress(map,row){
  if(!row.key)return;
  // Progress keys are scoped by their emitting domain in the Kernel. Keep the
  // same identity here so two domains using the same local key do not replace
  // or close one another's card. Preserve the old key shape for legacy records
  // without source_domain.
  const key=row.source_domain==null?row.key:JSON.stringify([row.source_domain,row.key]);
  map.delete(key);map.set(key,row);
  for(const done of [false,true]){
    const items=[...map].filter(([,p])=>progressIsTerminal(p)===done);
    for(const [key] of items.slice(0,Math.max(0,items.length-(done?32:128))))map.delete(key);
  }
}
const PROGRESS_STATES=new Set(['running','completed','failed','cancelled']);
function progressIsTerminal(row){
  if(row.state!=null)return row.state==='completed'||row.state==='failed'||row.state==='cancelled';
  return !!(row.done||row.failed||row.cancelled||row.interrupted);
}
function sameRecord(left,right){
  return JSON.stringify(left)===JSON.stringify(right);
}
function recordSignature(row){
  if(row.causal?.event_id)return 'causal:'+row.causal.event_id;
  return JSON.stringify([row.source_domain??null,row.ts,row.level??null,row.layer??null,row.component??null,row.phase??null,row.message]);
}
function compareRows(left,right){
  const time=left.ts-right.ts;
  if(time)return time;
  if(left.id!=null&&right.id!=null)return left.id-right.id;
  if(left.id!=null)return 1;
  if(right.id!=null)return -1;
  return String(left.stream_key??'').localeCompare(String(right.stream_key??''));
}
export function mergeLogs(map,incoming,origin,capacity=2000){
  const pendingLive=origin==='history'?new Map():null;
  if(pendingLive){
    for(const [key,row] of map){
      if(row.id!=null||!row.seen_live)continue;
      const signature=recordSignature(row),bucket=pendingLive.get(signature)||{keys:[],index:0};
      bucket.keys.push(key);
      pendingLive.set(signature,bucket);
    }
  }
  for(const row of incoming){
    if(!row||typeof row.ts!=='number'||typeof row.message!=='string')throw new Error('收到无效的结构化日志');
    let old;
    if(row.id!==undefined&&row.id!==null){
      const key=logKey(row);
      old=map.get(key);
      // Live events can arrive before journal import assigns them persistent IDs.
      // Reconcile one matching event at a time so identical records remain distinct.
      if(!old&&origin==='history'){
        const bucket=pendingLive.get(recordSignature(row));
        while(bucket&&bucket.index<bucket.keys.length){
          const liveKey=bucket.keys[bucket.index++];
          const candidate=map.get(liveKey);
          if(candidate?.id==null&&candidate.seen_live){old=candidate;map.delete(liveKey);break;}
        }
      }
    } else old=origin==='stream'&&row.stream_key?map.get(row.stream_key):undefined;
    const streamKey=row.id==null?(row.stream_key??`live:${++streamSequence}`):undefined;
    const next={...old,...row,id:row.id??old?.id??null,...(streamKey?{stream_key:streamKey}:{}),seen_live:origin==='stream'||!!old?.seen_live};
    const key=logKey(next);
    if(!old||!sameRecord(old,next))map.set(key,next);
  }
  const sorted=[...map.entries()].sort((a,b)=>compareRows(a[1],b[1]));
  const removed=Math.max(0,sorted.length-capacity);for(const [key] of sorted.slice(0,removed))map.delete(key);
  return {rows:sorted.slice(removed).map(([,row])=>row),removed};
}
// 内核与 SDK 存的是小写级别（info/warn/error），界面选项是大写；WARN 与 WARNING 视为同一级。
const LEVEL_ALIAS={WARN:'WARNING',ERR:'ERROR',CRIT:'CRITICAL',FATAL:'CRITICAL'};
export const normalizeLevel=value=>{const upper=String(value||'').trim().toUpperCase();return LEVEL_ALIAS[upper]||upper;};

export function filterLogs(rows,{level='',source='',layer='',component='',query=''}){
  const needle=query.trim().toLowerCase();
  const wantedLevel=normalizeLevel(level);
  return rows.filter(row=>(!wantedLevel||normalizeLevel(row.level)===wantedLevel)&&(!source||(row.source_domain||'unknown')===source)&&(!layer||row.layer===layer)&&(!component||row.component===component)&&(!needle||[row.source_domain,row.message,row.phase,row.layer,row.component].join(' ').toLowerCase().includes(needle)));
}
export function phaseInfo(phase=''){
  const match=phase.match(/^(?:([^:]+):)?(start|finish|fail|cancel|interrupted)(?::(.+))?$/);
  return match?{kind:match[1]||'',status:match[2],id:match[3]||''}:null;
}
export function phaseState(phase=''){
  const status=phaseInfo(phase)?.status;
  if(['fail','cancel','interrupted'].includes(status))return {label:status==='cancel'?'已取消':status==='interrupted'?'已中断':'已失败',tone:'danger'};
  if(status==='start')return {label:'开始',tone:'warning'};
  if(status==='finish')return {label:'已完成',tone:'success'};
  return {label:'阶段',tone:'neutral'};
}
export function progressState(row){
  if(row.state!=null){
    if(!PROGRESS_STATES.has(row.state))return {label:'状态未知',tone:'warning',value:typeof row.frac==='number'&&Number.isFinite(row.frac)?Math.round(Math.max(0,Math.min(1,row.frac))*100):undefined,indeterminate:typeof row.frac!=='number'||!Number.isFinite(row.frac)};
    if(row.state==='failed'||row.state==='cancelled')return {label:row.state==='cancelled'?'已取消':'已失败',tone:'danger',value:typeof row.frac==='number'&&Number.isFinite(row.frac)?Math.round(Math.max(0,Math.min(1,row.frac))*100):undefined,indeterminate:false};
    if(row.state==='completed')return {label:'已完成',tone:'success',value:100,indeterminate:false};
    if(row.waiting)return {label:'等待资源',tone:'warning',indeterminate:true};
    if(typeof row.frac==='number'&&Number.isFinite(row.frac))return {label:'执行中',tone:'warning',value:Math.round(Math.max(0,Math.min(1,row.frac))*100),indeterminate:false};
    return {label:'处理中',tone:'neutral',indeterminate:true};
  }
  if(row.cancelled||row.failed)return {label:row.cancelled?'已取消':'已失败',tone:'danger',value:typeof row.frac==='number'?Math.round(Math.max(0,Math.min(1,row.frac))*100):undefined,indeterminate:false};
  if(row.state_unknown)return {label:'状态待确认',tone:'warning',value:Math.round(Math.max(0,Math.min(1,row.frac??0))*100),indeterminate:false};
  if(row.interrupted)return {label:'已中断',tone:'danger',value:Math.round(Math.max(0,Math.min(1,row.frac??0))*100),indeterminate:false};
  if(row.done)return {label:'已完成',tone:'success',value:100,indeterminate:false};
  if(row.waiting)return {label:'等待资源',tone:'warning',indeterminate:true};
  if(typeof row.frac==='number'&&Number.isFinite(row.frac))return {label:'执行中',tone:'warning',value:Math.round(Math.max(0,Math.min(1,row.frac))*100),indeterminate:false};
  return {label:'处理中',tone:'neutral',indeterminate:true};
}

