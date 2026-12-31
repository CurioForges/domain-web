import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
const base=process.env.ATELIER_WEB_TEST_URL,keyword=process.env.ATELIER_CAUSAL_KEYWORD;
test('mounted Web expands actual nested log groups without any per-card query',{skip:!base||!keyword},async()=>{
 const {logs}=await (await fetch(base+'/api/logs?'+new URLSearchParams({keyword,limit:'200'}))).json();
 const groups=new Map();
 for(const log of logs){
   const c=log.causal;
   if(!groups.has(c.group_id))groups.set(c.group_id,{parent:c.parent_group_id,rows:[]});
   groups.get(c.group_id).rows.push(log);
 }
 assert.ok(groups.size>3);
 const browser=await chromium.launch({executablePath:process.env.ATELIER_TEST_CHROMIUM,headless:true});
 try{
   const page=await browser.newPage({viewport:{width:1440,height:1100}});
   const errors=[],requests=[];page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(r.url().includes('/api/logs?'))requests.push(r.url());});
   await page.goto(base+'/logs');
   await page.locator('input').filter({visible:true}).first().waitFor();
   await page.getByRole('textbox',{name:/搜索日志关键词/}).fill(keyword);
   const rootIds=[...groups].filter(([,v])=>v.parent==null).map(([k])=>k);
   assert.equal(rootIds.length,1,'test uses one visible root');
   const selector=id=>'[data-log-group="'+id+'"]';
   const root=page.locator(selector(rootIds[0]));
   await root.waitFor();
   // Wait for the user-triggered filtered history response before measuring expansion.
   await page.waitForFunction(()=>!document.querySelector('button:disabled')||document.body.textContent.includes('历史'));
   await page.waitForTimeout(600);
   const initial=requests.length;
   let expanded=0,raw=0;
   const visit=async id=>{
     const card=page.locator(selector(id));await card.waitFor();
     const button=card.locator(':scope > footer button[aria-expanded]');
     await button.click();expanded++;
     const own=card.locator(':scope > .log-card-children > article:not([data-log-group])');
     assert.equal(await own.count(),groups.get(id).rows.length);
     raw+=await own.count();
     for(const [child,v] of groups)if(v.parent===id)await visit(child);
   };
   await visit(rootIds[0]);
   assert.equal(expanded,groups.size);assert.equal(raw,logs.length);
   assert.equal(requests.length,initial,'expansion must not request relation or per-card logs');
   assert.deepEqual(errors,[]);
   if(process.env.ATELIER_CAUSAL_SCREENSHOT)await page.screenshot({path:process.env.ATELIER_CAUSAL_SCREENSHOT});
   console.log(JSON.stringify({expanded,raw,additionalHistoryQueries:requests.length-initial,pageErrors:errors.length}));
 }finally{await browser.close();}
});
