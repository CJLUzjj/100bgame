import test from 'node:test';
import assert from 'node:assert/strict';
import { calcRatingDelta, cardCost, simulateBattle } from '../shared/rules/battle.ts';
import {
  BASE_CD,
  BASE_GIFT,
  BASE_GIFT_N,
  BASE_START,
  freshSave,
  goldNeed,
  MARKET_FREE,
  parseSaveData,
  SHELF_INTERVAL,
} from '../src/core/save.ts';
import { pityWeights, urPityWeights } from '../shared/rules/index.ts';
import {
  BASE_CD as SERVER_BASE_CD,
  BASE_GIFT as SERVER_BASE_GIFT,
  BASE_GIFT_N as SERVER_BASE_GIFT_N,
  BASE_START as SERVER_BASE_START,
  claimMarketOnServer,
  computeCardCost,
  createFreshServerSave,
  MARKET_FREE as SERVER_MARKET_FREE,
  openChestsOnServer,
  openPackOnServer,
  preparePackOnServer,
  restockMarketOnServer,
  SHELF_INTERVAL as SERVER_SHELF_INTERVAL,
} from '../server/game/authority.ts';
import { personKey, snapshot, identityOf } from '../shared/gen/generator.js';
import { LEVEL_REFERENCE } from '../shared/gen/packs.js';

test('前后端常量与初始存档结构对齐', () => {
  assert.equal(BASE_START, SERVER_BASE_START);
  assert.equal(BASE_GIFT, SERVER_BASE_GIFT);
  assert.equal(BASE_GIFT_N, SERVER_BASE_GIFT_N);
  assert.equal(BASE_CD, SERVER_BASE_CD);
  assert.equal(MARKET_FREE, SERVER_MARKET_FREE);
  assert.equal(SHELF_INTERVAL, SERVER_SHELF_INTERVAL);

  const cFresh = freshSave();
  const sFresh = createFreshServerSave();
  assert.deepEqual(sFresh.packs, cFresh.packs);
  assert.equal(sFresh.currentPack, cFresh.currentPack);
  assert.deepEqual(sFresh.level, cFresh.level);
  assert.deepEqual(sFresh.pity, cFresh.pity);
  assert.deepEqual(sFresh.pitySR, cFresh.pitySR);
  assert.equal(sFresh.urPity, cFresh.urPity);
});

test('前后端卡牌 Cost 计算一致', () => {
  const sampleIds = [101, 500_000, 12_345_678, 88_888_888_888];
  for (const id of sampleIds) {
    const ident = identityOf(id);
    const p = snapshot(ident, Math.min(280, ident.maxAge));
    const key = personKey(p);
    assert.equal(computeCardCost(key), cardCost(p), `cost mismatch for ${key}`);
  }
});

test('shared pityWeights / urPityWeights 与保底边界行为稳定', () => {
  const pw = pityWeights({ off: false, boost: 0.4 }, { off: false, boost: 0.1 }, [70, 20, 7, 2.5, 0.5]);
  assert.equal(pw.reduce((a, b) => a + b, 0), 100);
  assert.ok(pw[0]! < 70);
  assert.ok(pw[1]! > 20);
  assert.ok(pw[2]! > 7);

  const uw = urPityWeights(250, [70, 20, 7, 2.5, 0.5], LEVEL_REFERENCE);
  assert.ok(Math.abs(uw.reduce((a, b) => a + b, 0) - 100) < 1e-9);
  assert.ok(uw[4]! > 0.5);
});

test('客户端 goldNeed 与 parseSaveData 边界处理', () => {
  assert.equal(goldNeed({ slot: '', offers: [], claimed: [], goldClaimLevel: 0, baseAt: 0 }), 10);
  assert.equal(goldNeed({ slot: '', offers: [], claimed: [], goldClaimLevel: 10, baseAt: 0 }), 20);
  assert.equal(goldNeed({ slot: '', offers: [], claimed: [], goldClaimLevel: 100, baseAt: 0 }), 130);

  const parsed = parseSaveData({ draws: 12, unknownField: 'ignored' });
  assert.equal(parsed.draws, 12);
  assert.equal(parsed.currentPack, 'base:1');
});

test('服务端权威 preparePack / openPack / market / chest 状态流转一致', () => {
  const save = createFreshServerSave();
  const prep = preparePackOnServer(save, 'base:1');
  assert.equal(prep.ok, true);
  if (!prep.ok) return;
  assert.equal(prep.pending.cards.length, 1);

  const openRes = openPackOnServer(save, 'base:1', 1);
  assert.equal(openRes.ok, true);
  if (!openRes.ok) return;
  assert.equal(openRes.openedCards.length, 1);
  assert.equal(openRes.draws, 1);
  assert.equal(openRes.remainingPackCount, BASE_START - 1);

  const market = restockMarketOnServer(save, 1_700_000_000_000);
  assert.equal(market.offers.length, 6);

  const baseClaim = claimMarketOnServer(save, 'base', undefined, 1_700_000_000_000);
  assert.equal(baseClaim.ok, true);

  save.chests = 2;
  const chestRes = openChestsOnServer(save, 2);
  assert.equal(chestRes.ok, true);
  if (!chestRes.ok) return;
  assert.equal(chestRes.chests, 0);
  assert.equal(chestRes.openedPacks.length, 2);
});

test('PvP simulateBattle 服务端/客户端同种子重放完全确定性', () => {
  const k1 = personKey(snapshot(identityOf(101), 240));
  const k2 = personKey(snapshot(identityOf(500_000), 260));
  const k3 = personKey(snapshot(identityOf(12_345_678), 280));
  const k4 = personKey(snapshot(identityOf(88_888_888_888), 300));
  const lineupA = [{ key: k1, slot: 0 }, { key: k2, slot: 2 }];
  const lineupB = [{ key: k3, slot: 0 }, { key: k4, slot: 2 }];
  const r1 = simulateBattle(lineupA, lineupB, 998877);
  const r2 = simulateBattle(lineupA, lineupB, 998877);
  assert.equal(r1.winner, r2.winner);
  assert.equal(r1.rounds, r2.rounds);
  assert.equal(r1.events.length, r2.events.length);
  const delta = calcRatingDelta(1000, 1000, r1.winner === 'A' ? 'win' : r1.winner === 'B' ? 'loss' : 'draw');
  assert.ok(Number.isInteger(delta));
});
