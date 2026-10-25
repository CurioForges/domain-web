import http from 'node:http';
import { createReadStream } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createRequire } from 'node:module';
import { KernelObservation } from './kernel-observation.mjs';
import { subtitleVtt } from './subtitle-format.mjs';
import {SseChannel,eventTopics} from './sse-channel.mjs';
import { listSettings, registerSettings, updateSettings } from './settings-store.mjs';
import { PipelineRegistry } from './pipeline-registry.mjs';
import { isPageRoute } from './src/route-manifest.mjs';
const require = createRequire(import.meta.url);
const { AtelierDomain } = require('atelier-sdk');
const domain = new AtelierDomain({ domain: 'web' });
const request = (target,type,params={},data={}) => domain.request(target,type,params,data,{timeout:5});
const root = fileURLToPath(new URL('./dist', import.meta.url));
const projectRoot = fileURLToPath(new URL('../../', import.meta.url));
const jobsRoot = path.join(projectRoot, 'data/jobs');
const port = Number(process.env.ATELIER_WEB_PORT || 8790);
const host = process.env.ATELIER_WEB_HOST || '127.0.0.1';
const events = new SseChannel();
const logs = new KernelObservation(domain);
const pipelineRegistry = new PipelineRegistry(domain);
function inspectPipelineJob(jobId, stepName) {
  const data = { view: 'job', job_id: jobId };
  if (typeof stepName === 'string' && stepName.trim()) data.step_name = stepName.trim();
  return request('pipelines.inspect', 'Ephemeral', {}, data);
}
const json = (res, code, data) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(data)); };
domain.handler('ping', msg => { /** 查询 Web 域状态；ComponentProbe 会记录真实内核消息探针日志。 */ if(msg.message_type==='ComponentProbe')domain.logger.info(`内核探针完成 message_id=${msg.message_id}`,{layer:'WEB',component:'SDK'});return { ok: true, domain: 'web', library: 'atelier-ui' }; });
domain.handler('event', msg => { /** 将域业务事件转发给已连接的浏览器 SSE 客户端，返回投递连接数。 */ return { delivered: events.publish('business',msg.data) }; });
domain.handler('settings_register', async msg => {
  const pipelineSnapshot = await pipelineRegistry.view();
  return registerSettings(domain, msg, { resolveOptionsRef: ref => pipelineRegistry.optionsFor(ref, pipelineSnapshot.pipelines) });
});
domain.handler('pipeline_registry_update', msg => { /** 接收 Pipeline 域的 Durable 完整声明快照，并按 Runtime 代际/revision 幂等替换。 */ return pipelineRegistry.accept(msg); });
domain.handler('settings_update', async msg => {
  if (typeof msg.source_domain !== 'string' || !msg.source_domain.trim()) throw new Error('设置更新请求无效');
  const pipelineSnapshot = await pipelineRegistry.view();
  await updateSettings(domain, { domain: msg.source_domain, section_id: msg.data?.section_id, patch: msg.data?.patch }, {
    resolveOptionsRef: ref => pipelineRegistry.optionsFor(ref, pipelineSnapshot.pipelines),
  });
  return { updated: true };
});
// Only the explicit developer probe needs receipt SSE. All RPC result data remains private to HTTP.
domain.onReceipt(frame => {if(frame.message_type==='ComponentProbe')events.publish('receipt',frame);});
domain.runAsync({onStart:()=>pipelineRegistry.start(),onClose:cleanup}).catch(error=>{process.stderr.write(String(error));process.exitCode=1;cleanup();});
async function body(req,maxBytes=16384) { let text = ''; for await (const chunk of req) { text += chunk; if (Buffer.byteLength(text) > maxBytes) throw new Error(`请求超过 ${maxBytes/1024} KB`); } return JSON.parse(text || '{}'); }
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.wav': 'audio/wav', '.mp4':'video/mp4', '.vtt':'text/vtt', '.srt':'application/x-subrip', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.png':'image/png' };
const artifactFields = ['final_video','orig_video','target_subtitle','source_subtitle','orig_target_subtitle','orig_source_subtitle','cover_image','cover_image_4_3','cover_image_1_1','cover_image_3_4','orig_cover'];
const artifactLabels = {final_video:'译制版视频',orig_video:'原版视频',target_subtitle:'译制版字幕',source_subtitle:'译制版原文字幕',orig_target_subtitle:'原版译文字幕',orig_source_subtitle:'原版原文字幕',cover_image:'16:9 封面',cover_image_4_3:'4:3 封面',cover_image_1_1:'1:1 封面',cover_image_3_4:'3:4 封面',orig_cover:'原版封面'};
const coverRatios = {cover_image:'16:9',cover_image_4_3:'4:3',cover_image_1_1:'1:1',cover_image_3_4:'3:4',orig_cover:'原版'};
function validJobId(value) { return /^[a-f0-9-]{36}$/i.test(value||''); }
async function jobDir(jobId) {
  if (!validJobId(jobId)) throw Object.assign(new Error('无效任务 ID'),{httpStatus:400});
  const base=await realpath(jobsRoot),dir=await realpath(path.join(base,jobId));
  if(!dir.startsWith(base+path.sep))throw Object.assign(new Error('拒绝访问任务目录'),{httpStatus:403});
  return {base,dir};
}
async function artifactFile(jobId,field) {
  if(!artifactFields.includes(field)&&field!=='energy')throw Object.assign(new Error('不支持的产物字段'),{httpStatus:400});
  const {base,dir}=await jobDir(jobId),summary=JSON.parse(await readFile(path.join(dir,'pipeline_summary.json'),'utf8'));
  const video=summary?.outputs?.final_video;
  const raw=field==='energy'&&typeof video==='string'?path.join(path.dirname(video),'energy.json'):summary?.outputs?.[field];
  if(typeof raw!=='string'||!raw)throw Object.assign(new Error('任务没有该产物'),{httpStatus:404});
  const candidate=path.resolve(projectRoot,raw);
  const file=await realpath(candidate);
  if(!file.startsWith(dir+path.sep)||!file.startsWith(base+path.sep))throw Object.assign(new Error('产物路径超出任务目录'),{httpStatus:403});
  const info=await stat(file);if(!info.isFile())throw Object.assign(new Error('产物不是文件'),{httpStatus:404});
  return {file,info};
}
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if(req.method==='GET' && url.pathname==='/api/settings'){
      const [pipelineSnapshot,runtime]=await Promise.all([pipelineRegistry.view(),domain.runtime.query()]);
      const sections=await listSettings(domain,{resolveOptionsRef:ref=>pipelineRegistry.optionsFor(ref,pipelineSnapshot.pipelines)});
      const activeDomains=new Set(runtime.domains.filter(item=>String(item.status).toLowerCase()==='active').map(item=>item.domain_id));
      return json(res,200,{sections:sections.filter(section=>activeDomains.has(section.domain))});
    }
    if(req.method==='POST' && url.pathname==='/api/settings'){
      const input=await body(req);
      const pipelineSnapshot=await pipelineRegistry.view();
      return json(res,200,{section:await updateSettings(domain,input,{resolveOptionsRef:ref=>pipelineRegistry.optionsFor(ref,pipelineSnapshot.pipelines)})});
    }
    if(req.method==='POST' && url.pathname==='/api/handler-call'){
      const input=await body(req,16*1024*1024);
      if(typeof input.target!=='string'||!input.target.includes('.'))throw new Error('请提供完整处理器地址');
      if(!['Durable','Volatile','Ephemeral'].includes(input.message_type))throw new Error('无效消息类型');
      for(const key of ['params','data'])if(!input[key]||typeof input[key]!=='object'||Array.isArray(input[key]))throw new Error(`${key} 必须是 JSON 对象`);
      const message_id=await domain.send(input.target,input.message_type,input.params,input.data,{timeout:5});
      return json(res,200,{message_id,target:input.target,status:'sent'});
    }
    if(req.method==='POST' && url.pathname==='/api/handler-result'){
      const input=await body(req);
      if(typeof input.message_id!=='string'||typeof input.timeout!=='number'||!Number.isFinite(input.timeout)||input.timeout<=0||input.timeout>86400)throw new Error('请提供消息 ID 和 0～86400 秒范围内的等待时间');
      const abort=new AbortController();
      const disconnected=()=>{if(!res.writableEnded)abort.abort();};res.on('close',disconnected);
      try{return json(res,200,{receipt:await domain.waitResult(input.message_id,{timeout:input.timeout,signal:abort.signal})});}
      catch(error){return json(res,error.status==='timeout'?504:400,{error:error.message,status:error.status||'error',message_id:input.message_id,data:error.data??null});}
      finally{res.off('close',disconnected);}
    }
    if(req.method==='POST' && url.pathname==='/api/handler-forget'){
      const input=await body(req);
      if(typeof input.message_id!=='string')throw new Error('请提供消息 ID');
      return json(res,200,{forgotten:domain.forgetResult(input.message_id)});
    }
    if(req.method==='POST' && url.pathname==='/api/domain-control'){
      const input=await body(req);
      if(!input||typeof input!=='object'||Array.isArray(input))throw new Error('请求内容必须是 JSON 对象');
      if(!['start','stop','restart','update'].includes(input.action)||typeof input.domain!=='string')throw new Error('无效域操作');
      if(!input.domain.trim())throw new Error('请提供域 ID');
      if(input.domain==='web')throw new Error('不能从当前 Web 域停止或重启自身');
      let result;
      if(input.action==='update'){
        // Lifecycle actions identify the domain only; the kernel owns its process specification.
        result=await domain.supervisor.update(input.domain);
      }else if(input.action==='start'){
        // The kernel reuses the complete saved DomainProcessSpec, including env.
        result=await domain.supervisorStartAsync({domain:input.domain});
      }else{
        result=await domain.supervisor[input.action](input.domain);
      }
      return json(res,200,{result});
    }
    if(req.method==='GET' && url.pathname==='/api/component-job-result'){
      const jobId=url.searchParams.get('job_id');
      if(!validJobId(jobId))return json(res,400,{error:'无效任务 ID'});
      const response=await request('scheduler.get','Ephemeral',{}, {job_id:jobId});
      const job=response.data;
      let output=job.output||{},summaryAvailable=false;
      try{const {dir}=await jobDir(jobId);const summary=JSON.parse(await readFile(path.join(dir,'pipeline_summary.json'),'utf8'));if(summary?.outputs&&typeof summary.outputs==='object'){output=summary.outputs;summaryAvailable=true;}}catch(error){if(error.code!=='ENOENT'&&error.code!=='ENOTDIR')throw error;}
      const media={covers:[],files:[],translatedSubtitles:[],originalSubtitles:[]};
      const available={};
      for(const field of artifactFields){
        if(typeof output[field]!=='string'||!output[field])continue;
        try{await artifactFile(jobId,field);available[field]=true;}catch{available[field]=false;continue;}
        const src=`/api/job-artifact?job_id=${encodeURIComponent(jobId)}&field=${encodeURIComponent(field)}`;
        const item={field,label:artifactLabels[field],name:path.basename(output[field]),src};
        if(field==='final_video')media.translatedVideo={src,poster:null,label:item.label};
        else if(field==='orig_video')media.originalVideo={src,poster:null,label:item.label};
        else if(field.startsWith('cover_')||field==='orig_cover')media.covers.push({...item,ratio:coverRatios[field]||item.label});
        else {media.files.push(item);const track={src:`${src}&format=vtt`,label:item.label,lang:field.includes('target')?String(output.target_lang||''):String(output.source_lang||'')};(field.startsWith('orig_')?media.originalSubtitles:media.translatedSubtitles).push(track);}
      }
      if(media.translatedVideo&&media.covers[0])media.translatedVideo.poster=media.covers[0].src;
      try{
        const {file}=await artifactFile(jobId,'energy');
        const energy=JSON.parse(await readFile(file,'utf8'));
        if(!Number.isFinite(energy.duration)||energy.duration<=0||!energy.tracks)throw new Error('能量数据结构无效');
        media.waveformTracks=[['dub','配音'],['accomp','伴奏']].map(([key,label])=>{
          const values=energy.tracks[key];
          if(!Array.isArray(values)||!values.every(Number.isFinite))throw new Error(`能量轨无效: ${key}`);
          return {label,duration:energy.duration,peaks:values.map(db=>Math.pow(10,db/20))};
        });
      }catch(error){if(error.code!=='ENOENT'&&error.code!=='ENOTDIR'&&error.httpStatus!==404)media.waveform_error=error.message;}
      const safeOutput={...output};
      for(const field of artifactFields)if(typeof safeOutput[field]==='string')safeOutput[field]=available[field]?path.basename(safeOutput[field]):null;
      return json(res,200,{job:{job_id:job.job_id,status:job.status,task_type:job.task_type},output:safeOutput,media,summary_available:summaryAvailable});
    }
    if(req.method==='GET' && url.pathname==='/api/job-artifact'){
      const {file,info}=await artifactFile(url.searchParams.get('job_id'),url.searchParams.get('field'));
      if(url.searchParams.get('format')==='vtt'&&url.searchParams.get('field').endsWith('_subtitle')){
        res.writeHead(200,{'Content-Type':'text/vtt; charset=utf-8','X-Content-Type-Options':'nosniff','Cache-Control':'no-store'});
        return res.end(subtitleVtt(await readFile(file,'utf8')));
      }
      const range=req.headers.range;
      const common={'Content-Type':types[path.extname(file).toLowerCase()]||'application/octet-stream','Accept-Ranges':'bytes','X-Content-Type-Options':'nosniff','Cache-Control':'no-store'};
      if(range){const match=/^bytes=(\d*)-(\d*)$/.exec(range);if(!match)return json(res,416,{error:'无效媒体范围'});const start=match[1]?Number(match[1]):Math.max(0,info.size-Number(match[2]));const end=match[2]&&match[1]?Math.min(Number(match[2]),info.size-1):info.size-1;if(start>end||start>=info.size)return json(res,416,{error:'媒体范围超出文件长度'});res.writeHead(206,{...common,'Content-Length':end-start+1,'Content-Range':`bytes ${start}-${end}/${info.size}`});if(req.method==='HEAD')return res.end();return createReadStream(file,{start,end}).pipe(res);}
      res.writeHead(200,{...common,'Content-Length':info.size});if(req.method==='HEAD')return res.end();return createReadStream(file).pipe(res);
    }
    if(req.method==='GET' && url.pathname==='/api/component-batch-two'){
      const requests=[['jobs','scheduler.list',{}],['channels','daemons.channels',{}],['sources','daemons.sources',{}],['videos','daemons.videos',{}],['pool','daemons.pool',{}],['accounts','publishers.accounts',{}],['tasks','publishers.tasks',{limit:100}]];
      const results=await Promise.allSettled(requests.map(([,target,data])=>request(target,'Ephemeral',{},data)));
      const result={errors:[]};results.forEach((entry,index)=>{const [key,target]=requests[index];if(entry.status==='fulfilled'){const data=entry.value.data;result[key]=key==='jobs'?data.jobs:key==='sources'?data.items:data;}else{result[key]=[];result.errors.push({target,error:entry.reason.message});}});
      return json(res,200,result);
    }
    if(req.method==='GET' && url.pathname==='/api/component-batch-three'){
      const requests=[
        ['channels',()=>request('daemons.channels','Ephemeral')],
        ['videos',()=>request('daemons.videos','Ephemeral')],
        ['accounts',()=>request('publishers.accounts','Ephemeral')],
        ['jobs',()=>request('scheduler.list','Ephemeral')],
        ['publish_tasks',()=>request('publishers.tasks','Ephemeral',{}, {kind:'publish',limit:500})],
        ['allocations',()=>request('daemons.schedule_pending','Ephemeral')],
        ['bindings',()=>domain.storageQueryAsync({domain:'scheduler',category:'scheduler_channel_targets',limit:500})],
        ['terms',()=>domain.storageQueryAsync({domain:'pipelines',category:'pipelines_glossary_terms',limit:2000})],
        ['term_handlers',()=>domain.registry.queryHandlers({domain:'pipelines',includeInactive:false})],
        ['profile',()=>domain.storageQueryAsync({domain:'daemons',category:'daemons_profile',limit:20})],
        ['settings',async()=>{const pipelineSnapshot=await pipelineRegistry.view();return listSettings(domain,{resolveOptionsRef:ref=>pipelineRegistry.optionsFor(ref,pipelineSnapshot.pipelines)});}],
      ];
      const settled=await Promise.allSettled(requests.map(([,load])=>load()));
      const result={errors:[]};
      settled.forEach((entry,index)=>{
        const [key]=requests[index];
        if(entry.status==='rejected'){result[key]=[];result.errors.push({source:key,error:entry.reason?.message||String(entry.reason)});return;}
        const value=entry.value?.data??entry.value;
        if(key==='jobs')result[key]=value?.jobs||[];
        else if(key==='publish_tasks'||key==='accounts'||key==='channels'||key==='videos'||key==='allocations'||key==='bindings'||key==='terms'||key==='profile'||key==='settings')result[key]=Array.isArray(value)?value:Array.isArray(value?.items)?value.items:[];
        else result[key]=value;
      });
      const profile=result.profile||[];
      const outlookRow=profile.find(row=>(row.data?._record_kind||row._record_kind)==='outlook');
      result.outlook=outlookRow?{...(outlookRow.data||outlookRow)}:null;
      result.settings=(result.settings||[]).find(row=>row.domain==='daemons'&&row.id==='runtime')?.values||null;
      delete result.profile;
      return json(res,200,result);
    }
    if(req.method==='GET' && url.pathname==='/api/component-batch-four'){
      const requests=[['kinds','media.kinds',{}],['assets','media.list',{status:null,limit:2000}]];
      const settled=await Promise.allSettled(requests.map(([,target,data])=>request(target,'Ephemeral',{},data)));
      const result={errors:[]};
      settled.forEach((entry,index)=>{
        const [key,target]=requests[index];
        if(entry.status==='rejected'){result[key]=[];result.errors.push({source:key,target,error:entry.reason?.message||String(entry.reason)});return;}
        const value=entry.value?.data;
        result[key]=Array.isArray(value)?value:[];
      });
      return json(res,200,result);
    }
    if(req.method==='GET' && url.pathname==='/api/task-create-data'){
      const [pipelineResult,accountsResult]=await Promise.allSettled([
        pipelineRegistry.view(),
        request('publishers.accounts','Ephemeral'),
      ]);
      const pipelineSnapshot=pipelineResult.status==='fulfilled'
        ? pipelineResult.value
        : {pipelines:[],pipeline_registry:{ready:false,owner_active:false,error:pipelineResult.reason?.message||String(pipelineResult.reason)}};
      const accounts=accountsResult.status==='fulfilled'?accountsResult.value.data:[];
      return json(res,200,{
        pipelines:pipelineSnapshot.pipelines,
        pipeline_registry:pipelineSnapshot.pipeline_registry,
        accounts,
        accounts_error:accountsResult.status==='rejected'?accountsResult.reason?.message||String(accountsResult.reason):null,
      });
    }
    if(req.method==='GET' && url.pathname==='/api/component-data'){
      const [jobs,pipelineSnapshot]=await Promise.all([request('scheduler.list','Ephemeral'),pipelineRegistry.view()]);
      let videos=[],metadata_error=null;
      try{videos=(await request('daemons.videos','Ephemeral')).data;}catch(error){metadata_error=error.message;}
      const requestedJobId=url.searchParams.get('job_id');
      const requestedStepName=url.searchParams.get('step_name');
      const selected=requestedJobId||jobs.data.jobs[0]?.job_id;
      const inspection=requestedJobId?(await inspectPipelineJob(requestedJobId,requestedStepName)).data:{runs:[],checkpoints:[]};
      const cards=await Promise.all(jobs.data.jobs.map(async job=>{
        try{
          await artifactFile(job.job_id,'cover_image');
          return {...job,thumbnail:`/api/job-artifact?job_id=${encodeURIComponent(job.job_id)}&field=cover_image`};
        }catch(error){
          if(!['ENOENT','ENOTDIR'].includes(error.code)&&error.httpStatus!==404)throw error;
          return job;
        }
      }));
      return json(res,200,{jobs:cards,pipelines:pipelineSnapshot.pipelines,pipeline_registry:pipelineSnapshot.pipeline_registry,videos,metadata_error,inspection,selection_job_id:selected,source:{jobs:'scheduler.list',pipelines:'pipelines.pipeline_registry_update',videos:'daemons.videos'}});
    }
    if(req.method==='GET' && url.pathname==='/api/handlers'){
      const options={includeInactive:url.searchParams.get('include_inactive')==='true'};
      for(const key of ['domain','target','handler'])if(url.searchParams.has(key))options[key]=url.searchParams.get(key);
      const result=await domain.registry.queryHandlers(options);
      return json(res,200,{...result,source:'kernel.registry',queried_at:new Date().toISOString()});
    }
    if(req.method==='GET' && url.pathname==='/api/logs/state')return json(res,200,await logs.state());
    if(req.method==='GET' && url.pathname==='/api/logs')return json(res,200,await logs.history(url.searchParams));
    if(req.method==='GET' && url.pathname==='/api/logs/stream'){await logs.stream(req,res);return;}
    if(req.method==='GET' && url.pathname==='/api/assembly'){
      const runtimeSnapshot=await domain.runtime.query();
      const runtime=runtimeSnapshot.domains;
      const snapshot={domains:runtime.map(item=>({...item,status:item.status.toLowerCase(),is_process:!!item.process?.command,runtime:item.process?.command?`${item.process.command} (专用管道进程)`:'Rust (内置宿主域)'})),active_routes:runtime.flatMap(item=>item.routes),total_events:null,invalid_count:null};
      const domains=await Promise.all(snapshot.domains.map(async item=>{
        if(!item.is_process||!item.routes.includes(`${item.domain_id}.ping`))return {...item,ready:null};
        try{const frame=await request(`${item.domain_id}.ping`,'Ephemeral');return {...item,ready:frame.data.ready!==false,details:{...frame.data,process:item.process,instance_id:item.instance_id}};}
        catch(error){return {...item,ready:false,error:error.message};}
      }));
      return json(res,200,{source:'kernel.runtime',event_scope:'unsubscribed',domains,active_routes:snapshot.active_routes,total_events:snapshot.total_events,invalid_count:snapshot.invalid_count,ledger:runtimeSnapshot.ledger});
    }
    if (req.method === 'GET' && url.pathname === '/api/health') return json(res, 200, { ok: true, domain: 'web', transport: 'anonymous-pipes', mode: 'component-showcase' });
    if (req.method === 'GET' && url.pathname === '/api/events') { events.connect(req,res,eventTopics(url.searchParams)); return; }
    if (req.method === 'POST' && url.pathname === '/api/probe') { await body(req); return json(res, 200, await request('web.ping', 'ComponentProbe')); }
    if (req.method === 'GET' && url.pathname === '/api/snapshot') {
      const [jobs,pipelineSnapshot] = await Promise.all([request('scheduler.list', 'Ephemeral'), pipelineRegistry.view()]);
      const snapshot={...jobs.data,...pipelineSnapshot};
      const job_id=url.searchParams.get('job_id');
      if(job_id){
        const requestedStepName=url.searchParams.get('step_name');
        const [job,inspection,engine]=await Promise.all([request('scheduler.get','Ephemeral',{}, {job_id}),inspectPipelineJob(job_id,requestedStepName),request('engines.inspect','Ephemeral',{}, {job_id})]);
        snapshot.detail={job:job.data,...inspection.data,...engine.data};
      }
      return json(res,200,snapshot);
    }
    if (req.method === 'POST' && url.pathname === '/api/command') {
      const command=await body(req);
      const routes={submit:'scheduler.submit',cancel:'scheduler.cancel',retry:'scheduler.retry',start:'scheduler.start'};
      if(!Object.hasOwn(routes,command.operation))return json(res,400,{error:'不支持的 operation'});
      const {operation,...payload}=command;
      return json(res,200,(await request(routes[operation],'Durable',{},payload)).data);
    }
    if (url.pathname.startsWith('/api/')) return json(res, 404, { error: '未知接口' });
    if (!['GET', 'HEAD'].includes(req.method)) return json(res, 405, { error: '方法不支持' });
    const requestedPath = decodeURIComponent(url.pathname);
    const filename = isPageRoute(requestedPath)
      ? path.join(root, 'index.html')
      : path.resolve(root, `.${requestedPath}`);
    if (!filename.startsWith(root + path.sep)) return json(res, 403, { error: '拒绝访问' });
    const info = await stat(filename); if (!info.isFile()) return json(res, 404, { error: '文件不存在' });
    res.writeHead(200, { 'Content-Type': types[path.extname(filename)] || 'application/octet-stream', 'Content-Length': info.size, 'X-Content-Type-Options': 'nosniff' });
    if (req.method === 'HEAD') return res.end(); createReadStream(filename).pipe(res);
  } catch (error) { if (res.headersSent) return res.end(); json(res, error.httpStatus || (error.code === 'ENOENT' ? 404 : error.status === 'timeout' ? 504 : 400), { error: error.message }); }
});
server.listen(port, host, () => domain.logger.info(`web 域已监听 http://${host}:${port}`, { layer:'WEB',component: 'Assembly' }));
let cleanupPromise;
function cleanup() {
  if(cleanupPromise)return cleanupPromise;
  pipelineRegistry.close();events.close();logs.close();
  cleanupPromise=new Promise(resolve=>server.close(resolve));return cleanupPromise;
}
async function stop() { cleanup();await domain.shutdown();process.exit(0); }
process.on('SIGTERM', stop);process.on('SIGINT', stop);
