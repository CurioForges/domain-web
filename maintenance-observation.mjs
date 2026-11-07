import {SseChannel} from './sse-channel.mjs';
import {kernelRateSample} from './src/maintenance-model.mjs';

const STATE_EVENTS=new Set(['DomainStateSnapshot','DomainStatusChanged']);
const TERMINAL_PROGRESS=new Set(['completed','failed','cancelled']);
const text=(value,max=512)=>String(value??'').slice(0,max);
function details(value) {
  if(value==null) return value;
  const encoded=JSON.stringify(value);
  return encoded.length<=2048?value:{preview:encoded.slice(0,2048),truncated:true};
}
function messageRecord(event) {
  return Object.fromEntries(['event_id','timestamp','logical_id','message_id','source_domain','target','seq','message_type','status'].map(key=>[key,typeof event[key]==='string'?text(event[key]):event[key]]).concat([['details',details(event.details)]]));
}
class DisplayWindow {
  constructor(maxRows,maxBytes){this.rows=[];this.maxRows=maxRows;this.maxBytes=maxBytes;this.bytes=0;}
  push(value) {
    const bytes=Buffer.byteLength(JSON.stringify(value));
    if(bytes>this.maxBytes) return;
    this.rows.push({value,bytes});this.bytes+=bytes;
    while(this.rows.length>this.maxRows||this.bytes>this.maxBytes) this.bytes-=this.rows.shift().bytes;
  }
  values(){return this.rows.map(row=>row.value);}
}

/** Bounded Web display windows, not a ledger or a reliable result receiver. */
export class MaintenanceObservation {
  constructor(domain) {
    this.domain=domain;this.channel=new SseChannel('maintenance observations');
    this.startedAt=Date.now();this.revision=0;this.timer=null;
    this.messages=new DisplayWindow(240,48*1024);
    this.telemetry=new DisplayWindow(100,20*1024);
    this.notifications=new DisplayWindow(50,20*1024);
    this.messageRates=new Map();this.sentMessages=new Map();this.lastRatePruneSecond=0;this.kernelRates=new Map();this.kernelCounters=null;this.kernelLatest=null;    this.progress=new Map();this.progressRevision=0;this.progressMutations=new Map();
    domain.onObservation(event=>{
      if(event?.stats) this.acceptStats(event.stats);
      if(!event?.message_id||STATE_EVENTS.has(event.message_type)) return;
      this.messages.push(messageRecord(event));
      if(String(event.status||'').replaceAll('_','').toLowerCase()==='sent'){
        const source=text(event.source_domain||'');
        const messageKey=JSON.stringify([source,event.message_id]);
        const second=Math.floor((Number.isFinite(event.timestamp)?event.timestamp:Date.now())/1000);
        if(!this.sentMessages.has(messageKey)){
          this.sentMessages.set(messageKey,second);
          const rateKey=JSON.stringify([second,source]);
          this.messageRates.set(rateKey,(this.messageRates.get(rateKey)||0)+1);
        }
      }
      const nowSecond=Math.floor(Date.now()/1000);
      if(nowSecond>this.lastRatePruneSecond){
        this.lastRatePruneSecond=nowSecond;
        const oldest=nowSecond-120;
        for(const [key,second] of this.sentMessages)if(second<oldest)this.sentMessages.delete(key);
        for(const key of this.messageRates.keys())if(JSON.parse(key)[0]<oldest)this.messageRates.delete(key);
      }
      while(this.sentMessages.size>20000)this.sentMessages.delete(this.sentMessages.keys().next().value);
      while(this.messageRates.size>1200)this.messageRates.delete(this.messageRates.keys().next().value);
      this.changed();
    });
    domain.onTelemetry(event=>{
      this.telemetry.push({received_at:Date.now(),source_domain:text(event.source_domain),metric_name:text(event.metric_name||event.name),name:text(event.name),value:event.value,tags:details(event.tags)});this.changed();
    });
    domain.onNotify(event=>{
      this.notifications.push({received_at:Date.now(),notification_type:text(event.notification_type),source_domain:text(event.source_domain),severity:text(event.severity),message:text(event.message,1024),details:details(event.details),params:details(event.params)});this.changed();
    });
    domain.onLog(record=>{if(record?.key){
      const key=JSON.stringify([record.source_domain||'',record.key]);
      this.progressMutations.delete(key);this.progressMutations.set(key,++this.progressRevision);
      while(this.progressMutations.size>160)this.progressMutations.delete(this.progressMutations.keys().next().value);
      this.acceptProgress(record);this.changed();
    }});
  }
  acceptStats(payload) {
    if (!payload || typeof payload !== 'object') return;
    // 内核重启会让累计计数归零：换实例即重置基线，避免把归零算成负增量。
    if (payload.kernel_instance && this.kernelInstance && payload.kernel_instance !== this.kernelInstance) {
      this.kernelRates.clear();
      this.kernelCounters = null;
      this.kernelLatest = null;
    }
    if (payload.kernel_instance) this.kernelInstance = payload.kernel_instance;
    const current = {
      second: Math.floor(Date.now() / 1000),
      sent: Number(payload.sent_total),
      done: Number(payload.terminal_total),
      emitted: Number(payload.emitted_total),
      dropped: Number(payload.dropped_total),
    };
    if (!Number.isFinite(current.sent) || !Number.isFinite(current.done)) return;
    // kernelCounters 是"本秒起点"的累计值，只在秒边界推进；同一秒内的后续事件只刷新
    // kernelLatest 供展示。否则相邻事件之间的增量只有 1～2 条，会把 500 条/秒画成 1 条/秒。
    if (!this.kernelCounters) {
      this.kernelCounters = { ...current };
      this.kernelLatest = { ...current, received_at: Date.now() };
      this.changed();
      return;
    }
    const span = current.second - this.kernelCounters.second;
    const sample = span > 0 ? kernelRateSample(this.kernelCounters, current, current.second) : null;
    if (span > 0) this.kernelCounters = { ...current };
    this.kernelLatest = { ...current, received_at: Date.now() };
    if (sample) {
      this.kernelRates.delete(sample.second);
      this.kernelRates.set(sample.second, sample);
      const oldest = sample.second - 120;
      for (const second of this.kernelRates.keys()) if (second < oldest) this.kernelRates.delete(second);
      while (this.kernelRates.size > 120) this.kernelRates.delete(this.kernelRates.keys().next().value);
    }
    this.changed();
  }

  acceptProgress(record) {
    const key=JSON.stringify([record.source_domain||'',record.key]);
    // done is terminal compatibility only, never evidence of success.
    if(TERMINAL_PROGRESS.has(String(record.state).toLowerCase())||record.done) {this.progress.delete(key);return;}
    const value={source_domain:text(record.source_domain),key:text(record.key),message:text(record.message),frac:typeof record.frac==='number'?record.frac:null,waiting:!!record.waiting,state:record.state||'running',ts:record.ts};
    this.progress.delete(key);this.progress.set(key,value);
    while(this.progress.size>80||Buffer.byteLength(JSON.stringify([...this.progress.values()]))>32*1024) this.progress.delete(this.progress.keys().next().value);
  }
  changed() {
    this.revision++;
    if(this.closed||this.timer||!this.channel.clients.size) return;
    // Coalesce redraws only; this timer does not query the Kernel or business domains.
    this.timer=setTimeout(()=>{this.timer=null;this.channel.publish('snapshot',this.snapshot());},250);
    this.timer.unref?.();
  }
  snapshot() {
    return {started_at:this.startedAt,revision:this.revision,messages:this.messages.values(),message_rates:[...this.messageRates].map(([key,count])=>{const [second,source_domain]=JSON.parse(key);return {second,source_domain,count};}),kernel_rates:[...this.kernelRates.values()],kernel_counters:this.kernelLatest||this.kernelCounters,progress:[...this.progress.values()],telemetry:this.telemetry.values(),notifications:this.notifications.values()};
  }
  async activeProgress() {
    const revision=this.progressRevision;
    const result=await this.domain.queryProgress();
    // Merge untouched keys while retaining newer updates and terminal tombstones.
    // If the bounded mutation window was exceeded, retain the live window instead.
    if(this.progressRevision-revision<=160){
      const rows=result.progress||[];
      const keys=new Set(rows.map(row=>JSON.stringify([row.source_domain||'',row.key])));
      for(const key of this.progress.keys()) if(!keys.has(key)&&(this.progressMutations.get(key)||0)<=revision)this.progress.delete(key);
      for(const row of rows){const key=JSON.stringify([row.source_domain||'',row.key]);if((this.progressMutations.get(key)||0)<=revision)this.acceptProgress(row);}
      this.changed();
    }
    return {progress:[...this.progress.values()],count:this.progress.size,revision:this.revision,started_at:this.startedAt};
  }
  async history(params) {
    const allowed=new Set(['message_id','target','source_domain','limit']);
    if([...params.keys()].some(key=>!allowed.has(key))) throw Object.assign(new Error('仅支持 message_id、target、source_domain、limit'),{httpStatus:400});
    const limit=Number(params.get('limit')||100);
    if(!Number.isInteger(limit)||limit<1||limit>500) throw Object.assign(new Error('limit 必须在 1–500 之间'),{httpStatus:400});
    const options={limit};
    for(const key of ['message_id','target','source_domain']) if(params.get(key)) options[key]=params.get(key);
    const events=(await this.domain.queryObserver(options))?.events??[];
    const window=new DisplayWindow(500,96*1024);
    for(const event of events) if(event?.message_id&&!STATE_EVENTS.has(event.message_type)) window.push(messageRecord(event));
    return {events:window.values(),source:'kernel.observer',queried_at:Date.now(),scope:'bounded_recent_memory'};
  }
  connect(req,res) {
    if(this.channel.connect(req,res)) this.channel.send(res,'snapshot',this.snapshot());
  }
  close(){this.closed=true;clearTimeout(this.timer);this.timer=null;this.channel.close();}
}
