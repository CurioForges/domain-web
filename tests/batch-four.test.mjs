import test from 'node:test';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createRequire} from 'node:module';
import {build} from 'esbuild';

async function loadLibrary(){
  const bundle=await build({entryPoints:[fileURLToPath(new URL('../src/library.js',import.meta.url))],bundle:true,platform:'node',format:'cjs',write:false,external:['react','react-dom'],loader:{'.css':'empty'}});
  const module={exports:{}};new Function('require','module','exports',bundle.outputFiles[0].text)(createRequire(import.meta.url),module,module.exports);return module.exports;
}

test('media asset library renders native dynamic kind, metadata and safe empty states',async()=>{
  const UI=await loadLibrary();
  for(const name of ['MediaAssetLibrary','MediaAssetDetail'])assert.equal(typeof UI[name],'function');
  const kind={kind:'character',label:'角色',fields:{age:{label:'年龄段'},appearance:{label:'外貌'}},file_roles:{front:{label:'正面立绘',media:'image'}},links:{voice:{label:'声线',target:'voiceprint'}}};
  const asset={asset_id:'asset-00000001',kind:'character',name:'真实角色',description:'由 media 域返回',tags:['主角'],age:'青年',appearance:'青灰长衫',status:'active',source:{origin:'job',job_id:'job-12345678'},files:[{role:'front',media:'image',format:'png',size:2048,width:800,height:1200,sha256:'a'.repeat(64),path:'private/path.png'}],links:[{rel:'voice',asset_id:'voice-00000001'}]};
  const html=renderToStaticMarkup(React.createElement(UI.MediaAssetLibrary,{kinds:[kind],assets:[{kind:'character',score:0.7,asset}],onRefresh:()=>{}}));
  for(const text of ['媒体资产库','角色','真实角色','外貌','青灰长衫','正面立绘','800 × 1200','声线','任务提取'])assert.ok(html.includes(text),text);
  assert.ok(!html.includes('private/path.png'));
  assert.ok(!html.includes('<img'));
  assert.match(html,/class="filters media-kind-tabs"/);
  assert.match(html,/aria-pressed="true"/);
  assert.match(html,/class="check"/);
  const empty=renderToStaticMarkup(React.createElement(UI.MediaAssetLibrary,{kinds:[kind],assets:[]}));
  assert.match(empty,/媒体资产库为空/);
  const detail=renderToStaticMarkup(React.createElement(UI.MediaAssetDetail,{asset:{...asset,files:[],links:[]},kind}));
  assert.match(detail,/此资产没有关联文件/);assert.match(detail,/此资产没有关联其他资产/);
});
