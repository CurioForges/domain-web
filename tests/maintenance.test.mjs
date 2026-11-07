import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {MaintenanceObservation} from '../maintenance-observation.mjs';
import {latestMetrics,lifecycleCounts,messageChains,messageRateSeries,messageTypeComposition,kernelRateSample} from '../src/maintenance-model.mjs';
import {resolvePageRoute} from '../src/route-manifest.mjs';
function setup() {
  const callbacks={},queries=[];
  const domain={
    onObservation:callback=>callbacks.observation=callback,onTelemetry:callback=>callbacks.telemetry=callback,
    onNotify:callback=>callbacks.notification=callback,onLog:callback=>callbacks.log=callback,
    queryObserver:async options=>{queries.push(options);return {events:[{event_id:1,message_id:'msg_a',status:'Completed',timestamp:10}]};},
    queryProgress:async()=>({progress:[{source_domain:'engines',key:'load',frac:0.3}]}),
    queryRuntime:async()=>({ledger:{sent_total:100,terminal_total:90},observations:{dropped_total:7}}),
  };
  return {view:new MaintenanceObservation(domain),domain,callbacks,queries};
}
test('maintenance has a formal route and bounded display windows isolated from domain-state events',()=>{
  assert.equal(resolvePageRoute('/maintenance').page,'maintenance');
  const {view,callbacks}=setup();
  callbacks.observation({message_type:'DomainStatusChanged',message_id:'state',details:{}});
  assert.equal(view.snapshot().messages.length,0);
  for(let i=0;i<1000;i++)callbacks.observation({message_id:'msg_'+i,event_id:i,status:'Sent',details:{large:'x'.repeat(10000)}});
  for(let i=0;i<200;i++)callbacks.telemetry({source_domain:'engines',metric_name:'latency',value:i,tags:{engine:'ocr'}});
  callbacks.notification({source_domain:'engines',severity:'warning',details:{details:{used_percent:91.5}}});
  for(let i=0;i<500;i++)callbacks.log({source_domain:'engines',key:'progress'+i,message:'中'.repeat(1024)});
  const snapshot=view.snapshot();
  assert.ok(snapshot.messages.length<=240&&snapshot.telemetry.length<=100&&snapshot.progress.length<=80);
  assert.ok(Buffer.byteLength(JSON.stringify(snapshot))<256*1024);
  assert.equal(snapshot.messages.at(-1).details.truncated,true);
  assert.equal(snapshot.notifications[0].details.details.used_percent,91.5);
  assert.equal(snapshot.message_rates.reduce((sum,row)=>sum+row.count,0),1000);
  view.close();
});
test('message rates count each sent message once per source and aggregate into one-second buckets',()=>{
  const {view,callbacks}=setup(),second=Math.floor(Date.now()/1000);
  callbacks.observation({message_id:'same',source_domain:'web',status:'Sent',timestamp:second*1000});
  callbacks.observation({message_id:'same',source_domain:'web',status:'Sent',timestamp:second*1000});
  callbacks.observation({message_id:'other',source_domain:'web',status:'Sent',timestamp:second*1000+120});
  callbacks.observation({message_id:'third',source_domain:'scheduler',status:'Sent',timestamp:second*1000+220});
  callbacks.observation({message_id:'same',source_domain:'web',status:'Completed',timestamp:second*1000+400});
  const rates=view.snapshot().message_rates;
  assert.equal(rates.find(row=>row.second===second&&row.source_domain==='web').count,2);
  assert.equal(messageRateSeries(rates,second*1000+500,60,'web').current,2);
  assert.equal(messageRateSeries(rates,second*1000+500,60).total,3);
  view.close();
});
test('message type composition deduplicates lifecycle stages and separates ping, registry, business and kernel calls',()=>{
  const events=[
    {message_id:'ping',source_domain:'web',target:'scheduler.ping',message_type:'Ephemeral',status:'sent'},
    {message_id:'ping',source_domain:'web',target:'scheduler.ping',message_type:'Ephemeral',status:'completed'},
    {message_id:'registry',source_domain:'web',target:'kernel.registry',message_type:'QueryHandlers',status:'completed'},
    {message_id:'business',source_domain:'scheduler',target:'pipelines.video_translate',message_type:'Ephemeral',status:'completed'},
    {message_id:'kernel',source_domain:'web',target:'kernel.runtime',message_type:'QueryRuntime',status:'completed'},
    {message_id:'unknown',source_domain:'web',target:'unclassified',message_type:'Custom',status:'completed'},
  ];
  const result=messageTypeComposition(events);
  assert.equal(result.total,5);
  assert.deepEqual(Object.fromEntries(result.categories.map(row=>[row.key,row.count])),{ping:1,queryHandlers:1,business:1,kernel:1,other:1});
  assert.equal(result.categories.reduce((sum,row)=>sum+row.percentage,0),100);
  assert.equal(messageTypeComposition(events,'scheduler').total,1);
});
test('progress identity includes its source and terminal compatibility never invents success',async()=>{
  const {view,callbacks}=setup();
  callbacks.log({source_domain:'a',key:'same',frac:.1});callbacks.log({source_domain:'b',key:'same',frac:.2});
  callbacks.log({source_domain:'a',key:'same',state:'failed',done:true});
  assert.deepEqual(view.snapshot().progress.map(row=>row.source_domain),['b']);
  const active=await view.activeProgress();assert.equal(active.progress[0].key,'load');
  view.close();
});
test('progress query does not overwrite newer live progress or terminal removals',async()=>{
  const {view,domain,callbacks}=setup();let finish;
  domain.queryProgress=()=>new Promise(resolve=>finish=resolve);
  const pending=view.activeProgress();callbacks.log({source_domain:'engines',key:'load',done:true});
  finish({progress:[{source_domain:'engines',key:'load',frac:.2},{source_domain:'other',key:'existing',frac:.7}]});
  const rows=(await pending).progress;
  assert.equal(rows.some(row=>row.key==='load'),false);assert.equal(rows[0].key,'existing');view.close();
});
test('recent queries use native observer filters and reject invented logical-id history',async()=>{
  const {view,queries}=setup();
  const result=await view.history(new URLSearchParams('source_domain=web&message_id=msg_a&target=engines.ping&limit=20'));
  assert.deepEqual(queries,[{limit:20,message_id:'msg_a',target:'engines.ping',source_domain:'web'}]);assert.equal(result.events[0].message_id,'msg_a');
  await assert.rejects(view.history(new URLSearchParams('logical_id=foo')),error=>error.httpStatus===400);
  await assert.rejects(view.history(new URLSearchParams('limit=501')),error=>error.httpStatus===400);
  view.close();
});
test('maintenance SSE sends an initial snapshot and releases its connection on close',()=>{
  const {view}=setup();const frames=[];
  const res=Object.assign(new EventEmitter(),{writeHead(){},write(frame){frames.push(frame);return true;},end(){this.emit('close');},destroy(){this.emit('close');}});
  view.connect({},res);assert.match(frames.join(''),/event: snapshot/);view.close();assert.equal(view.channel.clients.size,0);assert.equal(view.timer,null);
});
test('message chains retain missing stages and compute only observed complete durations',()=>{
  const event=(id,status,timestamp)=>({event_id:id,message_id:'msg_one',source_domain:'web',target:'engines.ping',status,timestamp});
  assert.equal(messageChains([event(1,'Started',10),event(2,'Completed',30)])[0].elapsed,null);
  const completed=messageChains([event(1,'Sent',10),event(2,'Started',20),event(3,'Completed',50),event(3,'Completed',50)])[0];
  assert.equal(completed.elapsed,40);assert.equal(completed.events.length,3);
  const recent=messageChains([event(1,'Sent',10)])[0];assert.equal(recent.latest.status,'Sent');assert.equal(recent.elapsed,null);
  assert.deepEqual(lifecycleCounts([event(1,'Sent',10),event(2,'Completed',30)]),{sent:0,received:0,started:0,completed:1,targetinvalid:0,executionfailed:0});
});
test('metric tags distinguish series and samples belong only to the current display window',()=>{
  const records=[{source_domain:'a',metric_name:'latency',value:1,tags:{engine:'ocr'}},{source_domain:'a',metric_name:'latency',value:2,tags:{engine:'ocr'}},{source_domain:'a',metric_name:'latency',value:3,tags:{engine:'tts'}}];
  const metrics=latestMetrics(records);assert.equal(metrics.length,2);assert.equal(metrics[1].value,2);assert.equal(metrics[1].samples,2);
});

test('kernel stats frames turn into a true per-second rate independent of the observation stream',()=>{
  const {view,callbacks}=setup();
  assert.deepEqual(kernelRateSample({second:10,sent:100,done:90},{second:11,sent:112,done:101},11),{second:11,sent:12,done:11,dropped:null});
  assert.equal(kernelRateSample(null,{second:11,sent:1,done:0},11),null);
  assert.equal(kernelRateSample({second:11,sent:1,done:0},{second:11,sent:5,done:2},11),null);

  callbacks.observation({message_id:'m1',source_domain:'m0',status:'Sent',stats:{kernel_instance:'k1',sent_total:100,terminal_total:90,emitted_total:400,dropped_total:40}});
  assert.equal(view.snapshot().kernel_rates.length,0);
  const second=Math.floor(Date.now()/1000);
  view.kernelCounters={...view.kernelCounters,second:second-1};
  callbacks.observation({message_id:'m2',source_domain:'m0',status:'Sent',stats:{kernel_instance:'k1',sent_total:1000,terminal_total:960,emitted_total:4400,dropped_total:1040}});
  const snapshot=view.snapshot();
  const bucket=snapshot.kernel_rates.find(row=>row.second===second);
  assert.ok(bucket&&bucket.sent>0);
  assert.equal(snapshot.kernel_counters.dropped,1040);
  assert.equal(snapshot.kernel_counters.emitted,4400);
  view.close();
});

test('同一秒内的多个事件不应把速率压成 1，而是按秒边界算增量', () => {
  const {view,callbacks}=setup();
  const stats=sent=>({kernel_instance:'k1',sent_total:sent,terminal_total:sent,emitted_total:sent,dropped_total:0});
  callbacks.observation({message_id:'a',source_domain:'media',status:'sent',stats:stats(100)});
  const second=Math.floor(Date.now()/1000);
  view.kernelCounters={...view.kernelCounters,second:second-1};
  callbacks.observation({message_id:'b',source_domain:'media',status:'sent',stats:stats(600)});
  view.kernelCounters={...view.kernelCounters,second:second-1};
  callbacks.observation({message_id:'c',source_domain:'media',status:'sent',stats:stats(1100)});
  const snapshot=view.snapshot();
  const bucket=snapshot.kernel_rates.find(row=>row.second===second);
  assert.equal(bucket.sent,500,'应按秒边界计算增量，而不是相邻事件差值');
  view.close();
});

