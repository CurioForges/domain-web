import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
const bundle=await build({entryPoints:[new URL('../src/composites/PublishExecutionProgress.jsx',import.meta.url).pathname],bundle:true,platform:'node',format:'cjs',write:false,external:['react','react-dom']});
const mod={exports:{}};
new Function('require','module','exports',bundle.outputFiles[0].text)(createRequire(import.meta.url),mod,mod.exports);
const render=(progress,detailed=false)=>renderToStaticMarkup(React.createElement(mod.exports.PublishExecutionProgress,{progress,detailed}));
test('historical tasks have no fabricated execution telemetry',()=>{
 assert.equal(render(undefined),'');assert.equal(render({completed_steps:2,upload:{}}),'');
 assert.doesNotMatch(render({window_id:'media',model_calls:null,repair_count:-1}),/模型调用|修复 .*次/);
});
test('window and source labels, zero counts and separate step arrays render correctly',()=>{
 for(const [id,label] of Object.entries({information:'发布信息',media:'媒体处理',submit:'提交发布'}))assert.match(render({window_id:id}),new RegExp(label));
 for(const [id,label] of Object.entries({program:'程序',cache:'缓存',model:'模型',repair:'修复'}))assert.match(render({execution_source:id}),new RegExp('执行来源：'+label));
 const progress={window_id:'information',model_calls:0,repair_count:2,window_completed:['title'],window_remaining:['tags','cover']};
 assert.match(render(progress),/模型调用 0 次/);assert.match(render(progress),/窗口剩余项目 2 项/);
 assert.doesNotMatch(render(progress),/>tags、cover</);assert.match(render(progress,true),/>tags、cover</);
});

test('actual operations and completed business items remain distinct',()=>{
 const progress={atomic_actions:19,failed_actions:2,no_progress_count:3,model_calls:11,window_completed:['title','description'],last_action:{kind:'click',result:'failed',code:'NOT_FOUND'}};
 const html=render(progress,true);
 for(const text of ['已执行操作 19 次','失败操作 2 次','窗口完成项目 2 项','模型调用 11 次','连续无进展','点击 · 失败 · NOT_FOUND'])assert.ok(html.includes(text),text);
 assert.doesNotMatch(render(progress),/NOT_FOUND|连续无进展/);
 assert.match(render({atomic_actions:0}),/已执行操作 0 次/);
 assert.doesNotMatch(render({atomic_actions:null,failed_actions:false}),/操作/);
});

test('atomic self-verification displays bounded diagnostic fields without dumping payloads',()=>{
 const last_action={kind:'set_text',result:'failed',action_id:'a-1',object_ref:{page_epoch:0,object_id:'title-1'},code:'INPUT_LIMIT',verification:{proof:'same_object',expected_length:40,actual_length:30,first_difference:30,max_length:30,changed:false,body:'PRIVATE BODY'}};
 const html=render({last_action},true);
 for(const text of ['同对象填写','原子自验失败','a-1','页面代次 0','title-1','预期长度 40','实际长度 30','首个差异位置 30','长度上限 30','未变化'])assert.ok(html.includes(text),text);
 assert.doesNotMatch(html,/PRIVATE BODY/);
 assert.match(render({last_action:{kind:'bind_target',result:'verified'}},true),/准备目标（未执行操作）.*原子自验通过/);
 assert.match(render({last_action:{kind:'click',result:'uncertain'}},true),/原子自验结果不明/);
});
