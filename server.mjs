import http from 'node:http';
import fs, { createReadStream } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createRequire } from 'node:module';
import { KernelObservation } from './kernel-observation.mjs';
import { MaintenanceObservation } from './maintenance-observation.mjs';
import { loadGlossaryTerms } from './term-store.mjs';
import { subtitleVtt } from './subtitle-format.mjs';
import {SseChannel,eventTopics} from './sse-channel.mjs';
import { listSettings, registerSettings, updateSettings } from './settings-store.mjs';
import { PipelineRegistry } from './pipeline-registry.mjs';
import { EnvironmentProgress } from './environment-progress.mjs';
import { webContracts } from './handler-contracts.mjs';
import { isPageRoute } from './src/route-manifest.mjs';
const require = createRequire(import.meta.url);
const { AtelierDomain } = require('atelier-sdk');
const domain = new AtelierDomain('web');
// 跨域调用不设业务超时。内核保证每条被受理的消息都有终态回执
// （Completed / TargetInvalid / ContractInvalid / ExecutionFailed）：目标不存在时前置拦截，
// 域退出或断连时内核/SDK 明确终结在途消息。因此这里省略 timeout，采用 SDK 默认等待，
// 不再为单个处理器编秒数；需要等待上限时由 HTTP 调用方决定，不由消息层猜。
// 实测参考（2026-11-04，修正前排查用）：publishers.tasks 100 条约 6.2s/708KB，
// publishers.accounts 约 0.4s，其余处理器 0.1–0.5s。慢的处理器按域自身优化，不靠调用方放宽。
const request=(target,type,params={},data={},options={}) => domain.request(target,type,params,data,options);
const installRoot = process.env.ATELIER_ROOT
  ? path.resolve(process.env.ATELIER_ROOT)
  : fileURLToPath(new URL('../../', import.meta.url));
const root = process.env.ATELIER_ROOT
  ? path.join(installRoot, 'dist')
  : fileURLToPath(new URL('./dist', import.meta.url));
const projectRoot = path.join(installRoot, 'data');
const pipelinesRoot = path.join(projectRoot, 'pipelines');
const jobsRoot = path.join(pipelinesRoot, 'jobs');
const endpoint = domain.bindings?.http;
const port = Number(endpoint?.port ?? process.env.ATELIER_WEB_PORT ?? 8790);
const host = endpoint?.host ?? process.env.ATELIER_WEB_HOST ?? '127.0.0.1';
const events = new SseChannel();
let latestDomainSnapshot = null;
let assemblySnapshot = null;
let assemblyQuery = null;
let assemblyGeneration = 0;
const logs = new KernelObservation(domain, {
  getDomainSnapshot: () => latestDomainSnapshot,
});
const maintenance = new MaintenanceObservation(domain);
// 管线注册表只接收两类推送：管线域的声明（pipeline_registry_update）与内核的域状态快照。
const pipelineRegistry = new PipelineRegistry(domain);
// 引擎账本：发布包落在 <ATELIER_ROOT>/engine-root/.venvs，开发态落在仓库根 .venvs。
const engineLedger = process.env.ATELIER_ROOT
  ? path.join(installRoot, 'engine-root', '.venvs', 'engine-environments.json')
  : path.join(installRoot, '.venvs', 'engine-environments.json');
async function readEngineLedger() {
  const raw = await readFile(engineLedger, 'utf8');
  const entries = JSON.parse(raw);
  return { ready: Object.keys(entries).length };
}
// 环境供给进度只由引擎域推送（web.env_progress）；没有推送时回落到读账本。
const environment = new EnvironmentProgress(domain, {
  readLedger: readEngineLedger,
  onPublish: snapshot => events.publish('env', snapshot),
});
function inspectPipelineJob(jobId, stepName) {
  const data = { view: 'job', job_id: jobId };
  if (typeof stepName === 'string' && stepName.trim()) data.step_name = stepName.trim();
  return request('pipelines.inspect', 'Ephemeral', {}, data);
}
const json = (res, code, data) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(data)); };
domain.handler('ping', msg => { if(msg.message_type==='ComponentProbe')domain.logger.info(`内核探针完成 message_id=${msg.message_id}`,{layer:'WEB',component:'SDK'});return { ok: true, domain: 'web', library: 'atelier-ui' }; }, webContracts.ping);
domain.handler('event', msg => { /** 将域业务事件转发给已连接的浏览器 SSE 客户端，返回投递连接数。 */ return { delivered: events.publish('business',msg.data) }; }, webContracts.event);
domain.handler('settings_register', async msg => {
  const pipelineSnapshot = await pipelineRegistry.view();
  return registerSettings(domain, msg, { resolveOptionsRef: ref => pipelineRegistry.optionsFor(ref, pipelineSnapshot.pipelines) });
}, webContracts.settings_register);
domain.handler('pipeline_registry_update', msg => { /** 接收 Pipeline 域的 Durable 完整声明快照；源域是唯一真源，这里只做协议形状校验。 */ return pipelineRegistry.accept(msg); }, webContracts.pipeline_registry_update);
domain.handler('env_progress', msg => { /** 接收引擎域的环境供给进度（needed/ready/total/stage）；只校验形状并转发给界面。 */ return environment.accept(msg); }, webContracts.env_progress);
domain.handler('settings_update', async msg => {
  if (typeof msg.source_domain !== 'string' || !msg.source_domain.trim()) throw new Error('设置更新请求无效');
  const pipelineSnapshot = await pipelineRegistry.view();
  await updateSettings(domain, { domain: msg.source_domain, section_id: msg.data?.section_id, patch: msg.data?.patch }, {
    resolveOptionsRef: ref => pipelineRegistry.optionsFor(ref, pipelineSnapshot.pipelines),
  });
  return { updated: true };
}, webContracts.settings_update);
function normalizeDomainSnapshot(value) {
  if (!value || typeof value.stream_id !== 'string' || !value.stream_id
    || !Number.isFinite(value.revision) || !Array.isArray(value.domains)
    || value.domains.some(item => !item || typeof item.domain_id !== 'string' || typeof item.status !== 'string')) return null;
  return { stream_id: value.stream_id, revision: value.revision, domains: value.domains.map(item => ({ ...item })) };
}
function rememberDomainSnapshot(value) {
  const snapshot = normalizeDomainSnapshot(value);
  if (!snapshot) return null;
  if (latestDomainSnapshot?.stream_id === snapshot.stream_id
    && snapshot.revision <= latestDomainSnapshot.revision) return latestDomainSnapshot;
  latestDomainSnapshot = snapshot;
  return snapshot;
}
function domainIsActive(domainId) {
  const state = (latestDomainSnapshot?.domains || []).find(item => item?.domain_id === domainId);
  if (!state) return true; // 还没有快照时交给内核判定，不额外发查询
  return String(state.status || '').toLowerCase() === 'active';
}
/**
 * 域是否**存在且在线**（付费域门禁用）。
 *
 * 只看 SSE 快照不够：内核在拓扑没变化时不会主动推 DomainStateSnapshot，
 * 于是"从来没收到过快照"会被误当成"在线"，付费域没装也照样去调用、拿 target_invalid。
 * 这里以 `/api/assembly` 的内核 runtime 回执为准（有缓存，拓扑变化才失效），
 * 快照事件只负责后续增量刷新。问不到内核时按不可用处理：宁可不显示，也不打无谓的调用。
 */
async function domainAvailable(domainId) {
  try {
    const snapshot = await readAssemblySnapshot();
    const state = (snapshot?.domains || []).find(item => item?.domain_id === domainId);
    if (!state) return false;
    return String(state.status || '').toLowerCase() === 'active';
  } catch {
    return false;
  }
}
function domainTopology(snapshot) {
  return JSON.stringify((snapshot?.domains || [])
    .map(({ domain_id, instance_id, generation, status }) => [domain_id, instance_id ?? null, generation ?? null, status])
    .sort(([left], [right]) => String(left).localeCompare(String(right))));
}
function invalidateAssemblySnapshot() {
  assemblySnapshot = null;
  assemblyGeneration += 1;
}
async function readAssemblySnapshot() {
  if (assemblySnapshot) return assemblySnapshot;
  if (assemblyQuery?.generation === assemblyGeneration) return assemblyQuery.promise;
  const generation = assemblyGeneration;
  const promise = (async () => {
    const runtimeSnapshot = await domain.queryRuntime();
    const runtime = runtimeSnapshot.domains;
    const result = {
      source: 'kernel.runtime',
      event_scope: 'unsubscribed',
      domains: runtime.map(item => ({ ...item, status: item.status.toLowerCase(), is_process: !!item.process?.command, runtime: item.process?.command ? `${item.process.command} (专用管道进程)` : 'Rust (内置宿主域)' })),
      active_routes: runtime.flatMap(item => item.routes),
      total_events: null,
      invalid_count: null,
      ledger: runtimeSnapshot.ledger,
    };
    if (generation === assemblyGeneration) assemblySnapshot = result;
    return result;
  })();
  assemblyQuery = { generation, promise };
  try { return await promise; }
  finally { if (assemblyQuery?.promise === promise) assemblyQuery = null; }
}
// Kernel snapshots are the source of truth for domain state. Ordinary transition
// observations may be lost, so only the complete snapshot is forwarded to browsers.
domain.onObservation(event => {
  if (event?.message_type !== 'DomainStateSnapshot') return;
  const previous = latestDomainSnapshot;
  const snapshot = rememberDomainSnapshot(event.details);
  if (snapshot) pipelineRegistry.onDomainStates(snapshot.domains);
  if (snapshot) environment.onDomainStates(snapshot.domains);
  if (snapshot) {
    if (domainTopology(previous) !== domainTopology(snapshot)) invalidateAssemblySnapshot();
    events.publish('runtime', snapshot);
  }
});
// Only the explicit developer probe needs receipt SSE. All RPC result data remains private to HTTP.
domain.onReceipt(frame => {if(frame.message_type==='ComponentProbe')events.publish('receipt',frame);});
domain.runAsync({onStart:async()=>{domain.enableFileInterception();await pipelineRegistry.start();await listen();await domain.subscribeObserver();await domain.subscribeLogs();await domain.subscribeTelemetry();await domain.subscribeNotify();},onClose:cleanup}).catch(error=>{process.stderr.write(String(error));process.exitCode=1;cleanup();});
async function body(req,maxBytes=16384) { let text = ''; for await (const chunk of req) { text += chunk; if (Buffer.byteLength(text) > maxBytes) throw new Error(`请求超过 ${maxBytes/1024} KB`); } return JSON.parse(text || '{}'); }
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.wav': 'audio/wav', '.mp4':'video/mp4', '.vtt':'text/vtt', '.srt':'application/x-subrip', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.png':'image/png' };
const artifactLabels = {final_video:'译制版视频',orig_video:'原版视频',target_subtitle:'译制版字幕',source_subtitle:'译制版原文字幕',orig_target_subtitle:'原版译文字幕',orig_source_subtitle:'原版原文字幕',cover_image:'16:9 封面',cover_image_4_3:'4:3 封面',cover_image_1_1:'1:1 封面',cover_image_3_4:'3:4 封面',orig_cover:'原版封面'};
const coverRatios = {cover_image:'16:9',cover_image_4_3:'4:3',cover_image_1_1:'1:1',cover_image_3_4:'3:4',orig_cover:'原版'};
function validJobId(value) { return /^[a-f0-9-]{36}$/i.test(value||''); }
const artifactFields = ['final_video','orig_video','target_subtitle','source_subtitle','orig_target_subtitle','orig_source_subtitle','cover_image','cover_image_4_3','cover_image_1_1','cover_image_3_4','orig_cover','energy'];
async function jobOutput(jobId) {
  try{
    const receipt=await domain.request('scheduler.get','Ephemeral',{}, {job_id:jobId}, {timeout:10});
    return (receipt?.data?.output)||{};
  }catch{return {};}
}
async function objectFile(ref) {
  const virtualPath=ref&&ref.virtual_path;
  if(!virtualPath) throw Object.assign(new Error('缺少逻辑路径'),{httpStatus:404});
  const object=await domain.getObject(virtualPath, ref.owner);
  const file=await realpath(object.physical_path);
  const root=await realpath(pipelinesRoot);
  if(!file.startsWith(root+path.sep))throw Object.assign(new Error('对象路径超出存储枢纽'),{httpStatus:403});
  const info=await stat(file);
  if(!info.isFile())throw Object.assign(new Error('对象不是文件'),{httpStatus:404});
  return {file,info,name:path.basename(object.virtual_path||virtualPath)};
}
async function jobSummary(jobId){
  // 摘要已直接入库(store_pipelines / pipelines_job_summaries)，按 job_id 查记录即可。
  try{
    const result=await domain.storageQuery({domain:'pipelines',category:'pipelines_job_summaries',filter:{job_id:String(jobId)},limit:1});
    const query=result?.data??result;
    const rows=Array.isArray(query?.items)?query.items:[];
    const outputs=rows[0]?.data?.outputs;
    return outputs&&typeof outputs==='object'?outputs:null;
  }catch{return null;}
}
async function summaryObject(jobId, output) {
  const ref=output?.summary;
  if(!ref?.virtual_path) return null;
  const {file}=await objectFile(ref);
  const summary=JSON.parse(await readFile(file,'utf8'));
  return summary?.outputs && typeof summary.outputs==='object' ? summary.outputs : null;
}
async function jobDir(jobId) {
  if (!validJobId(jobId)) throw Object.assign(new Error('无效任务 ID'),{httpStatus:400});
  const base=await realpath(jobsRoot),dir=await realpath(path.join(base,jobId));
  if(!dir.startsWith(base+path.sep))throw Object.assign(new Error('拒绝访问任务目录'),{httpStatus:403});
  return {base,dir};
}
async function artifactFile(jobId,field) {
  if(!artifactFields.includes(field))throw Object.assign(new Error('不支持的产物字段'),{httpStatus:400});
  const output=await jobOutput(jobId);
  const ref=(output?.objects||{})[field];
  if(ref?.virtual_path && ref.owner) return objectFile(ref);
  return legacyArtifactFile(jobId,field);
}
async function legacyArtifactFile(jobId,field) {
  // 迁移期回落：旧任务没有对象登记，仍按域根工作目录里的 summary 路径读。
  const {base,dir}=await jobDir(jobId),summary=JSON.parse(await readFile(path.join(dir,'pipeline_summary.json'),'utf8'));
  const raw=summary?.outputs?.[field];
  if(typeof raw!=='string'||!raw)throw Object.assign(new Error('任务没有该产物'),{httpStatus:404});
  const candidate=path.resolve(installRoot,raw);
  const file=await realpath(candidate);
  if(!file.startsWith(dir+path.sep)||!file.startsWith(base+path.sep))throw Object.assign(new Error('产物路径超出任务目录'),{httpStatus:403});
  const info=await stat(file);if(!info.isFile())throw Object.assign(new Error('产物不是文件'),{httpStatus:404});
  return {file,info};
}
// scheduler.list/get already provide the current attempt's authoritative output.
async function taskCardJob(job) {
  if(job.thumbnail) return job;
  const ref=job.output?.objects?.cover_image;
  const thumbnail=`/api/job-artifact?job_id=${encodeURIComponent(job.job_id)}&field=cover_image`;
  if(ref?.virtual_path && ref.owner) return {...job,thumbnail};
  // Preserve existing legacy artifacts without a scheduler or C4 query.
  try { await legacyArtifactFile(job.job_id,'cover_image'); return {...job,thumbnail}; }
  catch(error) {
    if(!['ENOENT','ENOTDIR'].includes(error.code)&&error.httpStatus!==404) throw error;
    return job;
  }
}
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if(req.method==='GET' && url.pathname==='/api/maintenance/stream'){maintenance.connect(req,res);return;}
    if(req.method==='GET' && url.pathname==='/api/maintenance/observations')return json(res,200,await maintenance.history(url.searchParams));
    if(req.method==='GET' && url.pathname==='/api/maintenance/progress')return json(res,200,await maintenance.activeProgress());
    if(req.method==='GET' && url.pathname==='/api/terms'){
      const [termsResult,handlersResult]=await Promise.allSettled([
        loadGlossaryTerms(options=>domain.storageQuery(options)),
        domain.queryHandlers({domain:'pipelines',include_inactive:false}),
      ]);
      if(termsResult.status==='rejected')throw termsResult.reason;
      const terms=termsResult.value.map(row=>({id:row.record_id,data:row.data}));
      const handlers=handlersResult.status==='fulfilled'
        ?(handlersResult.value?.routes||[])
        :[];
      return json(res,200,{terms,handlers,handler_error:handlersResult.status==='rejected'?(handlersResult.reason?.message||String(handlersResult.reason)):''});
    }
    if(req.method==='GET' && url.pathname==='/api/settings'){
      const pipelineSnapshot=await pipelineRegistry.view();
      const sections=await listSettings(domain,{resolveOptionsRef:ref=>pipelineRegistry.optionsFor(ref,pipelineSnapshot.pipelines)});
      return json(res,200,{sections});
    }
    if(req.method==='POST' && url.pathname==='/api/settings'){
      const input=await body(req);
      const pipelineSnapshot=await pipelineRegistry.view();
      const section=await updateSettings(domain,input,{resolveOptionsRef:ref=>pipelineRegistry.optionsFor(ref,pipelineSnapshot.pipelines)});
      // 通知拥有该设置区的域失效本地缓存；对方未实现时内核直接 TargetInvalid，忽略即可。
      domain.send(`${input.domain}.settings_changed`,'Ephemeral',{},{}).catch(()=>{});
      return json(res,200,{section});
    }
    if(req.method==='POST' && url.pathname==='/api/task-source/import'){
      if(req.headers['content-type']!=='application/octet-stream')return json(res,415,{error:'请发送所选视频文件的内容'});
      const filename = path.win32.basename(url.searchParams.get('name') || '') || 'video';
      const virtualPath = `task-sources/${randomUUID()}/${filename}`;
      const { owner, virtual_path } = await fs.promises.writeFile(`vfs://${virtualPath}`, req);
      return json(res, 201, { source_file: { owner, virtual_path } });
    }
    if(req.method==='POST' && url.pathname==='/api/handler-call'){
      const input=await body(req,16*1024*1024);
      if(typeof input.target!=='string'||!input.target.includes('.'))throw new Error('请提供完整处理器地址');
      if(!['Durable','Volatile','Ephemeral'].includes(input.message_type))throw new Error('无效消息类型');
      for(const key of ['params','data'])if(!input[key]||typeof input[key]!=='object'||Array.isArray(input[key]))throw new Error(`${key} 必须是 JSON 对象`);
      // 目标域是否存在只看内核元数据：域没运行时直接拒绝，不发出任何业务消息，
      // 因此不会产生 target_invalid 回执，也不污染观察流。
      // 目标域是否存在只问内核元数据；域没运行时直接拒绝，不发出任何业务消息。
      const owner=input.target.split('.',1)[0];
      if(owner!=='kernel'&&!domainIsActive(owner)){
        // 状态来自已收到的 DomainStateSnapshot，不再逐次向内核查询。
        return json(res,409,{error:`目标域未运行：${owner}`,status:'domain_not_running',domain:owner});
      }
      const message_id=await domain.send(input.target,input.message_type,input.params,input.data);
      return json(res,200,{message_id,target:input.target,status:'sent'});
    }
    if(req.method==='POST' && url.pathname==='/api/handler-result'){
      const input=await body(req);
      if(typeof input.message_id!=='string'||typeof input.timeout!=='number'||!Number.isFinite(input.timeout)||input.timeout<=0||input.timeout>86400)throw new Error('请提供消息 ID 和 0～86400 秒范围内的等待时间');
      // 0.3.0 的 waitResult 只接受 timeout，没有 signal：客户端断开时用本地竞速
      // 结束等待，避免浏览器已经走了、域还在空等满 timeout。
      const gate=new AbortController();
      const disconnected=()=>{if(!res.writableEnded)gate.abort();};res.on('close',disconnected);
      const cancelled=new Promise((_,reject)=>{gate.signal.addEventListener('abort',()=>{const error=new Error('等待已取消：客户端断开');error.status='cancelled';reject(error);},{once:true});});
      try{return json(res,200,{receipt:await Promise.race([domain.waitResult(input.message_id,{timeout:input.timeout}),cancelled])});}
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
      const requestedDomain=input.domain.trim();
      const isWebDomain=requestedDomain.toLowerCase()==='web';
      const targetDomain=isWebDomain?'web':requestedDomain;
      if(isWebDomain&&['stop','restart'].includes(input.action)){
        return json(res,403,{error:'Web 域允许更新或启动，不允许关闭或重启'});
      }
      let result;
      if(input.action==='update'){
        // Lifecycle actions identify the domain only; the kernel owns its process specification.
        result=await domain.supervisorUpdate(targetDomain);
      }else if(input.action==='start'){
        // The kernel reuses the complete saved DomainProcessSpec, including env.
        result=await domain.supervisorStart(targetDomain);
      }else{
        result=input.action==='stop'?await domain.supervisorStop(targetDomain):await domain.supervisorRestart(targetDomain);
      }
      invalidateAssemblySnapshot();
      return json(res,200,{result});
    }
    if(req.method==='GET' && url.pathname==='/api/component-job-result'){
      const jobId=url.searchParams.get('job_id');
      if(!validJobId(jobId))return json(res,400,{error:'无效任务 ID'});
      const response=await request('scheduler.get','Ephemeral',{}, {job_id:jobId});
      const job=response.data;
      let output=job.output||{},summaryAvailable=false;
      const storedSummary=await jobSummary(jobId);
      if(storedSummary){output=storedSummary;summaryAvailable=true;}
      else try{
        const objectOutput=await summaryObject(jobId,job.output||{});
        if(objectOutput){output=objectOutput;summaryAvailable=true;}
        else{
          const {dir}=await jobDir(jobId);
          const summary=JSON.parse(await readFile(path.join(dir,'pipeline_summary.json'),'utf8'));
          if(summary?.outputs&&typeof summary.outputs==='object'){output=summary.outputs;summaryAvailable=true;}
        }
      }catch(error){if(error.code!=='ENOENT'&&error.code!=='ENOTDIR')throw error;}
      const media={covers:[],files:[],translatedSubtitles:[],originalSubtitles:[]};
      const available={};
      for(const field of artifactFields){
        const raw=output[field],objectRef=raw&&typeof raw==='object'&&typeof raw.owner==='string'&&typeof raw.virtual_path==='string'?raw:null;
        if((typeof raw!=='string'||!raw)&&!objectRef)continue;
        try{await artifactFile(jobId,field);available[field]=true;}catch{available[field]=false;continue;}
        const src=`/api/job-artifact?job_id=${encodeURIComponent(jobId)}&field=${encodeURIComponent(field)}`;
        const name=typeof raw==='string'?path.basename(raw):path.basename(objectRef.name||objectRef.virtual_path);
        const item={field,label:artifactLabels[field],name,src};
        if(field==='final_video')media.translatedVideo={src,poster:null,label:item.label};
        else if(field==='orig_video')media.originalVideo={src,poster:null,label:item.label};
        else if(field.startsWith('cover_')||field==='orig_cover')media.covers.push({...item,ratio:coverRatios[field]||item.label});
        else{
          media.files.push(item);
          if(field.endsWith('_subtitle')){
            const track={src:`${src}&format=vtt`,label:item.label,lang:field.includes('target')?String(output.target_lang||''):String(output.source_lang||'')};
            (field.startsWith('orig_')?media.originalSubtitles:media.translatedSubtitles).push(track);
          }
        }
      }
      const translatedCover=media.covers.find(item=>item.field==='cover_image')||media.covers.find(item=>item.field.startsWith('cover_'));
      const originalCover=media.covers.find(item=>item.field==='orig_cover');
      if(media.translatedVideo)media.translatedVideo.poster=translatedCover?.src||null;
      if(media.originalVideo)media.originalVideo.poster=originalCover?.src||null;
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
      const {file,info,name}=await artifactFile(url.searchParams.get('job_id'),url.searchParams.get('field'));
      if(url.searchParams.get('format')==='vtt'&&url.searchParams.get('field').endsWith('_subtitle')){
        res.writeHead(200,{'Content-Type':'text/vtt; charset=utf-8','X-Content-Type-Options':'nosniff','Cache-Control':'no-store'});
        return res.end(subtitleVtt(await readFile(file,'utf8')));
      }
      const range=req.headers.range;
      const common={'Content-Type':types[path.extname(name||file).toLowerCase()]||'application/octet-stream','Accept-Ranges':'bytes','X-Content-Type-Options':'nosniff','Cache-Control':'no-store'};
      if(range){const match=/^bytes=(\d*)-(\d*)$/.exec(range);if(!match)return json(res,416,{error:'无效媒体范围'});const start=match[1]?Number(match[1]):Math.max(0,info.size-Number(match[2]));const end=match[2]&&match[1]?Math.min(Number(match[2]),info.size-1):info.size-1;if(start>end||start>=info.size)return json(res,416,{error:'媒体范围超出文件长度'});res.writeHead(206,{...common,'Content-Length':end-start+1,'Content-Range':`bytes ${start}-${end}/${info.size}`});if(req.method==='HEAD')return res.end();return createReadStream(file,{start,end}).pipe(res);}
      res.writeHead(200,{...common,'Content-Length':info.size});if(req.method==='HEAD')return res.end();return createReadStream(file).pipe(res);
    }
    if(req.method==='GET' && url.pathname==='/api/component-batch-two'){
      // publishers 是付费域：不在线/未装时**不问它**，返回空集合而不是 target_invalid。
      // 判定读内核 runtime 回执（domainAvailable），不额外轮询。
      const publishersUp=await domainAvailable('publishers');
      const requests=[['jobs','scheduler.list',{}],['channels','daemons.channels',{}],['videos','daemons.videos',{}]];
      if(publishersUp)requests.push(['accounts','publishers.accounts',{}],['tasks','publishers.tasks',{limit:100}]);
      const results=await Promise.allSettled(requests.map(([,target,data])=>request(target,'Ephemeral',{},data)));
      const result={errors:[]};results.forEach((entry,index)=>{const [key,target]=requests[index];if(entry.status==='fulfilled'){const data=entry.value.data;result[key]=key==='jobs'?data.jobs:data;}else{result[key]=[];result.errors.push({target,error:entry.reason.message});}});
      if(!publishersUp){result.accounts=[];result.tasks=[];}
      return json(res,200,result);
    }
    if(req.method==='GET' && url.pathname==='/api/component-batch-three'){
      // publishers 不在线时跳过它的两个查询（accounts / publish_tasks），返回空集合。
      // 这样页面刷新不会在后台反复撞 target_invalid，也不用前端轮询探测域是否还在。
      const publishersUp=await domainAvailable('publishers');
      const requests=[
        ['channels',()=>request('daemons.channels','Ephemeral')],
        ['videos',()=>request('daemons.videos','Ephemeral')],
        ['accounts',publishersUp?()=>request('publishers.accounts','Ephemeral'):async()=>[]],
        ['jobs',()=>request('scheduler.list','Ephemeral')],
        ['publish_tasks',publishersUp?()=>request('publishers.tasks','Ephemeral',{}, {kind:'publish',limit:500}):async()=>[]],
        ['bindings',()=>domain.storageQuery({domain:'scheduler',category:'scheduler_channel_targets',limit:500})],
        ['terms',()=>loadGlossaryTerms(options=>domain.storageQuery(options))],
        ['term_handlers',()=>domain.queryHandlers({domain:'pipelines',include_inactive:false})],
      ];
      const settled=await Promise.allSettled(requests.map(([,load])=>load()));
      const result={errors:[]};
      settled.forEach((entry,index)=>{
        const [key]=requests[index];
        if(entry.status==='rejected'){result[key]=[];result.errors.push({source:key,error:entry.reason?.message||String(entry.reason)});return;}
        const value=entry.value?.data??entry.value;
        if(key==='jobs')result[key]=value?.jobs||[];
        else if(key==='publish_tasks'||key==='accounts'||key==='channels'||key==='videos'||key==='bindings'||key==='terms')result[key]=Array.isArray(value)?value:Array.isArray(value?.items)?value.items:[];
        else result[key]=value;
      });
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
      // 发布账号只有 publishers 在线才问；否则返回空且不写 accounts_error。
      const publishersUp=await domainAvailable('publishers');
      const [pipelineResult,accountsResult]=await Promise.allSettled([
        pipelineRegistry.view(),
        publishersUp?request('publishers.accounts','Ephemeral'):Promise.resolve({data:[]}),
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
    if(req.method==='GET' && (url.pathname==='/api/component-job-card'||url.pathname==='/api/component-job-detail')){
      const jobId=url.searchParams.get('job_id');
      if(!validJobId(jobId))return json(res,400,{error:'无效任务 ID'});
      const detail=url.pathname==='/api/component-job-detail';
      const [job,inspection]=await Promise.all([
        request('scheduler.get','Ephemeral',{}, {job_id:jobId}),
        detail?inspectPipelineJob(jobId,url.searchParams.get('step_name')):Promise.resolve(null),
      ]);
      return json(res,200,{job:await taskCardJob(job.data),...(detail?{inspection:inspection.data}:{})});
    }
    if(req.method==='GET' && url.pathname==='/api/component-data'){
      const [jobs,pipelineSnapshot]=await Promise.all([request('scheduler.list','Ephemeral'),pipelineRegistry.view()]);
      let videos=[],metadata_error=null;
      try{videos=(await request('daemons.videos','Ephemeral')).data;}catch(error){metadata_error=error.message;}
      const requestedJobId=url.searchParams.get('job_id');
      const requestedStepName=url.searchParams.get('step_name');
      const selected=requestedJobId||jobs.data.jobs[0]?.job_id;
      const inspection=requestedJobId?(await inspectPipelineJob(requestedJobId,requestedStepName)).data:{runs:[],checkpoints:[]};
      const cards=await Promise.all(jobs.data.jobs.map(taskCardJob));
      return json(res,200,{jobs:cards,pipelines:pipelineSnapshot.pipelines,pipeline_registry:pipelineSnapshot.pipeline_registry,videos,metadata_error,inspection,selection_job_id:selected,source:{jobs:'scheduler.list',pipelines:'pipelines.pipeline_registry_update',videos:'daemons.videos'}});
    }
    if(req.method==='GET' && url.pathname==='/api/handlers'){
      const options={include_inactive:url.searchParams.get('include_inactive')==='true'};
      for(const key of ['domain','target','handler'])if(url.searchParams.has(key))options[key]=url.searchParams.get(key);
      const result=await domain.queryHandlers(options);
      return json(res,200,{...result,source:'kernel.registry',queried_at:new Date().toISOString()});
    }
    if(req.method==='GET' && url.pathname==='/api/logs/state')return json(res,200,await logs.state());
    if(req.method==='GET' && url.pathname==='/api/logs')return json(res,200,await logs.history(url.searchParams));
    if(req.method==='GET' && url.pathname==='/api/logs/stream'){await logs.stream(req,res);return;}
    if(req.method==='POST' && url.pathname==='/api/assembly/refresh'){
      invalidateAssemblySnapshot();
      return json(res,200,await readAssemblySnapshot());
    }
    if(req.method==='GET' && url.pathname==='/api/assembly'){
      return json(res,200,await readAssemblySnapshot());
    }
    if(req.method==='GET' && url.pathname==='/api/environments')return json(res,200,await environment.view());
    if (req.method === 'GET' && url.pathname === '/api/health') return json(res, 200, { ok: true, domain: 'web', transport: 'named-endpoints', mode: 'component-showcase' });
    if (req.method === 'GET' && url.pathname === '/api/events') {
      const topics=eventTopics(url.searchParams);
      if(!events.connect(req,res,topics))return;
      if(topics.has('runtime')){
        const current=latestDomainSnapshot;
        if(current)events.send(res,'runtime',current);
      }
      if(topics.has('env')){
        const current=await environment.view();
        events.send(res,'env',current);
      }
      return;
    }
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
      const routes={submit:'scheduler.submit',cancel:'scheduler.cancel',retry:'scheduler.retry',start:'scheduler.start',delete:'scheduler.delete',republish:'scheduler.republish',publish_discard:'scheduler.publish_discard'};
      if(!Object.hasOwn(routes,command.operation))return json(res,400,{error:'不支持的 operation'});
      const {operation,...payload}=command;
      const target=routes[operation];
      // 命令走 send + waitResult：request() 超时会在 finally 里 forgetResult 丢掉结果槽，
      // 而命令可能已被受理。这里先拿 message_id，超时就把 ID 交还调用方，可再按 ID 补取终态。
      const message_id=await domain.send(target,'Durable',{},payload);
      try {
        const receipt=await domain.waitResult(message_id);
        const data=receipt?.data;
        return json(res,200,data&&typeof data==='object'&&!Array.isArray(data)?{...data,message_id}:{message_id,data});
      } catch (error) {
        if(error?.status==='timeout'||error?.status==='cancelled')
          return json(res,202,{message_id,target,status:error.status,pending:true,
            error:'命令已被受理但本地等待超时，可用 message_id 通过 /api/handler-result 补取终态'});
        throw error;
      }
    }
    if (url.pathname.startsWith('/api/')) return json(res, 404, { error: '未知接口' });
    if (!['GET', 'HEAD'].includes(req.method)) return json(res, 405, { error: '方法不支持' });
    const requestedPath = decodeURIComponent(url.pathname);
    const filename = isPageRoute(requestedPath)
      ? path.join(root, 'index.html')
      : path.resolve(root, `.${requestedPath}`);
    if (!filename.startsWith(root + path.sep)) return json(res, 403, { error: '拒绝访问' });
    const info = await stat(filename); if (!info.isFile()) return json(res, 404, { error: '文件不存在' });
    // 入口 HTML 必须每次回源,否则刷新后仍指向已删除的旧 bundle;带哈希的资源可长期缓存。
    const isEntry = path.basename(filename) === 'index.html';
    const cache = isEntry ? 'no-store' : (path.dirname(filename).endsWith(`${path.sep}assets`) ? 'public, max-age=31536000, immutable' : 'no-cache');
    res.writeHead(200, { 'Content-Type': types[path.extname(filename)] || 'application/octet-stream', 'Content-Length': info.size, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': cache });
    if (req.method === 'HEAD') return res.end(); createReadStream(filename).pipe(res);
  } catch (error) { if (res.headersSent) return res.end(); json(res, error.httpStatus || (error.code === 'ENOENT' ? 404 : error.status === 'timeout' ? 504 : 400), { error: error.message }); }
});
async function listen() {
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,host,()=>{server.off('error',reject);resolve();});});
  domain.logger.info(`web 域已监听内部端点 http://${host}:${port}`, {layer:'WEB',component:'Assembly'});
  domain.logger.info('跨域调用不设业务超时：等待内核终态回执；命令用 send + waitResult 保留 message_id', {layer:'WEB',component:'Assembly'});
}
let cleanupPromise;
function cleanup() {
  if(cleanupPromise)return cleanupPromise;
  pipelineRegistry.close();environment.close();events.close();logs.close();maintenance.close();
  cleanupPromise=new Promise(resolve=>server.close(resolve));return cleanupPromise;
}
async function stop() { cleanup();await domain.shutdown();process.exit(0); }
process.on('SIGTERM', stop);process.on('SIGINT', stop);
