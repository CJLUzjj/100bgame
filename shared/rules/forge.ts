import { freshForgeState } from '../model/fresh.js';
import type { ForgeItemId, ForgeSaveState, PersonSnapshot, SaveData } from '../types.js';

export const FORGE_POOL_TOTAL = 1000;
export const FORGE_FRENZY_TARGET = 10;
export const FORGE_FRENZY_CHARGES = 5;
export const FORGE_SPARK_AMOUNT = 4;
export const FORGE_ATTR_BONUS_PER_LEVEL = 0.02;
/** 单次 forge.convert 请求服务端最多处理的卡片数 */
export const MAX_FORGE_CONVERT_COUNT = 500;
/** 前端批量转化时单批发送的卡片数（控制单次 RPC 耗时，避免超时） */
export const FORGE_CONVERT_BATCH_SIZE = 200;

/** 卡片分解为「淬火石」的稀有度产出表（N/R/SR/SSR/UR -> tier 0..4） */
export const FORGE_CONVERT_YIELD: readonly number[] = [10, 30, 100, 350, 1200];

export interface ForgeItemDef {
  id: ForgeItemId;
  name: string;
  enName: string;
  cost: number;
  desc: string;
  strikeToggle: boolean;
}

export const FORGE_ITEM_DEFS: readonly ForgeItemDef[] = [
  {
    id: 'lucky',
    name: '改签符',
    enName: 'Lucky Ticket',
    cost: 30,
    desc: '本次强化签池中，将 80 张崩解/磨损签临时替换为 60 张精进(+1) + 20 张大成(+2)',
    strikeToggle: true,
  },
  {
    id: 'steady',
    name: '稳固钉',
    enName: 'Steady Pin',
    cost: 25,
    desc: '本次强化若抽中磨损(-1)，免除掉级（视同守恒 +0，照常涨狂热进度）',
    strikeToggle: true,
  },
  {
    id: 'protect',
    name: '防碎符',
    enName: 'Protect Charm',
    cost: 50,
    desc: '本次强化若抽中崩解(Break)，完全免疫惩罚（等级不变，仅消耗本次材料与防碎符）',
    strikeToggle: true,
  },
  {
    id: 'spark',
    name: '狂热火种',
    enName: 'Frenzy Spark',
    cost: 100,
    desc: '立即为当前选中卡片注入 +4 格狂热进度（满 10 格即进免碎狂热窗口）',
    strikeToggle: false,
  },
  {
    id: 'inherit',
    name: '传承铭石',
    enName: 'Inherit Stone',
    cost: 180,
    desc: '指定两张背包卡，将源卡的强化等级无损转移给目标新卡（源卡重置为 +0，两张卡本体均保留）',
    strikeToggle: false,
  },
];

export const FORGE_ITEM_BY_ID: Record<ForgeItemId, ForgeItemDef> = Object.fromEntries(
  FORGE_ITEM_DEFS.map((d) => [d.id, d]),
) as Record<ForgeItemId, ForgeItemDef>;

export type ForgeOutcome = 'great' | 'success' | 'hold' | 'damage' | 'break';

export interface ForgeTicketPool {
  great: number;
  success: number;
  hold: number;
  damage: number;
  break: number;
}

export function ensureForgeState(save: SaveData): ForgeSaveState {
  if (!save.forge || typeof save.forge !== 'object') {
    save.forge = freshForgeState();
  }
  return save.forge;
}

export function getForgeLevel(save: SaveData, cardKey: string): number {
  const lv = save.forge?.levels?.[cardKey];
  return typeof lv === 'number' && lv > 0 ? lv : 0;
}

/** 按强化等级实时计算六维属性增幅（不写入存档，仅派生显示）：属性 = 基础属性 * (1 + 2% * 等级) */
export function applyForgeBonus(person: PersonSnapshot, forgeLevel: number): PersonSnapshot {
  if (!forgeLevel || forgeLevel <= 0) return person;
  const mul = 1 + FORGE_ATTR_BONUS_PER_LEVEL * forgeLevel;
  const attributes = person.attributes.map((attr) => ({
    ...attr,
    score: Math.round(attr.score * mul),
  })) as PersonSnapshot['attributes'];
  return { ...person, attributes };
}

export function forgeStrikeCost(level: number): number {
  const safeLv = Math.max(0, Math.floor(level));
  return 5 + safeLv * 4 + Math.floor(safeLv * safeLv * 0.6);
}

export function forgeCumulativeRefund(level: number): number {
  const safeLv = Math.max(0, Math.floor(level));
  let total = 0;
  for (let i = 0; i < safeLv; i++) {
    total += forgeStrikeCost(i);
  }
  return Math.floor(total * 0.5);
}

export function forgeBasePool(level: number): ForgeTicketPool {
  if (level <= 3) return { great: 100, success: 750, hold: 150, damage: 0, break: 0 };
  if (level <= 7) return { great: 90, success: 600, hold: 160, damage: 100, break: 50 };
  if (level <= 11) return { great: 80, success: 460, hold: 160, damage: 160, break: 140 };
  if (level <= 15) return { great: 70, success: 340, hold: 150, damage: 190, break: 250 };
  if (level <= 19) return { great: 60, success: 250, hold: 140, damage: 200, break: 350 };
  return { great: 50, success: 180, hold: 120, damage: 200, break: 450 };
}

export function forgeEffectivePool(
  level: number,
  opts: { frenzy?: boolean; lucky?: boolean } = {},
): ForgeTicketPool {
  const pool = forgeBasePool(level);

  if (opts.lucky) {
    const badTotal = pool.break + pool.damage;
    const take = Math.min(80, badTotal);
    if (take > 0) {
      const takeBreak = Math.min(pool.break, take);
      const takeDamage = take - takeBreak;
      pool.break -= takeBreak;
      pool.damage -= takeDamage;
      const addGreat = Math.round(take * 0.25);
      const addSuccess = take - addGreat;
      pool.great += addGreat;
      pool.success += addSuccess;
    }
  }

  if (opts.frenzy) {
    const badTotal = pool.break + pool.damage;
    if (badTotal > 0) {
      pool.break = 0;
      pool.damage = 0;
      const addGreat = Math.round(badTotal * 0.25);
      const addSuccess = badTotal - addGreat;
      pool.great += addGreat;
      pool.success += addSuccess;
    }
  }

  return pool;
}

export function rollForgeOutcome(pool: ForgeTicketPool, roll01: number): ForgeOutcome {
  const ticket = Math.min(FORGE_POOL_TOTAL - 1, Math.max(0, Math.floor(roll01 * FORGE_POOL_TOTAL)));
  let cursor = pool.great;
  if (ticket < cursor) return 'great';
  cursor += pool.success;
  if (ticket < cursor) return 'success';
  cursor += pool.hold;
  if (ticket < cursor) return 'hold';
  cursor += pool.damage;
  if (ticket < cursor) return 'damage';
  return 'break';
}

export type CardLockReason = 'favorite' | 'pvp' | 'tower';

export function getCardLockReason(save: SaveData, cardKey: string): CardLockReason | null {
  if (Array.isArray(save.favorites) && save.favorites.includes(cardKey)) {
    return 'favorite';
  }
  if (
    save.pvp?.attackLineup?.some((s) => s.key === cardKey) ||
    save.pvp?.defenseLineup?.some((s) => s.key === cardKey)
  ) {
    return 'pvp';
  }
  if (save.tower?.activeRun?.roster?.some((u) => !u.isTemp && u.card.key === cardKey)) {
    return 'tower';
  }
  return null;
}

export function buildCardLockMap(save: SaveData): Map<string, CardLockReason> {
  const map = new Map<string, CardLockReason>();
  const roster = save.tower?.activeRun?.roster;
  if (Array.isArray(roster)) {
    for (const u of roster) {
      if (!u.isTemp && u.card?.key) map.set(u.card.key, 'tower');
    }
  }
  if (Array.isArray(save.pvp?.attackLineup)) {
    for (const s of save.pvp.attackLineup) {
      if (s?.key) map.set(s.key, 'pvp');
    }
  }
  if (Array.isArray(save.pvp?.defenseLineup)) {
    for (const s of save.pvp.defenseLineup) {
      if (s?.key) map.set(s.key, 'pvp');
    }
  }
  if (Array.isArray(save.favorites)) {
    for (const k of save.favorites) {
      map.set(k, 'favorite');
    }
  }
  return map;
}

export type ForgeActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: 'NOT_FOUND' | 'INVALID_INPUT' | 'INSUFFICIENT_FUNDS' | 'CARD_LOCKED'; message: string };

export interface ForgeConvertResult {
  removedKeys: string[];
  gainedMaterials: number;
  refundMaterials: number;
  forge: ForgeSaveState;
}

export function applyForgeConvert(
  save: SaveData,
  cardKeys: string[],
  getTier: (key: string) => number,
  opts: { allowForged?: boolean } = {},
): ForgeActionResult<ForgeConvertResult> {
  const uniqueKeys = [...new Set(cardKeys)];
  if (uniqueKeys.length === 0) {
    return { ok: false, code: 'INVALID_INPUT', message: 'no cards selected' };
  }
  const owned = new Set(save.keys);
  const lockMap = buildCardLockMap(save);
  const forge = ensureForgeState(save);
  let gainedMaterials = 0;
  let refundMaterials = 0;

  for (const key of uniqueKeys) {
    if (!owned.has(key)) {
      return { ok: false, code: 'NOT_FOUND', message: `card not owned: ${key}` };
    }
    const lock = lockMap.get(key) ?? null;
    if (lock) {
      return { ok: false, code: 'CARD_LOCKED', message: `card is locked (${lock}): ${key}` };
    }
    const lv = getForgeLevel(save, key);
    if (lv > 0) {
      if (!opts.allowForged) {
        return { ok: false, code: 'CARD_LOCKED', message: `forged card requires confirmation: ${key}` };
      }
      refundMaterials += forgeCumulativeRefund(lv);
    }
    const tier = Math.max(0, Math.min(FORGE_CONVERT_YIELD.length - 1, getTier(key)));
    gainedMaterials += FORGE_CONVERT_YIELD[tier]!;
  }

  const removeSet = new Set(uniqueKeys);
  save.keys = save.keys.filter((k) => !removeSet.has(k));
  for (const key of uniqueKeys) {
    delete forge.levels[key];
    delete forge.streaks[key];
    delete forge.frenzyLeft[key];
  }
  forge.materials += gainedMaterials + refundMaterials;

  return {
    ok: true,
    data: {
      removedKeys: uniqueKeys,
      gainedMaterials,
      refundMaterials,
      forge,
    },
  };
}

export interface ForgeCraftResult {
  itemId: ForgeItemId;
  count: number;
  spentMaterials: number;
  forge: ForgeSaveState;
}

export function applyForgeCraft(
  save: SaveData,
  itemId: ForgeItemId,
  count = 1,
): ForgeActionResult<ForgeCraftResult> {
  const def = FORGE_ITEM_BY_ID[itemId];
  if (!def || !Number.isInteger(count) || count <= 0 || count > 999) {
    return { ok: false, code: 'INVALID_INPUT', message: 'invalid craft request' };
  }
  const forge = ensureForgeState(save);
  const totalCost = def.cost * count;
  if (forge.materials < totalCost) {
    return { ok: false, code: 'INSUFFICIENT_FUNDS', message: 'insufficient quenching stones' };
  }
  forge.materials -= totalCost;
  forge.items[itemId] = (forge.items[itemId] ?? 0) + count;
  return {
    ok: true,
    data: {
      itemId,
      count,
      spentMaterials: totalCost,
      forge,
    },
  };
}

export interface ForgeStrikeOptions {
  lucky?: boolean;
  steady?: boolean;
  protect?: boolean;
}

export interface ForgeStrikeResult {
  cardKey: string;
  outcome: ForgeOutcome;
  prevLevel: number;
  newLevel: number;
  spentMaterials: number;
  wasFrenzy: boolean;
  triggeredFrenzy: boolean;
  protectedBreak: boolean;
  steadiedDamage: boolean;
  forge: ForgeSaveState;
}

export function applyForgeStrike(
  save: SaveData,
  cardKey: string,
  opts: ForgeStrikeOptions = {},
  rollFn: () => number = Math.random,
): ForgeActionResult<ForgeStrikeResult> {
  if (!save.keys.includes(cardKey)) {
    return { ok: false, code: 'NOT_FOUND', message: 'card not owned' };
  }
  const forge = ensureForgeState(save);
  const prevLevel = getForgeLevel(save, cardKey);
  const cost = forgeStrikeCost(prevLevel);
  if (forge.materials < cost) {
    return { ok: false, code: 'INSUFFICIENT_FUNDS', message: 'insufficient quenching stones' };
  }

  const frenzyLeftBefore = forge.frenzyLeft[cardKey] ?? 0;
  const wasFrenzy = frenzyLeftBefore > 0;

  const useLucky = Boolean(opts.lucky);
  const useSteady = Boolean(opts.steady);
  const useProtect = Boolean(opts.protect);

  if (useLucky && (forge.items.lucky ?? 0) < 1) {
    return { ok: false, code: 'INSUFFICIENT_FUNDS', message: 'insufficient lucky tickets' };
  }
  if (useSteady && (forge.items.steady ?? 0) < 1) {
    return { ok: false, code: 'INSUFFICIENT_FUNDS', message: 'insufficient steady pins' };
  }
  if (useProtect && (forge.items.protect ?? 0) < 1) {
    return { ok: false, code: 'INSUFFICIENT_FUNDS', message: 'insufficient protect charms' };
  }

  forge.materials -= cost;
  if (useLucky) forge.items.lucky -= 1;
  if (useSteady) forge.items.steady -= 1;
  if (useProtect) forge.items.protect -= 1;

  const pool = forgeEffectivePool(prevLevel, { frenzy: wasFrenzy, lucky: useLucky });
  const outcome = rollForgeOutcome(pool, rollFn());

  let newLevel = prevLevel;
  let protectedBreak = false;
  let steadiedDamage = false;

  if (outcome === 'great') {
    newLevel = prevLevel + 2;
  } else if (outcome === 'success') {
    newLevel = prevLevel + 1;
  } else if (outcome === 'hold') {
    newLevel = prevLevel;
  } else if (outcome === 'damage') {
    if (useSteady) {
      steadiedDamage = true;
      newLevel = prevLevel;
    } else {
      newLevel = Math.max(0, prevLevel - 1);
    }
  } else if (outcome === 'break') {
    if (useProtect) {
      protectedBreak = true;
      newLevel = prevLevel;
    } else {
      newLevel = 0;
    }
  }

  if (newLevel > 0) {
    forge.levels[cardKey] = newLevel;
  } else {
    delete forge.levels[cardKey];
  }

  let triggeredFrenzy = false;
  if (wasFrenzy) {
    const left = frenzyLeftBefore - 1;
    if (left > 0) {
      forge.frenzyLeft[cardKey] = left;
    } else {
      delete forge.frenzyLeft[cardKey];
    }
  } else if (outcome === 'break' && !protectedBreak) {
    delete forge.streaks[cardKey];
    delete forge.frenzyLeft[cardKey];
  } else {
    const nextStreak = (forge.streaks[cardKey] ?? 0) + 1;
    if (nextStreak >= FORGE_FRENZY_TARGET) {
      delete forge.streaks[cardKey];
      forge.frenzyLeft[cardKey] = FORGE_FRENZY_CHARGES;
      triggeredFrenzy = true;
    } else {
      forge.streaks[cardKey] = nextStreak;
    }
  }

  return {
    ok: true,
    data: {
      cardKey,
      outcome,
      prevLevel,
      newLevel,
      spentMaterials: cost,
      wasFrenzy,
      triggeredFrenzy,
      protectedBreak,
      steadiedDamage,
      forge,
    },
  };
}

export interface ForgeSparkResult {
  cardKey: string;
  streak: number;
  frenzyLeft: number;
  triggeredFrenzy: boolean;
  forge: ForgeSaveState;
}

export function applyForgeSpark(save: SaveData, cardKey: string): ForgeActionResult<ForgeSparkResult> {
  if (!save.keys.includes(cardKey)) {
    return { ok: false, code: 'NOT_FOUND', message: 'card not owned' };
  }
  const forge = ensureForgeState(save);
  if ((forge.items.spark ?? 0) < 1) {
    return { ok: false, code: 'INSUFFICIENT_FUNDS', message: 'insufficient frenzy sparks' };
  }
  if ((forge.frenzyLeft[cardKey] ?? 0) > 0) {
    return { ok: false, code: 'INVALID_INPUT', message: 'card is already in frenzy' };
  }

  forge.items.spark -= 1;
  const nextStreak = (forge.streaks[cardKey] ?? 0) + FORGE_SPARK_AMOUNT;
  let triggeredFrenzy = false;
  if (nextStreak >= FORGE_FRENZY_TARGET) {
    delete forge.streaks[cardKey];
    forge.frenzyLeft[cardKey] = FORGE_FRENZY_CHARGES;
    triggeredFrenzy = true;
  } else {
    forge.streaks[cardKey] = nextStreak;
  }

  return {
    ok: true,
    data: {
      cardKey,
      streak: forge.streaks[cardKey] ?? 0,
      frenzyLeft: forge.frenzyLeft[cardKey] ?? 0,
      triggeredFrenzy,
      forge,
    },
  };
}

export interface ForgeInheritResult {
  sourceKey: string;
  targetKey: string;
  transferredLevel: number;
  forge: ForgeSaveState;
}

export function applyForgeInherit(
  save: SaveData,
  sourceKey: string,
  targetKey: string,
): ForgeActionResult<ForgeInheritResult> {
  if (!sourceKey || !targetKey || sourceKey === targetKey) {
    return { ok: false, code: 'INVALID_INPUT', message: 'invalid source or target card' };
  }
  if (!save.keys.includes(sourceKey) || !save.keys.includes(targetKey)) {
    return { ok: false, code: 'NOT_FOUND', message: 'card not owned' };
  }
  const forge = ensureForgeState(save);
  if ((forge.items.inherit ?? 0) < 1) {
    return { ok: false, code: 'INSUFFICIENT_FUNDS', message: 'insufficient inherit stones' };
  }
  const sourceLv = getForgeLevel(save, sourceKey);
  if (sourceLv <= 0) {
    return { ok: false, code: 'INVALID_INPUT', message: 'source card has no forge level' };
  }

  forge.items.inherit -= 1;
  delete forge.levels[sourceKey];
  forge.levels[targetKey] = sourceLv;

  return {
    ok: true,
    data: {
      sourceKey,
      targetKey,
      transferredLevel: sourceLv,
      forge,
    },
  };
}
