import test from 'node:test';
import assert from 'node:assert/strict';
import {loadGlossaryTerms} from '../term-store.mjs';

const rows=(prefix,count)=>Array.from({length:count},(_,i)=>({record_id:`${prefix}${i}`,data:{term:`${prefix}${i}`}}));

test('glossary query walks cursor pages past the legacy 2000-row cap',async()=>{
  const pages=[
    {items:rows('a',2000),has_more:true,next_cursor:'cursor-2'},
    {items:rows('b',459),has_more:false,next_cursor:null},
  ];
  const calls=[];
  const terms=await loadGlossaryTerms(async options=>{
    calls.push(options);
    return pages[calls.length-1];
  });
  assert.equal(terms.length,2459);
  assert.equal(terms[1999].record_id,'a1999');
  assert.equal(terms[2000].record_id,'b0');
  assert.equal(calls.length,2);
  assert.deepEqual(calls[0],{
    domain:'pipelines',
    category:'pipelines_glossary_terms',
    limit:2000,
    page:true,
    order_by:{column:'created_at',direction:'desc'},
  });
  assert.deepEqual(calls[1].order_by,calls[0].order_by);
  assert.equal(calls[1].cursor,'cursor-2');
  assert.equal(calls[1].page,true);
});

test('glossary query rejects an incomplete pagination contract',async()=>{
  await assert.rejects(()=>loadGlossaryTerms(async()=>({items:[],has_more:true,next_cursor:null})),/next_cursor/);
  await assert.rejects(()=>loadGlossaryTerms(async()=>({items:[],has_more:true,next_cursor:'same-cursor'})),/没有前进/);
  await assert.rejects(()=>loadGlossaryTerms(async()=>({items:[]})),/items\/has_more/);
});
