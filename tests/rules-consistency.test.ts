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
import {
  MAX_CHEST_OPEN_COUNT,
  MAX_FORGE_CONVERT_COUNT,
  MAX_PACK_OPEN_COUNT,
  pityWeights,
  urPityWeights,
} from '../shared/rules/index.ts';
import {
  BASE_CD as SERVER_BASE_CD,
  BASE_GIFT as SERVER_BASE_GIFT,
  BASE_GIFT_N as SERVER_BASE_GIFT_N,
  BASE_START as SERVER_BASE_START,
  claimMarketOnServer,
  computeCardCost,
  createFreshServerSave,
  MARKET_FREE as SERVER_MARKET_FREE,
  MAX_CHEST_OPEN_COUNT as SERVER_MAX_CHEST_OPEN_COUNT,
  MAX_PACK_OPEN_COUNT as SERVER_MAX_PACK_OPEN_COUNT,
  openChestsOnServer,
  openPackOnServer,
  preparePackOnServer,
  restockMarketOnServer,
  SHELF_INTERVAL as SERVER_SHELF_INTERVAL,
} from '../server/game/authority.ts';
import { handleForgeConvert } from '../server/handlers/forge.ts';
import { handleChestOpen, handlePackOpen } from '../server/handlers/pack.ts';
import { HISTORICAL_ROWS } from '../shared/gen/historicalBase.js';
import { identityOf, loadPerson, loadPersonTier, personKey, snapshot } from '../shared/gen/generator.js';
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

test('连开 100+ 基础卡包与 200+ 等级宝箱在服务端按上限安全截断且不报错', () => {
  assert.equal(MAX_PACK_OPEN_COUNT, SERVER_MAX_PACK_OPEN_COUNT);
  assert.equal(MAX_CHEST_OPEN_COUNT, SERVER_MAX_CHEST_OPEN_COUNT);

  const save = createFreshServerSave();
  (save.packs as Record<string, number>)['base:1'] = MAX_PACK_OPEN_COUNT + 45;

  const packRes = openPackOnServer(save, 'base:1', MAX_PACK_OPEN_COUNT + 45);
  assert.equal(packRes.ok, true);
  if (!packRes.ok) return;
  assert.equal(packRes.openedCards.length, MAX_PACK_OPEN_COUNT);
  assert.equal(packRes.remainingPackCount, 45);
  assert.equal((save.packs as Record<string, number>)['base:1'], 45);

  save.chests = MAX_CHEST_OPEN_COUNT + 60;
  const chestRes = openChestsOnServer(save, MAX_CHEST_OPEN_COUNT + 60);
  assert.equal(chestRes.ok, true);
  if (!chestRes.ok) return;
  assert.equal(chestRes.openedPacks.length, MAX_CHEST_OPEN_COUNT);
  assert.equal(chestRes.chests, 60);

  save.chests = MAX_CHEST_OPEN_COUNT + 25;
  const chestDefaultRes = openChestsOnServer(save);
  assert.equal(chestDefaultRes.ok, true);
  if (!chestDefaultRes.ok) return;
  assert.equal(chestDefaultRes.openedPacks.length, MAX_CHEST_OPEN_COUNT);
  assert.equal(chestDefaultRes.chests, 25);
});

test('pack.open / chest.open 处理器接收超过单次上限的数量时自动截断，非法参数仍报错', () => {
  const save = createFreshServerSave();
  (save.packs as Record<string, number>)['base:1'] = MAX_PACK_OPEN_COUNT + 12;

  const sent: Array<{ type: string; payload: Record<string, unknown> }> = [];
  const errors: Array<{ code: string; message: string }> = [];
  const player = {
    uid: 10001,
    name: 'tester',
    rev: 1,
    updatedAt: Date.now(),
    mutateSave(fn: (s: Record<string, unknown>) => void) {
      fn(save);
      this.rev += 1;
      this.updatedAt = Date.now();
    },
  };
  const session = {
    player,
    send(type: string, payload: Record<string, unknown>) {
      sent.push({ type, payload });
    },
    sendError(code: string, message: string) {
      errors.push({ code, message });
    },
  };

  handlePackOpen({} as never, session as never, { packKey: 'base:1', count: MAX_PACK_OPEN_COUNT + 12 }, 'r1');
  assert.equal(errors.length, 0);
  assert.equal(sent.at(-1)?.type, 'pack.open.ok');
  assert.equal((sent.at(-1)?.payload.openedCards as unknown[]).length, MAX_PACK_OPEN_COUNT);
  assert.equal(sent.at(-1)?.payload.remainingPackCount, 12);

  save.chests = MAX_CHEST_OPEN_COUNT + 34;
  handleChestOpen({} as never, session as never, { count: MAX_CHEST_OPEN_COUNT + 34 }, 'r2');
  assert.equal(errors.length, 0);
  assert.equal(sent.at(-1)?.type, 'chest.open.ok');
  assert.equal((sent.at(-1)?.payload.openedPacks as unknown[]).length, MAX_CHEST_OPEN_COUNT);
  assert.equal(sent.at(-1)?.payload.chests, 34);

  handlePackOpen({} as never, session as never, { packKey: 'base:1', count: 0 }, 'r3');
  handleChestOpen({} as never, session as never, { count: -1 }, 'r4');
  assert.equal(errors.length, 2);
  assert.equal(errors[0]?.code, 'INVALID_INPUT');
  assert.equal(errors[1]?.code, 'INVALID_INPUT');
});

test('loadPersonTier 与 loadPerson().tier 在普通卡、历史卡与特殊卡上完全一致', () => {
  const sampleIds = [
    101,
    500_000,
    12_345_678,
    88_888_888_888,
    1635859085,
    4469487301,
    HISTORICAL_ROWS[0]![0],
    HISTORICAL_ROWS[10]![0],
    HISTORICAL_ROWS[50]![0],
  ];
  for (const id of sampleIds) {
    const ident = identityOf(id);
    const key = personKey(snapshot(ident, Math.min(280, ident.maxAge)));
    assert.equal(loadPersonTier(key), loadPerson(key).tier, `tier mismatch for ${key}`);
  }
});

test('forge.convert 超过 500 张时安全截断不报错，且失败时不递增 rev', () => {
  const save = createFreshServerSave();
  const keys: string[] = [];
  for (let i = 1; i <= MAX_FORGE_CONVERT_COUNT + 40; i++) {
    keys.push(personKey(snapshot(identityOf(i * 100_000), 240)));
  }
  save.keys = keys.slice();
  save.favorites = [keys[keys.length - 1]!];

  const sent: Array<{ type: string; payload: Record<string, unknown> }> = [];
  const errors: Array<{ code: string; message: string }> = [];
  const player = {
    uid: 10002,
    name: 'forge-tester',
    rev: 10,
    updatedAt: Date.now(),
    ensureSaveData() {
      return save;
    },
    mutateSave(fn: (s: Record<string, unknown>) => void) {
      fn(save);
      this.rev += 1;
      this.updatedAt = Date.now();
    },
  };
  const session = {
    player,
    send(type: string, payload: Record<string, unknown>) {
      sent.push({ type, payload });
    },
    sendError(code: string, message: string) {
      errors.push({ code, message });
    },
  };

  // 发送 540 张（包含最后一张锁定卡，但截断到前 500 张均未锁定）应成功截断处理 500 张
  handleForgeConvert({} as never, session as never, { keys }, 'f1');
  assert.equal(errors.length, 0);
  assert.equal(sent.at(-1)?.type, 'forge.convert.ok');
  assert.equal((sent.at(-1)?.payload.removedKeys as unknown[]).length, MAX_FORGE_CONVERT_COUNT);
  assert.equal((save.keys as string[]).length, 40);
  assert.equal(player.rev, 11);

  // 尝试分解被收藏锁定的卡片：应返回 CARD_LOCKED 且不递增 player.rev
  handleForgeConvert({} as never, session as never, { keys: [keys[keys.length - 1]!] }, 'f2');
  assert.equal(errors.at(-1)?.code, 'CARD_LOCKED');
  assert.equal(player.rev, 11);
});
