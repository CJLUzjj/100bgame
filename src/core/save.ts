import type { IncrementalMutation } from '../../shared/protocol/index.js';
import { loadPerson } from '../../shared/gen/generator.js';
import { BASE_CARD_WEIGHTS, levelWeights } from '../../shared/gen/packs.js';
import { applyForgeBonus, getForgeLevel } from '../../shared/rules/forge.js';
import { applyWish } from '../../shared/gen/wishes.js';
import { freshPvpState, freshSave, normalizeSave, readGoldClaimLevel } from '../../shared/model/index.js';
import {
  BASE_CD,
  BASE_GIFT,
  BASE_GIFT_N,
  BASE_START,
  baseLeft,
  dayKey,
  goldNeed,
  isGoldLocked,
  MARKET_FREE,
  NAME_PACKS,
  namePackKindFor,
  SHELF_INTERVAL,
  SHELF_TIER,
  SHELF_WEIGHTS,
  shelfKinds,
  shelfOf,
  shelfSlot,
  slotKey,
} from '../../shared/rules/index.js';
import type { MarketState, PersonSnapshot, SaveData } from '../types';

export {
  BASE_CD,
  BASE_GIFT,
  BASE_GIFT_N,
  BASE_START,
  baseLeft,
  dayKey,
  freshPvpState,
  freshSave,
  goldNeed,
  MARKET_FREE,
  NAME_PACKS,
  normalizeSave as parseSaveData,
  readGoldClaimLevel,
  SHELF_INTERVAL,
  SHELF_TIER,
  SHELF_WEIGHTS,
  shelfKinds,
  shelfOf,
  shelfSlot,
  slotKey,
};

let onlineSyncHandler: ((snapshot: Record<string, unknown>) => void) | null = null;
let onlineMutationHandler: ((mutation: IncrementalMutation) => void) | null = null;

export function setOnlineSyncHandler(
  handler: ((snapshot: Record<string, unknown>) => void) | null,
): void {
  onlineSyncHandler = handler;
}

export function setOnlineMutationHandler(
  handler: ((mutation: IncrementalMutation) => void) | null,
): void {
  onlineMutationHandler = handler;
}

export const save: SaveData = freshSave();

export function serializeSave(): Record<string, unknown> {
  return JSON.parse(JSON.stringify(save)) as Record<string, unknown>;
}

/** 载入服务端下发的云端存档（为 null 时初始化新存档） */
export function switchToOnlineSave(remoteSave: Record<string, unknown> | null | undefined): boolean {
  const isNew = remoteSave === null || remoteSave === undefined;
  const next = isNew ? freshSave() : normalizeSave(remoteSave);
  Object.assign(save, next);
  applyLevel();
  return isNew;
}

/** 提交单个触发点的存档变更（按对应独立增量 RPC 上报服务端） */
export function commitSave(mutation: IncrementalMutation): void {
  if (onlineMutationHandler) {
    onlineMutationHandler(mutation);
    return;
  }
  onlineSyncHandler?.(serializeSave());
}

export function storeSave(): void {
  onlineSyncHandler?.(serializeSave());
}

export function applyLevel(): void {
  BASE_CARD_WEIGHTS.splice(0, 5, ...levelWeights(save.level.lv));
}
applyLevel();

export const isNamesakeCard = (key: string): boolean => Object.hasOwn(save.nameOverrides, key);

export const loadCollectedPerson = (key: string): PersonSnapshot => {
  const person = applyWish(loadPerson(key), save.cardWishes[key]);
  const named = isNamesakeCard(key) ? { ...person, name: save.nameOverrides[key]! } : person;
  return applyForgeBonus(named, getForgeLevel(save, key));
};

export function isGifted(key: string): boolean {
  return Array.isArray(save.gifted) && save.gifted.includes(key);
}

export const namePackKind = (): 'past' | 'namesake' | null => namePackKindFor(save.currentPack);

export const isPastPack = (): boolean => namePackKind() === 'past';

export function marketState(): MarketState {
  return (save.market ??= { slot: '', offers: [], claimed: [], goldClaimLevel: 0, baseAt: 0 });
}

export const goldTaken = (m: MarketState): boolean => isGoldLocked(save.level.lv, m);
