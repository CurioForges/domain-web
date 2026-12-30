import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
const base=process.env.ATELIER_WEB_TEST_URL,anchor=process.env.ATELIER_CAUSAL_ANCHOR;
test('mounted Web opens a real causal tree and node timeline',{skip:!base||!anchor,timeout:30000},async()=>{
 const browser=await chromium.launch({executablePath:process.env.ATELIER_TEST_CHROMIUM,headless:true});
 try{
  const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base+'/logs');
  await page.getByRole('button',{name:'查询因果树',exact:true}).click();
  const drawer=page.getByRole('dialog',{name:'内核因果日志'});
  await drawer.getByPlaceholder('输入内核 message_id').fill(anchor);
  await drawer.getByRole('button',{name:'查询因果树',exact:true}).click();
  await drawer.locator('.causal-node').first().waitFor();
  assert.ok(await drawer.locator('.causal-node').count()>1);
  await drawer.getByRole('button',{name:'查看详细日志'}).first().click();
  await drawer.locator('.log-card').first().waitFor();
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
