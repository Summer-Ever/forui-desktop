import assert from 'node:assert/strict';
import {Transport} from '../src/transport.js';
const captured = 'AAAAAAA=gAAAAA9ncnBjLXN0YXR1czowDQo=';
const trailer = text => {
  const header = Buffer.alloc(5);
  header[0] = 128;
  header.writeUInt32BE(Buffer.byteLength(text), 1);
  return Buffer.concat([header, Buffer.from(text)]).toString('base64');
};
for (const [text, ok] of [
  [captured, true],
  [Buffer.concat([Buffer.alloc(5), Buffer.from(captured.slice(8), 'base64')]).toString('base64'), true],
  ['AAAAAAA=', false],
  ['AAAAAAA=' + trailer('grpc-status:7\r\n'), false],
  ['AAAAAAA=' + trailer('no-status:0\r\n'), false],
  ['AAAAAAA=' + trailer('grpc-status:0\r\ngrpc-status:13\r\n'), false],
  [captured.slice(0,-4), false],
  ['!'+captured, false],
]) {
  const t = new Transport();
  t.resolvePath = async () => 'test';
  t.post = async () => ({status:200,text});
  const result = await t._sendWithRetry(Buffer.alloc(64), 0);
  assert.equal(result.ok, ok, text);
  assert.equal(t.stats.sent, Number(ok));
}
console.log('8 driver response tests passed');
