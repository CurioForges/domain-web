import test from 'node:test';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
const result=await build({entryPoints:[fileURLToPath(new URL('../src/composites/VirtualLogList.jsx',import.meta.url))],bundle:true,platform:'node',format:'cjs',write:false,external:['react']});
const module={exports:{}};new Function('require','module','exports',result.outputFiles[0].text)(createRequire(import.meta.url),module,module.exports);
const {virtualRange}=module.exports;
test('2000 retained log cards mount a bounded viewport, including the end of history',()=>{
 const items=Array.from({length:2000},(_,i)=>({key:String(i)})),heights=new Map();
 const top=virtualRange(items,heights,0,600);assert.ok(top.last-top.first<12);assert.equal(top.total,320000);
 const bottom=virtualRange(items,heights,319400,600);assert.equal(bottom.last,2000);assert.ok(bottom.first>1980);
});
test('expanded card measurements update offsets without losing card identity',()=>{
 const items=[{key:'a'},{key:'b'},{key:'c'}],heights=new Map([['a',560],['b',100]]);
 const result=virtualRange(items,heights,560,200);assert.deepEqual(result.offsets,[0,560,660,820]);assert.equal(result.total,820);assert.equal(items[0].key,'a');
 assert.equal(virtualRange([],heights,0,600).total,0);
});
