import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
test('actual view components render lifecycle and four progress states',async()=>{
  const result=await build({entryPoints:[fileURLToPath(new URL('../src/LogViews.jsx',import.meta.url))],bundle:true,platform:'node',format:'esm',write:false,loader:{'.css':'empty'},define:{'process.env.NODE_ENV':'"production"'}});
  const {ProgressView,LifecycleView}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].contents).toString('base64'));
  const base={source_domain:'engines',component:'WhisperEngine',ts:1,message:'actual record'};
  const html=renderToStaticMarkup(React.createElement(ProgressView,{connection:'live',rows:[{...base,key:'wait',waiting:true},{...base,key:'percent',frac:.42},{...base,key:'spin',frac:null},{...base,key:'complete',done:true}]}));
  for(const label of ['等待资源','42%','处理中','已完成','engines / WhisperEngine'])assert.ok(html.includes(label),label);
  assert.ok(html.includes('aria-valuenow="42"'));
  const phases=renderToStaticMarkup(React.createElement(LifecycleView,{rows:[{...base,phase:'environment:build',message:'环境安装输出'},{...base,phase:'infer:start:abc'},{...base,phase:'infer:finish:abc',ts:2}],onSelect:()=>{},date:String}));
  assert.ok(phases.includes('开始'));assert.ok(phases.includes('已完成'));assert.ok(!phases.includes('层级'));
  assert.ok(!phases.includes('environment:build'));assert.ok(!phases.includes('环境安装输出'));
});
