import { parseClientMsg, parseHostMsg } from '../src/index';

test('accepts pair', () => expect(parseClientMsg('{"t":"pair","pin":"012345","name":"Nikola"}')).toEqual({ t: 'pair', pin: '012345', name: 'Nikola' }));
test.each([
  'nope',
  '{"t":"pair","pin":"12a456","name":"x"}',
  '{"t":"pair","pin":"123456","name":""}',
  '{"t":"pair","pin":"123456","name":"' + 'n'.repeat(33) + '"}',
  '{"t":"pair","pin":"123456","name":"a\u0000b"}',
  '{"t":"exec","cmd":"x"}',
  '{"t":"answer","sdp":5}',
  '{"t":"auth","deviceId":"' + 'd'.repeat(65) + '","token":"x"}',
  '{"t":"ice","candidate":{"candidate":5}}',
  '[]',
  'null',
])('rejects %s', (raw) => expect(parseClientMsg(raw)).toBeNull());
test('rejects oversize', () => expect(parseClientMsg('{"t":"answer","sdp":"' + 'a'.repeat(40000) + '"}')).toBeNull());
test('strips unknown fields', () => expect(parseClientMsg('{"t":"leave","evil":1}')).toEqual({ t: 'leave' }));
test('accepts ice with nulls', () =>
  expect(parseClientMsg('{"t":"ice","candidate":{"candidate":"candidate:1 1 udp 1 10.0.0.2 5000 typ host","sdpMid":null,"sdpMLineIndex":0}}')).toEqual({
    t: 'ice',
    candidate: { candidate: 'candidate:1 1 udp 1 10.0.0.2 5000 typ host', sdpMid: null, sdpMLineIndex: 0 },
  }));
test('host: authed slot, denied reason, kicked', () => {
  expect(parseHostMsg('{"t":"authed","slot":2}')).toEqual({ t: 'authed', slot: 2 });
  expect(parseHostMsg('{"t":"denied","reason":"full"}')).toEqual({ t: 'denied', reason: 'full' });
  expect(parseHostMsg('{"t":"denied","reason":"whatever"}')).toBeNull();
  expect(parseHostMsg('{"t":"authed","slot":9}')).toBeNull();
  expect(parseHostMsg('{"t":"kicked"}')).toEqual({ t: 'kicked' });
});

test('host: slots', () => {
  expect(parseHostMsg('{"t":"slots","slots":[1,3]}')).toEqual({ t: 'slots', slots: [1, 3] });
  expect(parseHostMsg('{"t":"slots","slots":[1,0]}')).toEqual({ t: 'slots', slots: [1, 0] });
  expect(parseHostMsg('{"t":"slots","slots":[]}')).toBeNull();
  expect(parseHostMsg('{"t":"slots","slots":[1,2,3,4,1]}')).toBeNull();
  expect(parseHostMsg('{"t":"slots","slots":[5]}')).toBeNull();
  expect(parseHostMsg('{"t":"slots","slots":"1"}')).toBeNull();
});

import { parseClientMsg as pc2, parseHostMsg as ph2 } from '../src/index';
test('view messages round-trip and reject unknown modes', () => {
  expect(pc2(JSON.stringify({ t: 'view', mode: 'bottom' }))).toEqual({ t: 'view', mode: 'bottom' });
  expect(ph2(JSON.stringify({ t: 'view', mode: 'full' }))).toEqual({ t: 'view', mode: 'full' });
  expect(pc2(JSON.stringify({ t: 'view', mode: 'middle' }))).toBeNull();
});
