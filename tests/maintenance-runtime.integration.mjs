import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdir,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import net from 'node:net';
const root=fileURLToPath(new URL('../',import.meta.url));
async function port(){const server=net.createServer();server.listen(0,'127.0.0.1');await once(server,'listening');const value=server.address().port;await new Promise(resolve=>server.close(resolve));return value;}
async function until(fn){for(let i=0;i<120;i++){const result=await fn();if(result)return result;await new Promise(resolve=>setTimeout(resolve,50));}throw new Error('开发维护运行验证超时');}

test('native Kernel observations reach the maintenance API and SSE without changing business domains',{timeout:25000},async t=>{
  const dir=path.join(root,'tmp/maintenance-integration',randomUUID());await mkdir(dir,{recursive:true});
  const webPort=await port(),base=`http://127.0.0.1:${webPort}`;
  const config=path.join(dir,'kernel_boot.json');
  const probe=`const {AtelierDomain}=require('atelier-sdk');
    // 必须用字符串形式：SDK 把入参原样存成 this.domain，日志的默认 component 取的就是它。
    // 传对象会让 component 变成对象，内核按字符串反序列化失败，整条日志帧被丢弃。
    const d=new AtelierDomain('maint_probe');
    const contract = (purpose, result) => ({purpose, version: 1, messages: [{
      message_type: 'Ephemeral', params_schema: {const: {}}, data_schema: {const: {}},
      result_schema: {const: result}, example: {params: {}, data: {}, result},
    }]});
    d.handler('ping',()=>({ready:true}),contract('Check maintenance fixture readiness',{ready:true}));
    d.handler('exercise',async()=>{
      // 进度行：内核只把 ephemeral+key 的日志记录进活动进度表（SDK 没有 logger.progress）。
      d.logger.info('正在验证',{ephemeral:true,key:'probe-progress',frac:.4});
      // 遥测：发到 kernel.telemetry，消息类型就是指标名，value 放在 data 里。
      await d.send('kernel.telemetry','probe_latency_ms',{engine:'probe'},{value:12.5});
      await d.notify('warning','验证通知','ProbeAlert',{used_percent:91.5});
      return {ok:true};},contract('Emit maintenance fixture events',{ok:true}));
    d.handler('finish',()=>{d.logger.info('验证失败',{ephemeral:true,key:'probe-progress',frac:1,done:true,state:'failed'});return {ok:true};},contract('Finish maintenance fixture progress',{ok:true}));
    d.handler('registration_checks', async () => {
      for (const handlers of [
        ['legacy_ping'],
        [{...contract('Attempt to add a valid route',{ok:true}),name:'not_installed'},
         {purpose:'Missing the version and messages',name:'incomplete'}],
      ]) {
        await require('node:assert/strict').rejects(
          d.request('kernel.registry','RegisterHandlers',{handlers}),
          error => error.status === 'contract_invalid',
        );
      }
      const {routes} = await d.queryHandlers({domain:'maint_probe'});
      require('node:assert/strict').deepEqual(routes.sort(),[
        'maint_probe.exercise','maint_probe.finish','maint_probe.ping','maint_probe.registration_checks',
      ]);
      return {ok:true};
    },contract('Verify atomic rejection of invalid registration batches',{ok:true}));
    d.run();`;
  await writeFile(config,JSON.stringify({db_path:'kernel.db',web_ui_enabled:false,domains:[{domain_id:'maint_probe',command:process.execPath,args:['-e',probe],working_dir:root},{domain_id:'web',command:process.execPath,args:['server.mjs'],working_dir:root}]}));
  const child=spawn(process.env.ATELIER_TEST_KERNEL||path.join(root,'runtime/atelier-kernel'),['--config',config],{cwd:root,env:{...process.env,ATELIER_WEB_PORT:String(webPort)},stdio:['ignore','pipe','pipe']});
  let output='';child.stdout.on('data',chunk=>output+=chunk);child.stderr.on('data',chunk=>output+=chunk);
  const abort=new AbortController();
  t.after(async()=>{abort.abort();if(child.exitCode===null&&child.signalCode===null){child.kill('SIGTERM');await once(child,'exit');}await writeFile(path.join(dir,'runtime.log'),output);});
  await until(async()=>{try{return (await fetch(base+'/api/health')).ok;}catch{return false;}});
  assert.equal((await fetch(base+'/maintenance')).status,200);
  assert.equal((await fetch(base+'/api/maintenance/observations?logical_id=unsupported')).status,400);
  const snapshots=[];
  const stream=await fetch(base+'/api/maintenance/stream',{signal:abort.signal});assert.equal(stream.status,200);
  const reading=(async()=>{let pending='';const decoder=new TextDecoder();try{for await(const chunk of stream.body){pending+=decoder.decode(chunk,{stream:true});let end;while((end=pending.indexOf('\n\n'))>=0){const frame=pending.slice(0,end);pending=pending.slice(end+2);if(frame.startsWith('event: snapshot\n'))snapshots.push(JSON.parse(frame.split('\ndata: ')[1]));}}}catch(error){if(!abort.signal.aborted)throw error;}})();
  await until(()=>snapshots.length);
  const invoke=async target=>{
    const sent=await(await fetch(base+'/api/handler-call',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({target,message_type:'Ephemeral',params:{},data:{}})})).json();
    const response=await fetch(base+'/api/handler-result',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({message_id:sent.message_id,timeout:5})});
    assert.equal(response.status,200);return sent.message_id;
  };
  await invoke('maint_probe.registration_checks');
  const messageId=await invoke('maint_probe.exercise');
  const snapshot=await until(()=>snapshots.find(item=>item.progress.some(row=>row.key==='probe-progress')&&item.telemetry.length&&item.notifications.length));
  assert.ok(snapshot.message_rates.length&&snapshot.message_rates.some(row=>row.count>0));
  assert.equal(snapshot.progress.find(row=>row.key==='probe-progress').source_domain,'maint_probe');
  assert.equal(snapshot.telemetry.at(-1).metric_name,'probe_latency_ms');assert.equal(snapshot.telemetry.at(-1).value,12.5);
  assert.equal(snapshot.notifications.at(-1).severity,'warning');assert.ok(snapshot.notifications.at(-1).details);
  const history=await(await fetch(base+'/api/maintenance/observations?message_id='+encodeURIComponent(messageId))).json();
  assert.ok(history.events.some(event=>event.message_id===messageId&&String(event.status).toLowerCase()==='completed'));
  const active=await(await fetch(base+'/api/maintenance/progress')).json();assert.ok(active.progress.some(row=>row.key==='probe-progress'));
  await invoke('maint_probe.finish');
  await until(()=>snapshots.at(-1)?.progress.every(row=>row.key!=='probe-progress'));
  assert.ok(snapshots.at(-1).messages.every(event=>!['DomainStateSnapshot','DomainStatusChanged'].includes(event.message_type)));
  abort.abort();await reading;
});
