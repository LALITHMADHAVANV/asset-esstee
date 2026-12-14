import type { Machine, SparePart } from '@/types/cmms';

/**
 * Finds a Machine record for a ticket/reference using id or mcNo (case-insensitive).
 */
export function findMachineForTicket(
  machines: Machine[],
  machineRef: string | null | undefined
): Machine | null {
  const key = (machineRef || '').trim().toLowerCase();
  if (!key) return null;
  return (
    machines.find(
      (m) =>
        (m.id || '').trim().toLowerCase() === key ||
        (m.mcNo || '').trim().toLowerCase() === key
    ) || null
  );
}

/**
 * Normalizes any machine object, model, or type string into the canonical
 * factory machine category corresponding to the spare parts registry.
 */
export function detectMachineCategory(
  machineOrType: Machine | string | null | undefined
): string {
  if (!machineOrType) return '';

  const text =
    typeof machineOrType === 'string'
      ? machineOrType.trim().toLowerCase()
      : [
          machineOrType.type || '',
          machineOrType.typeName || '',
          (machineOrType as { machineType?: string }).machineType || '',
          machineOrType.variety || '',
          machineOrType.subType || '',
          machineOrType.model || '',
          machineOrType.name || '',
          machineOrType.brand || '',
          machineOrType.id || '',
          machineOrType.machineClass || '',
        ]
          .join(' ')
          .toLowerCase();

  // Check explicit machine type/model keywords before falling back to machineClass,
  // because non-lockstitch machines in seed/DB sometimes carry machineClass='SINGLE_NEEDLE'.

  // 1. Flatlock
  if (
    text.includes('flatlock') ||
    text.includes('flat lock') ||
    text.includes('flat seamer') ||
    text.includes('f/l') ||
    text.includes('fb.f/l') ||
    text.includes('h.f/l') ||
    text.includes('puller. f/l') ||
    text.includes('cylinder bed') ||
    text.includes('flat bed') ||
    text.includes('w600') ||
    text.includes('w1500') ||
    text.includes('mf-') ||
    text.includes('ve2713') ||
    text.includes('vc2713') ||
    text.includes('cf2300') ||
    text.includes('vg3511') ||
    text.includes('ctd9') ||
    text.includes('ftd7') ||
    text.includes('ntd67') ||
    text.includes('vt2500')
  ) {
    return 'FLATLOCK';
  }

  // 2. Overlock
  if (
    text.includes('overlock') ||
    text.includes('over lock') ||
    text.includes('o/l') ||
    text.includes('rip over lock') ||
    text.includes('lfc') ||
    text.includes('mo-6714') ||
    text.includes('mo-') ||
    text.includes('mx5114') ||
    text.includes('m900') ||
    text.includes('cz-6125') ||
    text.includes('cz6125') ||
    text.includes('az1725') ||
    text.includes('azf-8420') ||
    text.includes('747k') ||
    text.includes('s5f/') ||
    text.includes('4 thread')
  ) {
    return 'OVERLOCK';
  }

  // 3. Kaja (Buttonhole)
  if (
    text.includes('kaja') ||
    text.includes('buttonhole') ||
    text.includes('button hole') ||
    text.includes('sn_brother_kaja')
  ) {
    return 'KAJA';
  }

  // 4. Bartack
  if (
    text.includes('bartack') ||
    text.includes('bar tack') ||
    text.includes('sn_brother_bartack') ||
    text.includes('lk-')
  ) {
    return 'BARTACK';
  }

  // 5. Button (Button attach/stitch - distinct from buttonhole/kaja)
  if (
    text.includes('button') &&
    !text.includes('buttonhole') &&
    !text.includes('kaja')
  ) {
    return 'BUTTON';
  }

  // 6. Picoding
  if (text.includes('picoding') || text.includes('pic')) {
    return 'PICODING';
  }

  // 7. Trimmer
  if (text.includes('trimmer') || text.includes('drimmer')) {
    return 'TRIMMER M/C';
  }

  // 8. Rib Cutting
  if (
    text.includes('rib cutting') ||
    text.includes('rib cutter') ||
    text.includes('rip cutting')
  ) {
    return 'RIB CUTTING';
  }

  // 9. Straight Knife
  if (text.includes('straight knife') || text.includes('stright knife')) {
    return 'STRAIGHT KNIFE';
  }

  // 10. Band Knife
  if (text.includes('band knife')) {
    return 'BAND KNIFE';
  }

  // 11. Cutter / Cutting / Spreader / Fusing Machine
  if (
    text.includes('cutter') ||
    text.includes('cutting') ||
    text.includes('fusing') ||
    text.includes('spreader') ||
    text.includes('oshima') ||
    text.includes('morgan')
  ) {
    return 'CUTTER M/C';
  }

  // 12. Pattern Taker / Tacker
  if (
    text.includes('pattern taker') ||
    text.includes('pattern tacker') ||
    text.includes('pattern')
  ) {
    return 'PATTERN TAKER';
  }

  // 13. Double Needle
  if (text.includes('double needle') || text.includes('dnls')) {
    return 'DOUBLE NEEDLE';
  }

  // 14. Single Needle Lockstitch (SNLS / Singer / S/N)
  if (
    text.includes('snls') ||
    text.includes('single needle') ||
    text.includes('single_needle') ||
    text.includes('s/n') ||
    text.includes('singer') ||
    text.includes('lockstitch') ||
    text.includes('ddl-') ||
    text.includes('a5e') ||
    text.includes('ddl') ||
    text.includes('s-6200') ||
    text.includes('s-7300') ||
    text.includes('s-7250') ||
    text.includes('sp-h5') ||
    text.includes('l818')
  ) {
    return 'SNLS';
  }

  // 15. Ironing & Pressing
  if (text.includes('iron') || text.includes('steam') || text.includes('boiler')) {
    return 'IRONING';
  }

  // 16. IoT Device
  if (text.includes('iot') || text.includes('sensor')) {
    return 'IOT DEVICE';
  }

  // 17. General / Universal (including common DB typo 'GENRAL')
  if (text === 'general' || text === 'genral') {
    return 'GENERAL';
  }

  // Fallback to canonical machineClass if no explicit text category matched
  if (typeof machineOrType !== 'string') {
    const machineClass = machineOrType.machineClass?.toUpperCase();
    if (machineClass === 'OVERLOCK' || machineClass === 'FLATLOCK') {
      return machineClass;
    }
    if (machineClass === 'SINGLE_NEEDLE') {
      return 'SNLS';
    }
  }

  return '';
}

/**
 * Normalizes a spare part's machineType (or compat fallback) into one of the
 * canonical FACTORY_MACHINE_CATEGORIES values (handling DB variants like
 * 'S/N', 'O/L', 'F/L', 'GENRAL', 'CUTTING M/C', 'STRIGHT KNIFE').
 */
export function normalizeSpareCategory(
  spareOrType: SparePart | string | null | undefined
): string {
  const raw =
    typeof spareOrType === 'string'
      ? spareOrType
      : spareOrType?.machineType || spareOrType?.compat || 'GENERAL';

  const trimmed = (raw || 'GENERAL').trim().toUpperCase();
  if (!trimmed || trimmed === 'GENERAL' || trimmed === 'GENRAL' || trimmed === 'ALL' || trimmed === 'UNIVERSAL') {
    return 'GENERAL';
  }

  const detected = detectMachineCategory(trimmed);
  return detected || trimmed;
}

/**
 * Checks whether a spare part is compatible with a given machine or machine type.
 * Universal supplies (GENERAL) are always compatible with all machines.
 */
export function isSpareCompatibleWithMachine(
  spare: SparePart,
  machineOrType: Machine | string | null | undefined
): boolean {
  // Universal supplies (GENERAL / GENRAL) are compatible with all machines
  const spareCategory = normalizeSpareCategory(spare);
  if (spareCategory === 'GENERAL') return true;

  if (!machineOrType) return true;

  const targetCategory = detectMachineCategory(machineOrType).toUpperCase();
  if (!targetCategory) return true; // If target category is unknown, don't hide

  // Direct canonical category match (handles S/N -> SNLS, O/L -> OVERLOCK, F/L -> FLATLOCK, etc.)
  if (spareCategory === targetCategory) return true;

  const spareType = (spare.machineType || 'GENERAL').trim().toUpperCase();

  // Partial or alias matches
  if (targetCategory === 'SNLS' && (spareType.includes('SNLS') || spareType.includes('S/N') || spareType.includes('SINGER'))) {
    return true;
  }
  if (targetCategory === 'OVERLOCK' && (spareType.includes('OVERLOCK') || spareType.includes('OVER LOCK') || spareType.includes('O/L'))) {
    return true;
  }
  if (targetCategory === 'FLATLOCK' && (spareType.includes('FLATLOCK') || spareType.includes('FLAT LOCK') || spareType.includes('F/L'))) {
    return true;
  }

  // Cross-compatibility special items (e.g. S.No 211 "O/L,BT ALL NEEDLE BAR" matches OVERLOCK and BARTACK)
  if (spare.name?.includes('O/L,BT ALL') && (targetCategory === 'OVERLOCK' || targetCategory === 'BARTACK')) {
    return true;
  }

  // Bartack/Button shared bobbins
  if (spare.name?.includes('BARTACK /BUTTON') && (targetCategory === 'BARTACK' || targetCategory === 'BUTTON')) {
    return true;
  }

  return false;
}

/**
 * Filters a list of spare parts for a specific machine being repaired by a mechanic.
 * Returns machine-specific spare parts first, followed by universal GENERAL parts.
 */
export function filterSparesForMachine(
  spares: SparePart[],
  machineOrType: Machine | string | null | undefined,
  includeGeneral = true
): SparePart[] {
  if (!machineOrType) return spares;

  const targetCategory = detectMachineCategory(machineOrType);
  if (!targetCategory) return spares;

  const specificSpares: SparePart[] = [];
  const generalSpares: SparePart[] = [];

  for (const part of spares) {
    const pCategory = normalizeSpareCategory(part);
    if (isSpareCompatibleWithMachine(part, machineOrType)) {
      if (pCategory === 'GENERAL') {
        if (includeGeneral) generalSpares.push(part);
      } else {
        specificSpares.push(part);
      }
    }
  }

  return [...specificSpares, ...generalSpares];
}

/**
 * All distinct machine categories used in the factory spare parts catalog
 */
export const FACTORY_MACHINE_CATEGORIES = [
  'ALL',
  'FLATLOCK',
  'OVERLOCK',
  'SNLS',
  'KAJA',
  'BUTTON',
  'BARTACK',
  'RIB CUTTING',
  'PICODING',
  'TRIMMER M/C',
  'CUTTER M/C',
  'BAND KNIFE',
  'STRAIGHT KNIFE',
  'PATTERN TAKER',
  'DOUBLE NEEDLE',
  'IRONING',
  'IOT DEVICE',
  'GENERAL',
] as const;
