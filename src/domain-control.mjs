// Presentation policy only; service state remains authoritative in the kernel snapshot.
export function domainOperation(domain){
  if(domain.process?.is_stopped||domain.status==='stopped')return {action:'start',label:'已关闭',verb:'启动'};
  if(domain.status==='spawning')return {action:null,label:'启动中',verb:''};
  if(domain.status==='active'&&domain.ready===true)return {action:'stop',label:'就绪',verb:'关闭'};
  if(domain.status==='active'&&domain.ready===null)return {action:null,label:'启动中',verb:''};
  return {action:'restart',label:'启动失败',verb:'重启'};
}
export async function controlDomain(domain,action){
  const response=await fetch('/api/domain-control',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({domain,action})});
  const result=await response.json();if(!response.ok)throw new Error(result.error||`HTTP ${response.status}`);
  return result;
}
