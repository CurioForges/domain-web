import test from 'node:test';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
const bundle=await build({entryPoints:[fileURLToPath(new URL('../src/composites/PublishTaskCard.jsx',import.meta.url))],bundle:true,platform:'node',format:'cjs',write:false,external:['react','react-dom']});
const mod={exports:{}};
new Function('require','module','exports',bundle.outputFiles[0].text)(createRequire(import.meta.url),mod,mod.exports);
const render=(phase,percent,status='running')=>renderToStaticMarkup(React.createElement(mod.exports.PublishTaskCard,{task:{task_id:'test',kind:'publish',status,progress:{upload:{phase,percent}}}}));
test('stalled upload does not turn a running task into human intervention',()=>{
 const html=render('stalled',null);
 assert.match(html,/上传进度停滞，等待诊断/);assert.doesNotMatch(html,/需要人工|人工确认/);
 assert.match(render('stalled',null,'needs_human'),/需要人工处理/);
});
test('upload phases distinguish transport completion from platform readiness',()=>{
 assert.match(render('transferred',100),/传输完成，等待平台就绪/);
 assert.match(render('processing',null),/平台转码／处理中/);
 assert.match(render('confirmed',100),/上传已就绪/);
 assert.match(render('unknown',null),/正在重新观察上传状态/);
});
test('missing percentages stay indeterminate rather than zero or stalled',()=>{
 for(const percent of [null,undefined,'',false]){
 const html=render('unknown',percent);
 assert.match(html,/平台未提供可识别百分比/);
 assert.doesNotMatch(html,/aria-valuenow="0"|上传进度停滞/);
 }
 assert.match(render('uploading',0),/aria-valuenow="0"/);
});
