import test from 'node:test';
import assert from 'node:assert/strict';
import { identityOf, loadPerson, personKey, snapshot } from '../shared/gen/generator.js';
import { giftSeal } from '../shared/gen/giftSeal.js';
import { packCards, packKind, validKey } from '../shared/gen/packs.js';
import { randomFor, TOTAL } from '../shared/gen/rng.js';

test('randomFor 与 identityOf 在相同 ID 下完全确定性', () => {
  const rngA = randomFor(123456789, 'test');
  const rngB = randomFor(123456789, 'test');
  assert.deepEqual(
    [rngA(), rngA(), rngA()],
    [rngB(), rngB(), rngB()],
  );

  const id = 42_000_123_456;
  assert.ok(id > 0 && id <= TOTAL);
  const a = identityOf(id);
  const b = identityOf(id);
  assert.deepEqual(a, b);
});

test('snapshot -> personKey -> loadPerson 往返一致', () => {
  const id = 9_876_543_210;
  const identity = identityOf(id);
  const age = Math.min(240, identity.maxAge);
  const p1 = snapshot(identity, age);
  const key = personKey(p1);
  assert.ok(validKey(key), `invalid key: ${key}`);

  const p2 = loadPerson(key);
  assert.equal(p2.id, p1.id);
  assert.equal(p2.age, p1.age);
  assert.equal(p2.tier, p1.tier);
  assert.equal(p2.score, p1.score);
  assert.equal(p2.name, p1.name);
});

test('giftSeal 加密与解密往返校验', () => {
  const id = 1_234_567_890;
  const ident = identityOf(id);
  const p = snapshot(ident, Math.min(300, ident.maxAge));
  const wishId = p.wishId ?? 0;
  const code = giftSeal.encode(p.id, p.age, wishId);
  assert.equal(code.replaceAll('-', '').length, 25);

  const bits = giftSeal.bits(code);
  assert.equal(bits.length, 125);

  const opened = giftSeal.decode(code);
  assert.ok(opened !== null);
  assert.equal(opened.id, p.id);
  assert.equal(opened.age, p.age);
  assert.equal(opened.wish, wishId);

  // 篡改最后一位应触发 MAC 校验失败
  const badChar = code.endsWith('A') ? 'B' : 'A';
  const tampered = code.slice(0, -1) + badChar;
  assert.equal(giftSeal.decode(tampered), null);
});

test('packKind 与 packCards 解析正常', () => {
  assert.equal(packKind('base:1').name, '基础包');
  assert.equal(packCards('base:1'), 1);
  assert.equal(packCards('mega:10'), 10);
  assert.equal(packCards('normal:5'), 5);
});
