/** Web domain convenience methods over the Kernel's generated language binding. */
import {createRequire} from 'node:module';
import {isSea} from 'node:sea';
import path from 'node:path';
import {AsyncLocalStorage} from 'node:async_hooks';
import {wireJson} from './json-wire.mjs';

const library=process.env.ATELIER_CLIENT;
if(!library)throw Error('ATELIER_CLIENT must point to the matched native ABI library');
const bindingPath=path.join(path.dirname(path.resolve(library)),'bindings','node','index.cjs');
const {Binding}=createRequire(isSea()?process.execPath:import.meta.url)(bindingPath);

class DomainRequestError extends Error {
  constructor(error){super(`${error.status}: ${wireJson(error.data)}`);Object.assign(this,error);}
}
function unwrap(envelope){
  if(envelope.error)throw new DomainRequestError(envelope.error);
  return envelope.ok;
}

export class AtelierDomain {
  constructor(domain){
    this.domain=domain;
    this.api=new Binding(library);
    this.handle=unwrap(this.api.open({abi:2,domain}));
    this.scope=new AsyncLocalStorage();
    this.logger=Object.fromEntries(['debug','info','warn','error'].map(level=>[level,(message,fields={})=>
      unwrap(this.api.log(this.current,level,String(message),fields))]));
  }
  get current(){const ctx=this.scope.getStore();return ctx?.active?ctx.scope:this.handle;}
  // Host-language scope selection only. Generated binding owns callbacks, JSON,
  // deferred completion, native output lifetimes and ABI declarations.
  callback(fn,handler=false){
    if(!fn)return null;
    return (scope,message)=>{
      const ctx={scope,active:handler};
      return this.scope.run(ctx,async()=>{
        try{return await fn(message);}
        finally{ctx.active=false;}
      });
    };
  }
  handler(name,fn,contract){unwrap(this.api.handler(this.handle,{...contract,name},this.callback(fn,true)));}
  onEvent(event,fn){unwrap(this.api.on(this.handle,event,this.callback(fn)));}
  onObservation(fn){this.onEvent('observation',fn);}
  onLog(fn){this.onEvent('log',fn);}
  onTelemetry(fn){this.onEvent('telemetry',fn);}
  onNotify(fn){this.onEvent('notify',fn);}
  onReceipt(fn){this.onEvent('receipt',fn);}
  get bindings(){return unwrap(this.api.bindings(this.handle));}
  async runAsync({onStart,onClose}={}){
    try{return unwrap(await this.api.runAsync(this.handle,null,this.callback(onStart),this.callback(onClose)));}
    finally{unwrap(await this.api.closeAsync(this.handle));}
  }
  request(target,kind,params={},data={},options={}){
    const body={params,data,...(options.timeout==null?{}:{timeout_ms:Math.ceil(options.timeout*1000)})};
    return this.api.requestAsync(this.current,target,kind,body,null).then(unwrap);
  }
  facility(method,operation,params={},data={}){
    return this.api[method+'Async'](this.current,operation,{params,data}).then(unwrap);
  }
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
  newStagingFile() { return this.api.new_staging_fileAsync(this.current).then(unwrap); }
  putObject(virtualPath,stagingPath) { return this.api.put_objectAsync(this.current,virtualPath,stagingPath).then(unwrap); }
  supervisorStart(domain) { return this.facility("supervisor","StartDomain",{domain}); }
  supervisorStop(domain) { return this.facility("supervisor","StopDomain",{domain}); }
  supervisorRestart(domain) { return this.facility("supervisor","RestartDomain",{domain}); }
  supervisorUpdate(domain) { return this.facility("supervisor","UpdateDomain",{domain}); }
  shutdown() { return this.api.shutdownAsync(this.handle).then(unwrap); }
}
