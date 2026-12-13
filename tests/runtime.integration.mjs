import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
const root=fileURLToPath(new URL('../',import.meta.url));
test('Release kernel hosts Node domain: HTTP, four-stage SSE and static boundaries', {timeout:20000},async t=>{
  const dir=path.join(root,'tmp/web-integration',randomUUID());await mkdir(dir,{recursive:true});
  const port=18790;const base=`http://127.0.0.1:${port}`;
  await writeFile(path.join(dir,'kernel_boot.json'),JSON.stringify({db_path:'kernel.db',web_ui_bind:'127.0.0.1:0',domains:[{domain_id:'web',command:process.execPath,args:['server.mjs'],working_dir:root}]}));
  let webPid;
  const child=spawn(process.env.ATELIER_TEST_KERNEL||path.join(root,'runtime/atelier-kernel'),['--config',path.join(dir,'kernel_boot.json'),'--headless'],{cwd:root,env:{...process.env,ATELIER_WEB_PORT:String(port)},stdio:['ignore','pipe','pipe']});
  let logs='';child.stdout.on('data',b=>logs+=b);child.stderr.on('data',b=>logs+=b);
  t.after(async()=>{if(child.exitCode===null&&child.signalCode===null){child.kill('SIGTERM');await new Promise(resolve=>child.once('exit',resolve));}if(webPid){try{process.kill(webPid,'SIGTERM');}catch(error){if(error.code!=='ESRCH')throw error;}}});
  let health;for(let i=0;i<80;i++){try{health=await fetch(base+'/api/health');if(health.ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}assert.ok(health?.ok,logs);
  assert.equal((await health.json()).transport,'named-endpoints');
  const initialAssembly=await(await fetch(base+'/api/assembly')).json();webPid=initialAssembly.domains.find(d=>d.domain_id==='web').process.pid;assert.equal(initialAssembly.total_events,null);
  const handlersResponse=await fetch(base+'/api/handlers?domain=web');
  assert.equal(handlersResponse.status,200);
  const registered=await handlersResponse.json();
  assert.equal(registered.source,'kernel.registry');
  assert.deepEqual(registered.handlers.map(row=>row.target).sort(), ['env_progress','event','ping','pipeline_registry_update','settings_register','settings_update'].map(name=>'web.'+name));
  assert.ok(registered.handlers.every(row=>row.contract?.version===1));
  assert.ok(registered.handlers.every(row=>row.domain==='web'&&typeof row.description==='string'));
  const exact=await (await fetch(base+'/api/handlers?target=web.ping')).json();
  assert.equal(exact.count,1);assert.equal(exact.handlers[0].target,'web.ping');
  assert.match(exact.handlers[0].description,/查询 Web 域状态/);
  const noMatch=await (await fetch(base+'/api/handlers?target=web.does_not_exist')).json();
  assert.equal(noMatch.count,0);
  const send=payload=>fetch(base+'/api/handler-call',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
  const call = async (handler, message_type, data, params = {}) => {
    const sent = await send({ target: 'web.' + handler, message_type, params, data });
    assert.equal(sent.status, 200);
    const queued = await sent.json();
    assert.match(queued.message_id, /^msg_/);
    const waited = await fetch(base + '/api/handler-result', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message_id: queued.message_id, timeout: 3 }),
    });
    const result = await waited.json();
    assert.equal(result.receipt?.message_id ?? result.message_id, queued.message_id);
    return { httpStatus: waited.status, ...result };
  };
  assert.deepEqual((await call('ping', 'Volatile', {})).receipt.data, { ok: true, domain: 'web', library: 'atelier-ui' });
  assert.deepEqual((await call('event', 'Ephemeral', { event: 'fixture.large', large_payload: 'x'.repeat(70000) })).receipt.data, { delivered: 0 });
  const settings = await call('settings_register', 'Durable', {
    sections: [{ id: 'fixture', fields: [{ name: 'enabled', type: 'boolean', default: false }] }],
  });
  assert.deepEqual(settings.receipt.data.registered, ['fixture']);
  assert.deepEqual((await call('settings_update', 'Durable', { section_id: 'fixture', patch: { enabled: true } })).receipt.data, { updated: true });
  assert.deepEqual((await call('pipeline_registry_update', 'Durable', { owner_epoch: '1', revision: 1, pipelines: [], engine_requirements: { engines: [], pipelines: {} } })).receipt.data,
    { accepted: true, revision: 1, pipeline_count: 0 });
  assert.deepEqual((await call('env_progress', 'Durable', { needed: [], ready: 0, total: 0, stage: 'idle' })).receipt.data,
    { accepted: true, ready: 0, total: 0, stage: 'idle' });
  for (const [handler, type, data, params, field] of [
    ['settings_update', 'Durable', { section_id: 'fixture' }, {}, 'data'],
    ['pipeline_registry_update', 'Durable', { owner_epoch: '1', pipelines: [] }, {}, 'data'],
    ['ping', 'Volatile', {}, { unexpected: true }, 'params'],
    ['ping', 'Durable', {}, {}, 'message_type'],
  ]) {
    const invalid = await call(handler, type, data, params);
    assert.equal(invalid.httpStatus, 400);
    assert.equal(invalid.status, 'contract_invalid');
    assert.equal(invalid.data.field, field);
  }
  assert.equal((await send({target:'web.ping',message_type:'Durable',params:{},data:[]})).status,400);
  const unknown=await send({target:'web.no_such_handler',message_type:'Durable',params:{},data:{}});
  if(unknown.status===200){const missing=await unknown.json();const failed=await fetch(base+'/api/handler-result',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({message_id:missing.message_id,timeout:3})});assert.equal(failed.status,400);assert.equal((await failed.json()).status,'target_invalid');}
  else assert.equal(unknown.status,400);
  assert.equal((await fetch(base+'/handlers')).status,200);
  assert.equal((await fetch(base+'/handlers/')).status,200);
  assert.equal((await fetch(base+'/api/events?topics=observation')).status,400);
  const idleAbort=new AbortController();t.after(()=>idleAbort.abort());
  const idleStream=await fetch(base+'/api/events',{signal:idleAbort.signal});const idleReader=idleStream.body.getReader();let idleText='';
  const idleReading=(async()=>{try{while(true){const {done,value}=await idleReader.read();if(done)break;idleText+=new TextDecoder().decode(value);}}catch(error){if(error.name!=='AbortError')throw error;}})();
  const abort=new AbortController();t.after(()=>abort.abort());const stream=await fetch(base+'/api/events?topics=receipt',{signal:abort.signal});const reader=stream.body.getReader();let text='';
  const reading=(async()=>{while(!text.includes('"status":"completed"')){const {done,value}=await reader.read();if(done)break;text+=new TextDecoder().decode(value);}})();
  // These SDK query results must not leak to default or developer probe streams.
  assert.equal((await fetch(base+'/api/logs?limit=500')).status,200);
  assert.equal((await fetch(base+'/api/assembly')).status,200);
  const response=await fetch(base+'/api/probe',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});assert.equal(response.status,200);const receipt=await response.json();assert.equal(receipt.status,'completed');assert.equal(receipt.data.domain,'web');await reading;
  const stages=text.split('\n\n').filter(block=>block.startsWith('event: receipt\n')).map(block=>JSON.parse(block.split('\n').find(line=>line.startsWith('data: ')).slice(6))).filter(r=>r.message_id===receipt.message_id).map(r=>r.status);assert.deepEqual(stages,['sent','received','started','completed']);
  assert.doesNotMatch(text,/event: observation|QueryLogs|QueryRuntime|QueryProgress/);abort.abort();
  await new Promise(resolve=>setTimeout(resolve,50));idleAbort.abort();await idleReading;assert.match(idleText,/: connected/);assert.doesNotMatch(idleText,/event:|data:/);
  const html=await fetch(base);assert.equal(html.status,200);assert.match(await html.text(),/Atelier/);
  assert.equal((await fetch(base+'/api/arbitrary')).status,404);
  assert.equal((await fetch(base+'/%2e%2e%2fserver.mjs')).status,403);
  assert.equal((await fetch(base+'/server.mjs')).status,404);
  assert.equal((await fetch(base,{method:'HEAD'})).status,200);
});
