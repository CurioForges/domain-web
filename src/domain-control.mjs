// Presentation policy only; online status comes from the Kernel snapshot, not per-domain Ping calls.
export function domainOperation(domain){
  if(domain.process?.is_stopped||domain.status==='stopped')return {action:'start',label:'已关闭',verb:'启动'};
  if(domain.status==='spawning')return {action:null,label:'启动中',verb:''};
  if(domain.status==='active')return {action:'stop',label:'运行中',verb:'关闭'};
  return {action:'restart',label:'启动失败',verb:'重启'};
}
export async function controlDomain(domain,action){
  const response=await fetch('/api/domain-control',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({domain,action})});
  const result=await response.json();if(!response.ok)throw new Error(result.error||`HTTP ${response.status}`);
  // 域操作之后重新问一次内核，让可用性门控跟上真实状态。
  void (await import('./runtime-domains.mjs')).refreshRuntimeAvailability();
  return result;
}
