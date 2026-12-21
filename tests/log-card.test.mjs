import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {extractLogFiles,logCardMode,elapsedLabel,expandedLogChildrenHeight} from '../src/log-card-model.mjs';
test('read-only file extraction preserves order, spaces and original text',()=>{
  const text='输出 "/work/对白 01.wav"，图片 /work/frame.png 视频 C:\\media\\clip.mp4 日志 ./out/meta.json 重复 /work/frame.png';
  const files=extractLogFiles(text);assert.deepEqual(files.map(f=>f.type),['audio','image','video','file']);assert.equal(files[0].path,'/work/对白 01.wav');assert.equal(text.includes('"/work/对白 01.wav"'),true);
  assert.equal(extractLogFiles('不是路径')[0],undefined);
  assert.equal(logCardMode({phase:'infer:start:1'}),'lifecycle');assert.equal(logCardMode({phase:'infer:start:1',ephemeral:true}),'progress');assert.equal(elapsedLabel(65),'1:05.00');assert.equal(elapsedLabel(59.999),'1:00.00');assert.equal(elapsedLabel(3600),'1:00:00.00');assert.equal(elapsedLabel(3661.23),'1:01:01.23');
});
test('expanded log height uses the actual visible space below the card, capped at one viewport',()=>{
  assert.equal(expandedLogChildrenHeight(564,940,550),390);
  assert.equal(expandedLogChildrenHeight(564,940,900),40);
  assert.equal(expandedLogChildrenHeight(564,940,1100),0);
  assert.equal(expandedLogChildrenHeight(564,940,100),564);
  assert.equal(expandedLogChildrenHeight(undefined,940,550),0);
});
test('one public card renders three modes, timer and supplied media without changing record',async()=>{
  const bundle=await build({entryPoints:[fileURLToPath(new URL('../src/library.js',import.meta.url))],bundle:true,platform:'node',format:'cjs',write:false,external:['react','react-dom'],loader:{'.css':'empty'}});const module={exports:{}};new Function('require','module','exports',bundle.outputFiles[0].text)(createRequire(import.meta.url),module,module.exports);
  const render=props=>renderToStaticMarkup(React.createElement(module.exports.LogCard,props));
  const record=Object.freeze({ts:100,level:'INFO',source_domain:'engines',component:'WhisperEngine',message:'输出 /work/a.wav 和 /work/b.png'});
  const plain=render({record,resolveMedia:()=>'/sample-tone.wav'});assert.match(plain,/data-mode="record"/);assert.match(plain,/<audio/);assert.match(plain,/滚动切换日志文件/);assert.match(plain,/输出 \/work\/a.wav 和 \/work\/b.png/);
  const running=render({record:{...record,phase:'infer:start:abc'},now:165});assert.match(running,/1:05\.00/);
  const finished=render({record:{...record,ts:136,phase:'infer:finish:abc'},startedAt:100,now:200});assert.match(finished,/36\.00 秒/);
  assert.match(render({record:{...record,phase:'infer:finish:abc'}}),/耗时未知/);
  assert.match(render({record:{...record,ephemeral:true,frac:.42}}),/data-mode="progress"/);
  assert.match(render({record}),/尚未提供可访问的预览地址/);
  const buildRecord=Object.freeze({...record,phase:'environment:build'});
  const buildHtml=render({record:buildRecord});
  assert.match(buildHtml,/data-mode="record"/);assert.doesNotMatch(buildHtml,/阶段计时/);
  assert.equal(buildRecord.phase,'environment:build');
});
