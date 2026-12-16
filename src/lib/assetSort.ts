import { textValue } from './textValue';

export type AssetSortOrder = 'ASSET_ID' | 'SERIAL_NO';

const NATURAL_COLLATOR = new Intl.Collator('en', {
  numeric: true,
  sensitivity: 'base',
});

function normalizeSortableText(value: unknown): string {
  const cleaned = textValue(value).trim();
  if (!cleaned || cleaned === '-') return '';
  return cleaned;
}

/**
 * Compares two strings using natural numeric ordering (e.g. 1, 2, ..., 10, A-001..A-010),
 * pushing empty values to the end and tie-breaking deterministically.
 */
export function compareNaturalText(a: unknown, b: unknown): number {
  const left = normalizeSortableText(a);
  const right = normalizeSortableText(b);

  if (!left && !right) return 0;
  if (!left) return 1;
  if (!right) return -1;

  const naturalCmp = NATURAL_COLLATOR.compare(left, right);
  if (naturalCmp !== 0) return naturalCmp;

  return left.localeCompare(right);
}

/**
 * Returns a new array of assets sorted in natural numerical order by Asset ID or Serial Number.
 */
export function sortAssetsNaturally<
  T extends {
    id?: unknown;
    assetId?: unknown;
    serialNo?: unknown;
    serialNumber?: unknown;
  },
>(items: readonly T[], order: AssetSortOrder = 'ASSET_ID'): T[] {
  return [...items].sort((a, b) => {
    const idA = normalizeSortableText(a.id ?? a.assetId);
    const idB = normalizeSortableText(b.id ?? b.assetId);

    if (order === 'SERIAL_NO') {
      const serialA = normalizeSortableText(a.serialNo) || normalizeSortableText(a.serialNumber);
      const serialB = normalizeSortableText(b.serialNo) || normalizeSortableText(b.serialNumber);
      const serialCmp = compareNaturalText(serialA, serialB);
      if (serialCmp !== 0) return serialCmp;
    }

    return compareNaturalText(idA, idB);
  });
}
