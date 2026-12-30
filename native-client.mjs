/** Koffi binding to the one native Atelier client. No wire protocol or receipt state. */
import { createRequire } from "node:module";
import { isSea } from "node:sea";
const koffi=createRequire(isSea()?process.execPath:import.meta.url)("koffi");
import { AsyncLocalStorage } from "node:async_hooks";

export class DomainExecutionFailed extends Error {
  constructor(payload) { super(JSON.stringify(payload)); this.payload = payload; }
}
class DomainRequestError extends Error {
  constructor(error) { super(`${error.status}: ${JSON.stringify(error.data)}`); Object.assign(this, error); }
}

if(!process.env.ATELIER_CLIENT)throw Error("ATELIER_CLIENT must point to the matched native ABI library");
const lib = koffi.load(process.env.ATELIER_CLIENT);
if (lib.func("uint32_t atelier_version()")() >>> 16 !== 2) throw Error("Atelier ABI 2 is required");
const callback = koffi.pointer(koffi.proto("void *Action(uint64_t,const char *)"));
const free = lib.func("void atelier_free(void *)");
const api = Object.fromEntries(Object.entries({open:"s",close:"u",handler:"usc",on:"usc",run:"uscc",
  bindings:"u",shutdown:"u",new_staging_file:"u",put_object:"uss",defer:"",finish:"up",ok:"s",fail:"s",log:"usss",begin:"ussscc",request:"usssc",registry:"uss",storage:"uss",logger:"uss",telemetry:"uss",notify:"uss",supervisor:"uss",runtime:"uss",observer:"uss"})
  .map(([name,args]) => [name, lib.func("atelier_"+name,"void *",Array.from(args,x=>({s:"const char *",u:"uint64_t",p:"void *",c:callback})[x]))]));
function unwrap(result) { if (result.error) throw new DomainRequestError(result.error); return result.ok; }
function take(p) {
  if (!p) throw Error("Native ABI returned no result");
  try { return unwrap(JSON.parse(koffi.decode(p,"char",-1))); } finally { free(p); }
}
function invoke(fn,...args) {
  return new Promise((resolve,reject) => fn.async(...args,(err,p)=>{
    try { if(err) throw err; resolve(take(p)); } catch(e) { reject(e); }
  }));
}
function failure(error) {
  return api.fail(JSON.stringify(error instanceof DomainExecutionFailed ? error.payload :
    {error:"handler_exception",reason:String(error)}));
}

export class AtelierDomain {
  constructor(domain) {
    this.domain = domain;
    this.handle = take(api.open(JSON.stringify({abi:2,domain})));
    this.scope = new AsyncLocalStorage();
    this.pins = new Set();
    this.logger = Object.fromEntries(["debug","info","warn","error"].map(level=>[level,(message,fields={})=>
      take(api.log(this.current,level,String(message),JSON.stringify(fields)))]));
  }
  get current() { const live=this.scope.getStore(); return live?.active ? live.scope : this.handle; }
  pin(fn) { const ptr=koffi.register(fn,callback); this.pins.add(ptr); return ptr; }
  makeCallback(fn, handler=false) {
    if(!fn) return null;
    return this.pin((scope,json)=>{
      const live={scope,active:handler};
      this.scope.run(live,async()=>{
        let output;
        try { output=api.ok(JSON.stringify(await fn(JSON.parse(json)) ?? null)); }
        catch(e) { output=failure(e); }
        finally { live.active=false; }
        try { take(api.finish(scope,output)); } catch(e) { console.error("ABI completion failed",String(e)); }
      });
      return api.defer();
    });
  }
  handler(name,fn,contract) {
    take(api.handler(this.handle,JSON.stringify({...contract,name}),this.makeCallback(fn,true)));
  }
  onEvent(event,fn) { take(api.on(this.handle,event,this.makeCallback(fn))); }
  onObservation(fn) { this.onEvent("observation",fn); }
  onLog(fn) { this.onEvent("log",fn); }
  onTelemetry(fn) { this.onEvent("telemetry",fn); }
  onNotify(fn) { this.onEvent("notify",fn); }
  onReceipt(fn) { this.onEvent("receipt",fn); }
  get bindings() { return take(api.bindings(this.handle)); }
  async runAsync({onStart,onClose}={}) {
    try { return await invoke(api.run,this.handle,null,this.makeCallback(onStart),this.makeCallback(onClose)); }
    finally {
      await invoke(api.close,this.handle);
      for(const ptr of this.pins) koffi.unregister(ptr);
      this.pins.clear();
    }
  }
  body(params={},data={},options={}) { return JSON.stringify({params,data,...(options.timeout==null?{}:{timeout_ms:Math.ceil(options.timeout*1000)})}); }
  request(target,kind,params={},data={},options={}) {
    return invoke(api.request,this.current,target,kind,this.body(params,data,options),null);
  }
  beginRequest(target,kind,params={},data={}) {
    let resolve,reject;
    const result=new Promise((ok,err)=>{resolve=ok;reject=err;});
    result.catch(()=>{}); // HTTP may release its wait before native completion.
    const done=this.pin((_,json)=>{
      try { resolve(unwrap(JSON.parse(json))); } catch(e) { reject(e); }
      setImmediate(()=>{if(this.pins.delete(done)) koffi.unregister(done);});
      return null;
    });
    try {
      const operationId=String(take(api.begin(this.current,target,kind,this.body(params,data),null,done)));
      return {operation_id:operationId,result};
    } catch(e) { if(this.pins.delete(done)) koffi.unregister(done); throw e; }
  }
  facility(method,operation,params={},data={}) { return invoke(api[method],this.current,operation,JSON.stringify({params,data})); }
  queryRuntime(params={}) { return this.facility("runtime","QueryRuntime",params); }
  queryHandlers(params={}) { return this.facility("registry","QueryHandlers",params); }
  queryLogs(params={}) { return this.facility("logger","QueryLogs",params); }
  queryProgress(params={}) { return this.facility("logger","QueryProgress",params); }
  queryObserver(params={}) { return this.facility("observer","QueryObserver",params); }
  subscribeObserver(params={}) { return this.facility("observer","SubscribeObserver",params); }
  subscribeLogs(params={}) { return this.facility("logger","SubscribeLogs",params); }
  subscribeTelemetry(params={}) { return this.facility("telemetry","SubscribeTelemetry",params); }
  subscribeNotify(params={}) { return this.facility("notify","SubscribeNotify",params); }
  storageQuery(params={}) { return this.facility("storage","StorageQuery",params); }
  storageInsert(record_id,category,data,upsert=true) { return this.facility("storage","StorageInsert",{record_id,category,upsert},data); }
  getObject(virtual_path,owner) { return this.facility("storage","StorageObjectGet",{virtual_path,...(owner?{owner}:{})}); }
  newStagingFile() { return invoke(api.new_staging_file,this.current); }
  putObject(virtualPath,stagingPath) { return invoke(api.put_object,this.current,virtualPath,stagingPath); }
  supervisorStart(domain) { return this.facility("supervisor","StartDomain",{domain}); }
  supervisorStop(domain) { return this.facility("supervisor","StopDomain",{domain}); }
  supervisorRestart(domain) { return this.facility("supervisor","RestartDomain",{domain}); }
  supervisorUpdate(domain) { return this.facility("supervisor","UpdateDomain",{domain}); }
  shutdown() { return invoke(api.shutdown,this.handle); }
}
