import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
const base=process.env.ATELIER_WEB_TEST_URL,anchor=process.env.ATELIER_CAUSAL_ANCHOR;
test('mounted Web expands ordinary log cards without rendering structural lifecycle events or empty child calls',{skip:!base||!anchor,timeout:30000},async()=>{
 const browser=await chromium.launch({executablePath:process.env.ATELIER_TEST_CHROMIUM,headless:true});
 try{
  const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  const data=await (await fetch(base+'/api/logs?message_id='+encodeURIComponent(anchor))).json();
  const ordinary=data.logs.filter(row=>row.causal?.event==='log'||!row.causal?.event);
  assert.ok(ordinary.length,'anchor must have an actual log');
  const relation=await (await fetch(base+'/api/logs?message_id='+encodeURIComponent(anchor)+'&relation=children&limit=100')).json();
  assert.ok(relation.nodes.length>0,'anchor must have real child events');
  const emptyIds=[];
  for(const node of relation.nodes){
   const detail=await (await fetch(base+'/api/logs?message_id='+encodeURIComponent(node.message_id))).json();
   if(!detail.has_more&&!detail.logs.some(row=>row.causal?.event==='log'||!row.causal?.event))emptyIds.push(node.message_id);
  }
  assert.ok(emptyIds.length>0,'fixture must contain a real event-only child');
  await page.goto(base+'/logs');
  await page.getByRole('textbox',{name:'搜索日志关键词'}).fill(ordinary[0].message);
  const card=page.locator('[data-causal-message="'+anchor+'"]');
  await card.first().waitFor({timeout:10000});
  await card.first().getByRole('button',{name:'展开日志',exact:true}).first().click();
  await card.locator('.log-card-children .log-card-message').first().waitFor({timeout:10000});
  const text=await card.locator('.log-card-children .log-card-message').allTextContents();
  assert.ok(text.includes(ordinary[0].message));
  assert.ok(!text.some(t=>['message_status','submission','handler_enter','handler_exit','period_start','period_finish'].includes(t)));
  for(const id of emptyIds)assert.equal(await card.locator('[data-causal-message="'+id+'"]').count(),0);
  assert.equal(await page.getByRole('button',{name:'查询因果树',exact:true}).count(),0);
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({actualOrdinary:ordinary.length,emptyChildren:emptyIds.length,renderedMessages:text.length}));
 }finally{await browser.close();}
});
