import {SseChannel} from './sse-channel.mjs';
// Web presentation of native SDK facilities; no HTTP upstream or IPC implementation.
export class KernelObservation {
  constructor(domain, { getDomainSnapshot = () => ({domains: []}) } = {}) {
    this.domain=domain;this.channel=new SseChannel('kernel-sdk-log-stream connected');
    this.getDomainSnapshot=getDomainSnapshot;
    this.auditInstanceId=null;this.auditAttemptInstanceId=null;this.auditAttemptAt=0;this.auditError=null;this.executions=null;
    domain.onLog(record=>this.publish(record));
  }
  publish(record) {
    this.channel.publish('',record);
  }
  async state() {
    const snapshot=await this.getDomainSnapshot();
    if(!snapshot||!Array.isArray(snapshot.domains))return {invocations:this.audit||[],domains:[],engines:null,error:'尚未收到内核域状态快照',checked_at:Date.now()/1000};
    const engines=snapshot.domains.find(d=>d.domain_id==='engines');
    const engineActive=String(engines?.status).toLowerCase()==='active';
    const now=Date.now();
    if(engineActive&&(this.auditAttemptInstanceId!==engines.instance_id||!this.auditAttemptAt||now-this.auditAttemptAt>15000)){
      this.auditAttemptInstanceId=engines.instance_id;
      this.auditAttemptAt=now;
      try{
        const inspected=(await this.domain.request('engines.inspect','Ephemeral',{}, {log_state:true})).data;
        this.audit=inspected.invocations;
        // 在途调用的实时计数来自域内存状态;审计记录只在存盘点落库,不能用它显示进度。
        this.executions=inspected.executions||null;
        this.auditAt=now;
        this.auditInstanceId=engines.instance_id;
        this.auditError=null;
      }catch(failure){this.auditError=failure.message;}
    }
    if(!engineActive)this.auditError=null;
    const invocations=this.audit||[];
    const executions=this.executions??invocations.filter(item=>['queued','running'].includes(String(item.status).toLowerCase()));
    const engineState=engineActive?{active_calls:executions.length,executions}:null;
    return {invocations,domains:snapshot.domains.map(d=>({domain_id:d.domain_id,status:d.status,instance_id:d.instance_id})),engines:engineState,error:this.auditError,checked_at:now/1000};
  }
  async history(searchParams) {
    // 支持的筛选与内核 QueryLogs 对齐；没有服务端筛选的自由文本（query）仍由前端在已载入记录内执行。
    const supported=new Set(['limit','before_id','level','layer','component','phase','source_domain','since_ts','keyword']);
    const unknown=[...searchParams.keys()].filter(key=>!supported.has(key));
    if(unknown.length)throw Object.assign(new Error(`日志端点不支持参数：${unknown.join('、')}；支持 ${[...supported].join('、')}`),{httpStatus:400});
    const limit=Number(searchParams.get('limit')||200);
    if(!Number.isInteger(limit)||limit<1||limit>2000)throw Object.assign(new Error('limit 必须在 1–2000 之间'),{httpStatus:400});
    const query={limit};
    const beforeIdValue=searchParams.get('before_id');
    if(beforeIdValue!==null){
      const beforeId=Number(beforeIdValue);
      if(!Number.isSafeInteger(beforeId)||beforeId<1)throw Object.assign(new Error('before_id 必须是正的安全整数'),{httpStatus:400});
      query.before_id=beforeId;
    }
    for(const key of ['level','layer','component','phase','source_domain']){
      const value=searchParams.get(key);
      if(value===null)continue;
      const trimmed=value.trim();
      if(!trimmed)throw Object.assign(new Error(`${key} 不能为空`),{httpStatus:400});
      if(trimmed.length>128)throw Object.assign(new Error(`${key} 长度不能超过 128`),{httpStatus:400});
      query[key]=trimmed;
    }
    const keywordValue=searchParams.get('keyword');
    if(keywordValue!==null){
      const keyword=keywordValue.trim();
      if(keyword.length>200)throw Object.assign(new Error('keyword 长度不能超过 200'),{httpStatus:400});
      if(keyword)query.keyword=keyword;
    }
    const sinceTsValue=searchParams.get('since_ts');
    if(sinceTsValue!==null){
      const sinceTs=Number(sinceTsValue);
      if(!Number.isFinite(sinceTs)||sinceTs<0)throw Object.assign(new Error('since_ts 必须是非负数字（秒）'),{httpStatus:400});
      query.since_ts=sinceTs;
    }
    const [history,progress]=await Promise.all([
      this.domain.queryLogs(query),
      this.domain.queryProgress(),
    ]);
    const filters=Object.fromEntries(Object.entries(query).filter(([key])=>!['limit','before_id'].includes(key)));
    return {logs:history.logs,active_progress:progress.progress,meta:{source:'kernel.hub_logs',transport:'sdk',limit,total:history.total,loaded:history.logs.length,has_more:history.has_more,next_before_id:history.next_before_id,filters}};
  }

  async stream(req,res) {
    // Attach before reading current progress so updates during the snapshot are retained.
    if(!this.channel.connect(req,res))return;
    try{const state=await this.domain.queryProgress();for(const row of state.progress)if(!this.channel.send(res,'',row))break;}
    catch{this.channel.disconnect(res);}
  }
  close(){this.channel.close();}
}
