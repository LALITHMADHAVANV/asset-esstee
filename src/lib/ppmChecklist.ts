import type { PPMFrequency } from '@/types/cmms';

export const MONTHLY_PPM_ACTIVITIES = [
  'Oil Level Check',
  'Oil Circulation Check',
  'Looper (or) Hookset Point Check',
  'Grease Points Check',
  'Air Leakage Check',
  'Safety Guard Check',
  'Wheel Cleaning Check',
  'Table Clean & Alignment Check',
  'Feed Dog Cleaning Check',
] as const;

export const SIX_MONTH_PPM_EXTRA_ACTIVITY = 'Oil Service' as const;

/**
 * Returns the ordered PPM checklist items for a schedule frequency,
 * appending 'Oil Service' as the 10th activity for 6-Month overhauls.
 */
export function getPpmChecklistItems(frequency?: PPMFrequency | string | null): string[] {
  const items: string[] = [...MONTHLY_PPM_ACTIVITIES];
  if (frequency === '6-Month') {
    items.push(SIX_MONTH_PPM_EXTRA_ACTIVITY);
  }
  return items;
}
