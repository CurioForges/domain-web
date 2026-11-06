export const lifecycleStatus=value=>String(value||'').replaceAll('_','').toLowerCase();
export const lifecycleLabels={sent:'已发送',received:'已接收',started:'已开始',completed:'已完成',targetinvalid:'目标无效',executionfailed:'执行失败'};
export function messageChains(events=[]) {
  const groups=new Map();
  for(const event of events) {
    if(!event.message_id||['DomainStateSnapshot','DomainStatusChanged'].includes(event.message_type)) continue;
    const group=groups.get(event.message_id)||{id:event.message_id,events:[]};
    if(!group.events.some(row=>event.event_id!=null?row.event_id===event.event_id:row.seq===event.seq&&row.timestamp===event.timestamp&&row.status===event.status))group.events.push(event);
    groups.set(event.message_id,group);
  }
  return [...groups.values()].map(group=>{
    const events=[...group.events].sort((a,b)=>(Number(a.timestamp)||0)-(Number(b.timestamp)||0)||(Number(a.seq)||0)-(Number(b.seq)||0));
    const latest=events.at(-1),sent=events.find(event=>lifecycleStatus(event.status)==='sent');
    const terminal=events.find(event=>['completed','targetinvalid','executionfailed'].includes(lifecycleStatus(event.status)));
    const elapsed=sent&&terminal&&Number.isFinite(sent.timestamp)&&Number.isFinite(terminal.timestamp)&&terminal.timestamp>=sent.timestamp?terminal.timestamp-sent.timestamp:null;
    return {...group,events,latest,elapsed,source:latest.source_domain,target:latest.target};
  }).sort((a,b)=>(Number(b.latest.timestamp)||0)-(Number(a.latest.timestamp)||0));
}
export function latestMetrics(records=[]) {
  const groups=new Map();
  for(const record of records) {
    const tags=record.tags&&typeof record.tags==='object'?Object.fromEntries(Object.entries(record.tags).sort(([a],[b])=>a.localeCompare(b))):record.tags;
    const key=JSON.stringify([record.source_domain,record.metric_name,tags]);
    const previous=groups.get(key);
    groups.set(key,{...record,id:key,samples:(previous?.samples||0)+1});
  }
  return [...groups.values()].reverse();
}

export function messageRateSeries(records=[],now=Date.now(),seconds=60,source='') {
  const current=Math.floor(now/1000);
  const first=current-seconds+1;
  const buckets=Array.from({length:seconds},(_,index)=>({second:first+index,count:0}));
  const bySecond=new Map(buckets.map(bucket=>[bucket.second,bucket]));
  for(const record of records){
    const second=Number(record.second);
    if(!Number.isInteger(second)||second<first||second>current||(source&&record.source_domain!==source))continue;
    bySecond.get(second).count+=Number(record.count)||0;
  }
  const total=buckets.reduce((sum,bucket)=>sum+bucket.count,0);
  return {buckets,total,current:buckets.at(-1)?.count||0,peak:Math.max(0,...buckets.map(bucket=>bucket.count))};
}

// 内核累计计数的一秒采样：差值才是真实投递速率，不依赖有损的观察流。
export function kernelRateSample(previous,current,second) {
  if(!previous||!current||!Number.isInteger(second))return null;
  const span=second-previous.second;
  if(!(span>0))return null;
  const delta=key=>Math.max(0,Math.round(((Number(current[key])||0)-(Number(previous[key])||0))/span));
  return {second,sent:delta('sent'),done:delta('done'),dropped:Number.isFinite(current.dropped)?current.dropped:null};
}

export function lifecycleCounts(events=[],source='') {
  const counts={sent:0,received:0,started:0,completed:0,targetinvalid:0,executionfailed:0};
  for(const chain of messageChains(events)){
    if(source&&chain.source!==source)continue;
    const status=lifecycleStatus(chain.latest.status);
    if(Object.hasOwn(counts,status))counts[status]++;
  }
  return counts;
}

export function messageTypeComposition(events=[],source='') {
  const categories=[
    {key:'ping',label:'Ping',description:'目标为 *.ping'},
    {key:'queryHandlers',label:'QueryHandlers',description:'处理器注册表查询'},
    {key:'business',label:'业务调用',description:'域处理器之间的调用'},
    {key:'kernel',label:'内核调用',description:'kernel.* 其他请求'},
    {key:'other',label:'其他',description:'目标无法归类'},
  ];
  const counts=Object.fromEntries(categories.map(category=>[category.key,0]));
  for(const chain of messageChains(events)){
    if(source&&chain.source!==source)continue;
    const target=String(chain.target||'').toLowerCase();
    const type=String(chain.latest.message_type||'').replaceAll('_','').toLowerCase();
    const category=/(^|\.)ping$/.test(target)?'ping':type==='queryhandlers'?'queryHandlers':target.startsWith('kernel.')?'kernel':target.includes('.')?'business':'other';
    counts[category]++;
  }
  const total=Object.values(counts).reduce((sum,count)=>sum+count,0);
  return {total,categories:categories.map(category=>({...category,count:counts[category.key],percentage:total?counts[category.key]/total*100:0}))};
}
