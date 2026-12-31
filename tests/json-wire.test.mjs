import test from 'node:test';
import assert from 'node:assert/strict';
import {wireJson} from '../json-wire.mjs';
test('native uint64 values remain exact JSON numeric tokens for HTTP and SSE',()=>{
 assert.equal(wireJson({id:18446744073709551615n,ordinary:7,other:9007199254740993n}),'{"id":18446744073709551615,"ordinary":7,"other":9007199254740993}');
});
