import test from 'node:test';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createRequire} from 'node:module';
import {build} from 'esbuild';

test('full subtitles show a single complete track and mark the current half-open cue',async()=>{
  const bundle=await build({entryPoints:[fileURLToPath(new URL('../src/composites/SubtitleTimeline.jsx',import.meta.url))],bundle:true,platform:'node',format:'cjs',write:false,external:['react'],loader:{'.css':'empty'}});
  const module={exports:{}};new Function('require','module','exports',bundle.outputFiles[0].text)(createRequire(import.meta.url),module,module.exports);
  const tracks=[{src:'/zh.vtt',label:'译文',loaded:true,cues:[{start:0,end:2,text:'第一句'},{start:2,end:4,text:'第二句'},{start:4,end:6,text:'第三句'}]},{src:'/en.vtt',label:'原文',loaded:true,cues:[{start:0,end:6,text:'Do not render both tracks'}]}];
  const html=renderToStaticMarkup(React.createElement(module.exports.SubtitleTimeline,{track:tracks[0],time:2,onSeek:()=>{}}));
  for(const text of ['第一句','第二句','第三句','定位字幕 0:02–0:04 第二句'])assert.ok(html.includes(text),text);
  assert.equal((html.match(/aria-current="true"/g)||[]).length,1);
  assert.match(html,/<li aria-current="true">.*第二句<\/span>/);
  assert.ok(!html.includes('Do not render both tracks'));
});
