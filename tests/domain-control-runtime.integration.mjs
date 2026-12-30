import test from 'node:test';import assert from 'node:assert/strict';
const base=process.env.ATELIER_WEB_TEST_URL,probe=process.env.ATELIER_WEB_TEST_PROBE_DOMAIN==='atelier_web_migration_probe'?'atelier_web_migration_probe':null;
test('Native supervisor controls only the explicitly provisioned disposable probe',{skip:!base||!probe,timeout:30000},async()=>{
 const state=async()=>(await(await fetch(base+'/api/assembly')).json()).domains.find(d=>d.domain_id===probe);
 const wait=async(predicate)=>{for(let i=0;i<100;i++){const s=await state();if(predicate(s))return s;await new Promise(r=>setTimeout(r,100));}throw Error('probe state did not converge');};
 const control=async action=>{const response=await fetch(base+'/api/domain-control',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({domain:probe,action})});assert.equal(response.status,200,await response.text());};
 const running=await wait(s=>s?.status==='active');await control('stop');await wait(s=>s?.status==='stopped');await control('start');const started=await wait(s=>s?.status==='active');assert.notEqual(started.process?.pid,running.process?.pid);await control('restart');await wait(s=>s?.status==='active'&&s.process?.pid!==started.process?.pid);
});
