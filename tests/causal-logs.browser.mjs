import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
const base=process.env.ATELIER_WEB_TEST_URL,anchor=process.env.ATELIER_CAUSAL_ANCHOR;
test('mounted Web expands existing log cards into real nested calls without a separate query panel',{skip:!base||!anchor,timeout:30000},async()=>{
 const browser=await chromium.launch({executablePath:process.env.ATELIER_TEST_CHROMIUM,headless:true});
 try{
  const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  const data=await (await fetch(base+'/api/logs?message_id='+encodeURIComponent(anchor))).json();
  const ordinary=data.logs.find(row=>row.causal?.event==='log');
  assert.ok(ordinary,'anchor must have an ordinary log visible in the original UI');
  await page.goto(base+'/logs');
  await page.getByRole('textbox',{name:'搜索日志关键词'}).fill(ordinary.message);
  const card=page.locator('[data-causal-message="'+anchor+'"]');
  await card.first().waitFor({timeout:10000});
  await card.first().getByRole('button',{name:'展开日志',exact:true}).first().click();
  const child=card.first().locator('[data-causal-message]').first();
  await child.waitFor({timeout:10000});
  await child.getByRole('button',{name:'展开日志',exact:true}).first().click();
  await child.locator('.log-card-children .log-card').first().waitFor();
  assert.equal(await page.getByRole('button',{name:'查询因果树',exact:true}).count(),0);
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
