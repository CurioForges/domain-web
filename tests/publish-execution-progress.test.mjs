import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
const bundle=await build({entryPoints:[fileURLToPath(new URL('../src/composites/PublishExecutionProgress.jsx',import.meta.url))],bundle:true,platform:'node',format:'cjs',write:false,external:['react','react-dom']});
const mod={exports:{}};
new Function('require','module','exports',bundle.outputFiles[0].text)(createRequire(import.meta.url),mod,mod.exports);
const render=(progress,detailed=false)=>renderToStaticMarkup(React.createElement(mod.exports.PublishExecutionProgress,{progress,detailed}));

test('actual batch counts and per-action outcomes are shown without model payloads',()=>{
 const html=render({action_batch:{returned:5,executed:3,succeeded:2,failed:1,skipped:0,unexecuted:2,atomic_calls:4,actions:[{kind:'click',status:'verified',body:'PRIVATE'},{kind:'input',status:'failed',code:'ATOMIC_TARGET_CHANGED'}]}},true);
 for(const text of ['本批返回 5 步','执行 3 步','成功 2 步','失败 1 步','未执行 2 步','原子调用 4 步','本批逐项结果','ATOMIC_TARGET_CHANGED'])assert.ok(html.includes(text),text);
 assert.doesNotMatch(html,/PRIVATE/);
 assert.match(render({action_batch:{actions:[{kind:'click',status:'unexecuted',reason:'previous_effect_completed'}]}},true),/未执行 · 先前动作已完成目标/);
 const cached=render({cache_atomic_actions:7,cache_diagnostic:{status:'partial_hit',reason:'control_identity_missing'},phase_model_calls:{upload:0,information:0,cover:2}},true);
 for(const text of ['缓存执行 7 次','部分回放','部分控件缺少唯一身份','上传文件 0 次','填写信息 0 次','选择封面 2 次'])assert.ok(cached.includes(text),text);
});
test('historical tasks have no fabricated execution telemetry',()=>{
 assert.equal(render(undefined),'');assert.equal(render({completed_steps:2,upload:{}}),'');
 assert.doesNotMatch(render({window_id:'media',model_calls:null,repair_count:-1}),/模型调用|修复 .*次/);
});
test('window and source labels, zero counts and separate step arrays render correctly',()=>{
 for(const [id,label] of Object.entries({upload:'上传文件',information:'填写信息',cover:'选择封面',declaration:'切换声明',wait_upload:'等待上传',media:'媒体处理',submit:'点击发布'}))assert.match(render({window_id:id}),new RegExp(label));
 for(const [id,label] of Object.entries({program:'程序',cache:'缓存',model:'模型',repair:'修复'}))assert.match(render({execution_source:id}),new RegExp('执行来源：'+label));
 const progress={window_id:'information',model_calls:0,repair_count:2,window_completed:['title'],window_remaining:['tags','cover']};
 assert.match(render(progress),/模型调用 0 次/);assert.match(render(progress),/窗口剩余项目 2 项/);
 assert.doesNotMatch(render(progress),/>tags、cover</);assert.match(render(progress,true),/>tags、cover</);
 const phased=render({window_id:'cover',phase_index:3,total_phases:6,model_calls:4,base_model_calls:3,repair_count:1});
 assert.match(phased,/基础调用 3 次/);assert.match(phased,/阶段 3 \/ 6/);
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
