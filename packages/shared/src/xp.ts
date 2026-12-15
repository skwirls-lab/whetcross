import { XP } from './config';

/** XP a group earns for one day, from how many of its members were active. Normalized by group size. */
export function dayXp(activeMembers: number, memberCount: number): number {
  if (memberCount < XP.minMembers || activeMembers <= 0) return 0;
  const ratio = Math.min(1, activeMembers / memberCount);
  return Math.round(XP.dayBase * ratio) + (ratio === 1 ? XP.fullHouseBonus : 0);
}

/** Weekly bonus from how many members were active on at least `weekSteadyDays` days. */
export function weekXp(steadyMembers: number, memberCount: number): number {
  if (memberCount < XP.minMembers || steadyMembers <= 0) return 0;
  return Math.round((XP.weekBase * Math.min(steadyMembers, memberCount)) / memberCount);
}

/** XP needed to go from `level` to `level + 1`. */
export function xpForNextLevel(level: number): number {
  return XP.levelBase + XP.levelStep * (level - 1);
}

/** Total XP at which `level` is reached. Level 1 starts at 0. */
export function xpAtLevel(level: number): number {
  const n = level - 1;
  return XP.levelBase * n + (XP.levelStep * n * (n - 1)) / 2;
}

export interface LevelInfo {
  level: number;
  /** XP earned inside the current level. */
  into: number;
  /** XP the current level needs in total. */
  needed: number;
}

export function levelForXp(xp: number): LevelInfo {
  let level = 1;
  let left = Math.max(0, Math.floor(xp));
  while (left >= xpForNextLevel(level)) {
    left -= xpForNextLevel(level);
    level++;
  }
  return { level, into: left, needed: xpForNextLevel(level) };
}
