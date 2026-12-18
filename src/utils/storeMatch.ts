import type { StoreEntry } from '../types/mcu';

export function normalizeStoreKey(name: string): string {
  return String(name || '')
    .toUpperCase()
    .replace(/\(.*?\)/g, ' ')
    .replace(/\b(STORE|OUTLET|CABANG|CAB|TOKO)\b/g, ' ')
    .replace(/[^A-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function scoreStoreNameMatch(
  queryName: string,
  candidateName: string
): number {
  const qClean = normalizeStoreKey(queryName);
  const cClean = normalizeStoreKey(candidateName);
  if (!qClean || !cClean) return 0;

  const qCompact = qClean.replace(/\s+/g, '');
  const cCompact = cClean.replace(/\s+/g, '');

  if (qCompact === cCompact) return 1000;

  const qWords = qClean.split(' ');
  const cWords = cClean.split(' ');
  let shared = 0;
  for (const w of qWords) {
    if (cWords.indexOf(w) > -1) shared++;
  }

  if (shared === 0) return 0;

  const unionCount = new Set([...qWords, ...cWords]).size;
  const jaccard = shared / unionCount;

  if (jaccard < 0.6) return 0;
  return Math.round(jaccard * 500);
}

export function findBestOpponentStore(
  rawTargetName: string,
  stores: StoreEntry[],
  excludeSsId?: string
): StoreEntry | null {
  if (!rawTargetName || !Array.isArray(stores)) return null;

  let bestStore: StoreEntry | null = null;
  let bestScore = 0;

  for (const s of stores) {
    if (excludeSsId && s.id === excludeSsId) continue;
    const score = scoreStoreNameMatch(rawTargetName, s.name);
    if (score > bestScore) {
      bestScore = score;
      bestStore = s;
    }
  }

  return bestStore;
}

export function isMatchingCurrentStore(
  rowStoreName: string,
  currentStoreName: string,
  stores: StoreEntry[],
  currentSsId: string
): boolean {
  const rClean = normalizeStoreKey(rowStoreName);
  if (!rClean) return true;

  const curScore = scoreStoreNameMatch(rowStoreName, currentStoreName);
  if (curScore === 1000) return true;

  const otherBest = findBestOpponentStore(rowStoreName, stores, currentSsId);
  if (otherBest) {
    const otherScore = scoreStoreNameMatch(rowStoreName, otherBest.name);
    if (otherScore > curScore) return false;
  }

  return curScore > 0;
}
