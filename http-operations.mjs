import {randomUUID} from "node:crypto";

/** Retain native ABI completions across separate HTTP requests. No message correlation or replay. */
export class HttpOperations {
  constructor(domain) { this.domain=domain; this.epoch=randomUUID(); this.operations=new Map(); }
  begin(target,kind,params,data) {
    const {operation_id:native_id,result}=this.domain.beginRequest(target,kind,params,data);
    // Native operation IDs are client-local; prevent old browser tickets matching a restarted Web.
    const operation_id=`${this.epoch}:${native_id}`;
    this.operations.set(operation_id,result);
    return {operation_id,target,status:'accepted'};
  }
  async wait(id,seconds,signal) {
    const promise=this.operations.get(id);
    if(!promise) throw Object.assign(new Error('HTTP operation not retained'),{status:'not_found'});
    let timer,abort;
    const deadline=new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Object.assign(new Error('HTTP wait timeout'),{status:'timeout'})),seconds*1000);
      abort=()=>reject(Object.assign(new Error('HTTP client disconnected'),{status:'cancelled'}));
      if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true});
    });
    try{return await Promise.race([promise,deadline]);}
    finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
  }
  forget(id) { return this.operations.delete(id); }
  close() { this.operations.clear(); }
}
