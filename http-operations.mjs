import {randomUUID} from "node:crypto";

/** Retain native ABI completions across separate HTTP requests. No message correlation or replay. */
export class HttpOperations {
  constructor(domain) { this.domain=domain; this.operations=new Map(); }
  begin(target,kind,params,data) {
    // An HTTP ticket is Web-owned, not a native cancellation ID.
    // Retain the single generated requestAsync promise across HTTP waits.
    const operation_id=randomUUID();
    const result=this.domain.request(target,kind,params,data);
    result.catch(()=>{});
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
