import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdir,writeFile} from 'node:fs/promises';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import net from 'node:net';
const root=fileURLToPath(new URL('../../../',import.meta.url));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function port(){const server=net.createServer();server.listen(0,'127.0.0.1');await once(server,'listening');const value=server.address().port;await new Promise(r=>server.close(r));return value;}
async function until(fn){for(let i=0;i<100;i++){const result=await fn();if(result)return result;await sleep(50);}throw new Error('日志验证超时');}
test('Release kernel controls a real process: stop, start and restart',{timeout:25000},async t=>{
  const dir=path.join(root,'tmp/logs-integration',randomUUID());await mkdir(dir,{recursive:true});const webPort=await port(),observerPort=await port(),base=`http://127.0.0.1:${webPort}`;
  const config=path.join(dir,'kernel_boot.json');await writeFile(config,JSON.stringify({db_path:'kernel.db',web_ui_enabled:false,domains:[{domain_id:'control_probe',command:process.execPath,args:['-e',`const {AtelierDomain}=require('atelier-sdk');const d=new AtelierDomain({domain:'control_probe'});d.handler('ping',()=>({ready:true}));d.run();`],working_dir:path.join(root,'domains/web')},{domain_id:'web',command:process.execPath,args:['server.mjs'],working_dir:path.join(root,'domains/web')}]}));
  let child,output='';const controllers=[];
  async function start(){child=spawn(process.env.ATELIER_TEST_KERNEL||path.join(root,'runtime/atelier-kernel'),['--config',config],{cwd:root,env:{...process.env,ATELIER_WEB_PORT:String(webPort),},stdio:['ignore','pipe','pipe']});child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>output+=b);await until(async()=>{try{return (await fetch(base+'/api/logs')).ok;}catch{return false;}});}
  async function stop(){if(child?.exitCode===null){child.kill('SIGTERM');await once(child,'exit');await until(async()=>{try{await fetch(base+'/api/health');return false;}catch{return true;}});}}
  t.after(async()=>{for(const controller of controllers)controller.abort();await stop();await writeFile(path.join(dir,'runtime.log'),output);});
  await start();assert.equal((await fetch(base+'/logs')).status,200);assert.equal((await fetch(base+'/api/logs?limit=2001')).status,400);
  const assembly=await (await fetch(base+'/api/assembly')).json();const web=assembly.domains.find(d=>d.domain_id==='web');assert.equal(assembly.domains.length,2);assert.equal(web.status,'active');assert.equal(web.ready,true);assert.ok(web.routes.includes('web.ping'));
  const control=async action=>{const response=await fetch(base+'/api/domain-control',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({domain:'control_probe',action})});assert.equal(response.status,200,await response.text());};
  const state=async()=>{const snapshot=await(await fetch(base+'/api/assembly')).json();return snapshot.domains.find(d=>d.domain_id==='control_probe');};
  await until(async()=>(await state())?.ready===true);
  await control('stop');await until(async()=>(await state())?.process?.is_stopped===true);
  await control('start');await until(async()=>(await state())?.ready===true);
  const previous=(await state()).process.pid;
  await control('restart');await until(async()=>{const current=await state();return current?.ready===true&&current.process.pid!==previous;});
  const abort=new AbortController();controllers.push(abort);const stream=await fetch(base+'/api/logs/stream',{signal:abort.signal});assert.equal(stream.status,200);const reader=stream.body.getReader();let text='';
  const response=await fetch(base+'/api/probe',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});const receipt=await response.json();
  while(!text.includes(receipt.message_id)){const {done,value}=await reader.read();if(done)break;text+=new TextDecoder().decode(value);}assert.ok(text.includes('内核探针完成'));assert.ok(text.includes('"source_domain":"web"'));abort.abort();
  const persisted=await until(async()=>{const data=await(await fetch(base+'/api/logs?limit=500')).json();return data.logs.find(row=>row.message.includes(receipt.message_id)&&row.id);});assert.equal(persisted.source_domain,'web');assert.equal(persisted.layer,'WEB');assert.equal(persisted.component,'SDK');

});
