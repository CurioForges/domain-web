import test from 'node:test';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createRequire} from 'node:module';
import {build} from 'esbuild';

test('point and range lists share full-row buttons, active intervals and precise labels',async()=>{
  const bundle=await build({entryPoints:[fileURLToPath(new URL('../src/composites/TimedTextList.jsx',import.meta.url))],bundle:true,platform:'node',format:'cjs',write:false,external:['react'],loader:{'.css':'empty'}});
  const module={exports:{}};new Function('require','module','exports',bundle.outputFiles[0].text)(createRequire(import.meta.url),module,module.exports);
  const {TimedTextList,formatTimelineTime}=module.exports;
  const chapters=Array.from({length:10},(_,i)=>({start:i*12,text:`第${i+1}章`}));
  const html=renderToStaticMarkup(React.createElement(TimedTextList,{items:chapters,time:60,endTime:120,onSeek:()=>{}}));
  assert.equal((html.match(/<button /g)||[]).length,10);
  assert.match(html,/<li aria-current="true">.*<span>第6章<\/span>/);
  assert.match(html,/<button[^>]*>.*<time>0:00<\/time><span>第1章<\/span><\/button>/);
  const ranges=renderToStaticMarkup(React.createElement(TimedTextList,{mode:'range',items:[{start:.25,end:1.5,text:'区间字幕'}],time:1.5,onSeek:()=>{}}));
  assert.ok(ranges.includes('0:00.250–0:01.500'));
  assert.ok(!ranges.includes('aria-current="true"'));
  assert.equal(formatTimelineTime(60.999),'1:00.999');
});
