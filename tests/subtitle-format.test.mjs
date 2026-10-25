import test from 'node:test';
import assert from 'node:assert/strict';
import {subtitleVtt} from '../subtitle-format.mjs';

test('SRT playback conversion preserves spoken text, identifiers and both range ends',()=>{
  const source='\uFEFF1\r\n00:00:01,250 --> 00:00:03,900\r\n台词 12:34:56,789 不应改变\r\n\r\n2\r\n00:01:00,000 --> 00:01:01,010\r\nHello!\r\n';
  assert.equal(subtitleVtt(source),'WEBVTT\n\n1\n00:00:01.250 --> 00:00:03.900\n台词 12:34:56,789 不应改变\n\n2\n00:01:00.000 --> 00:01:01.010\nHello!\n');
  const existing='WEBVTT\n\n00:00.000 --> 00:01.000\nText\n';
  assert.equal(subtitleVtt(existing),existing);
});
