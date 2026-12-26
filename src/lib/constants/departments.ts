import type { AssetCategory, FactoryDepartment, Machine } from '@/types/cmms';

export const DEPARTMENT_EDP: FactoryDepartment = 'EDP';
export const DEPARTMENT_ELECTRICAL_UTILITIES: FactoryDepartment = 'Electrical Utilities';

export type TechnicalTrade = 'MECHANIC' | 'ELECTRICIAN' | 'EDP';
export type MainAssetCategory = 'MACHINE' | 'APPLIANCES' | 'UTILITY' | 'FURNITURE' | 'VEHICLE';

export interface ManagedAssetCategoryMeta {
  id: MainAssetCategory;
  label: string;
  department: string;
  description: string;
}

export const MANAGED_ASSET_CATEGORIES: ManagedAssetCategoryMeta[] = [
  {
    id: 'MACHINE',
    label: 'Sewing Machinery',
    department: 'Sewing Floor',
    description: 'Overlock, Flatlock, Single Needle & Cutting/Pressing Machinery',
  },
  {
    id: 'APPLIANCES',
    label: 'EDP (Appliances)',
    department: 'EDP',
    description: 'Laptops, TVs, Printers & IT/Office Appliances',
  },
  {
    id: 'UTILITY',
    label: 'Electrical Utilities',
    department: 'Electrical Utilities',
    description: 'ACs, High-Bay LEDs, Fans, CCTV & Power Utilities',
  },
  {
    id: 'FURNITURE',
    label: 'Furniture & Fixtures',
    department: 'Furniture & Workstations',
    description: 'Work Tables, Operator Chairs, Sofas & Doors',
  },
  {
    id: 'VEHICLE',
    label: 'Vehicles',
    department: 'Vehicle Fleet',
    description: 'Cars, Autos, Tempos, Lorries & Buses',
  },
];

const VALID_MAIN_CATEGORIES = new Set<MainAssetCategory>([
  'MACHINE',
  'APPLIANCES',
  'UTILITY',
  'FURNITURE',
  'VEHICLE',
]);

/**
 * Returns true if the asset category/type/id belongs to the Electrical Utilities department
 * (handled by Plant Electricians).
 */
export function isElectricalAsset(
  category?: string | null,
  type?: string | null,
  id?: string | null
): boolean {
  const cat = String(category || '').trim().toUpperCase();
  const upperType = String(type || '').trim().toUpperCase();
  const upperId = String(id || '').trim().toUpperCase();

  return (
    cat === 'UTILITY' ||
    cat === 'LIGHT' ||
    cat === 'FAN' ||
    upperType.startsWith('UTILITY_') ||
    upperType.startsWith('LIGHT_') ||
    upperType.startsWith('FAN_') ||
    upperId.startsWith('UTL') ||
    upperId.startsWith('LGT') ||
    upperId.startsWith('FAN')
  );
}

/**
 * Returns true if the asset category/type/id belongs to the EDP department
 * (Laptops, TVs, printers and other appliances).
 */
export function isApplianceAsset(
  category?: string | null,
  type?: string | null,
  id?: string | null
): boolean {
  const cat = String(category || '').trim().toUpperCase();
  const upperType = String(type || '').trim().toUpperCase();
  const upperId = String(id || '').trim().toUpperCase();

  return (
    cat === 'APPLIANCES' ||
    cat === 'APPLIANCE' ||
    upperType.startsWith('APPLIANCE') ||
    upperId.startsWith('APP-')
  );
}

/**
 * Resolves the canonical FactoryDepartment for a given asset category or Machine object.
 * Separated departments:
 * - EDP -> APPLIANCES (Laptops, TVs, printers & office/IT appliances)
 * - Electrical Utilities -> UTILITY / LIGHT / FAN (ACs, Lighting, Fans, CCTV, electrical fixtures)
 */
export function getDefaultDepartmentForCategory(
  category?: AssetCategory | string | null,
  type?: string | null,
  id?: string | null
): FactoryDepartment {
  if (isApplianceAsset(category, type, id)) {
    return DEPARTMENT_EDP;
  }
  if (isElectricalAsset(category, type, id)) {
    return DEPARTMENT_ELECTRICAL_UTILITIES;
  }
  return 'Sewing Floor';
}

export function resolveMachineDepartment(asset: Partial<Machine>): FactoryDepartment {
  if (isApplianceAsset(asset.category, asset.type, asset.id)) {
    if (!asset.department || asset.department === ('Factory Floor' as string)) {
      return DEPARTMENT_EDP;
    }
    if (String(asset.department).trim().toLowerCase() === 'edp') {
      return DEPARTMENT_EDP;
    }
  }
  if (isElectricalAsset(asset.category, asset.type, asset.id)) {
    if (
      !asset.department ||
      asset.department === ('Factory Floor' as string) ||
      asset.department === 'Central Utilities & Plant' ||
      String(asset.department).toLowerCase().includes('electrical')
    ) {
      return DEPARTMENT_ELECTRICAL_UTILITIES;
    }
  }
  if (asset.department && asset.department !== ('Factory Floor' as string)) {
    return asset.department as FactoryDepartment;
  }
  return getDefaultDepartmentForCategory(asset.category, asset.type, asset.id);
}

/**
 * Detects whether text describes an electrical fault/task.
 */
export function isElectricalDefectText(
  faultCategory?: string | null,
  faultDetails?: string | null,
  machineType?: string | null
): boolean {
  const text = `${faultCategory || ''} ${faultDetails || ''} ${machineType || ''}`.toLowerCase();
  return (
    text.includes('motor') ||
    text.includes('elec') ||
    text.includes('power') ||
    text.includes('fuse') ||
    text.includes('sensor') ||
    text.includes('switch') ||
    text.includes('inverter') ||
    text.includes('servo') ||
    text.includes('circuit') ||
    text.includes('wire') ||
    text.includes('cable') ||
    text.includes('display') ||
    text.includes('panel') ||
    text.includes('light') ||
    text.includes('fan') ||
    text.includes('hvac') ||
    text.includes('air conditioner') ||
    text.includes('cctv') ||
    text.includes('camera')
  );
}

/**
 * Resolves which maintenance department / trade owns work on a machine or fault.
 */
export function resolveWorkTrade(opts: {
  machine?: Partial<Machine> | null;
  category?: string | null;
  machineType?: string | null;
  machineId?: string | null;
  department?: string | null;
  faultCategory?: string | null;
  faultDetails?: string | null;
}): TechnicalTrade {
  const cat = opts.category || opts.machine?.category;
  const type = opts.machineType || opts.machine?.type;
  const id = opts.machineId || opts.machine?.id;
  const dept = String(opts.department || opts.machine?.department || '').trim().toLowerCase();

  if (dept === 'edp' || isApplianceAsset(cat, type, id)) {
    return 'EDP';
  }
  if (
    dept.includes('electrical') ||
    isElectricalAsset(cat, type, id) ||
    isElectricalDefectText(opts.faultCategory, opts.faultDetails, type)
  ) {
    return 'ELECTRICIAN';
  }
  return 'MECHANIC';
}

export function resolveUserTrade(role?: string | null, department?: string | null): TechnicalTrade {
  const roleStr = String(role || '').trim().toUpperCase();
  const deptStr = String(department || '').trim().toLowerCase();

  if (roleStr.includes('EDP') || deptStr === 'edp') {
    return 'EDP';
  }
  if (
    roleStr.includes('ELECTRICIAN') ||
    deptStr.includes('electrical')
  ) {
    return 'ELECTRICIAN';
  }
  return 'MECHANIC';
}

export function normalizeMainAssetCategory(
  category?: string | null,
  type?: string | null,
  id?: string | null
): MainAssetCategory {
  const cat = String(category || '').trim().toUpperCase();
  if (cat === 'MACHINE') return 'MACHINE';
  if (cat === 'FURNITURE' || cat === 'TABLE' || cat === 'CHAIR') return 'FURNITURE';
  if (cat === 'VEHICLE') return 'VEHICLE';
  if (isApplianceAsset(category, type, id)) return 'APPLIANCES';
  if (isElectricalAsset(category, type, id)) return 'UTILITY';

  const upperType = String(type || '').trim().toUpperCase();
  const upperId = String(id || '').trim().toUpperCase();
  if (upperType.startsWith('TABLE') || upperType.startsWith('CHAIR') || upperId.startsWith('TBL') || upperId.startsWith('CHR')) {
    return 'FURNITURE';
  }
  if (upperType.startsWith('VEHICLE') || upperId.startsWith('VHC') || upperId.startsWith('VEH')) {
    return 'VEHICLE';
  }
  return 'MACHINE';
}

export function normalizeCategoryScopeList(input?: unknown): string[] {
  if (!Array.isArray(input) || input.length === 0) return ['ALL'];
  const cleaned = input
    .map((item) => String(item || '').trim().toUpperCase())
    .filter(Boolean);
  if (cleaned.length === 0 || cleaned.includes('ALL')) return ['ALL'];

  const normalized = new Set<MainAssetCategory>();
  cleaned.forEach((raw) => {
    if (raw === 'APPLIANCE' || raw === 'EDP') normalized.add('APPLIANCES');
    else if (raw === 'LIGHT' || raw === 'FAN' || raw === 'ELECTRICAL' || raw === 'ELECTRICAL UTILITIES') normalized.add('UTILITY');
    else if (raw === 'TABLE' || raw === 'CHAIR') normalized.add('FURNITURE');
    else if (VALID_MAIN_CATEGORIES.has(raw as MainAssetCategory)) {
      normalized.add(raw as MainAssetCategory);
    }
  });
  return normalized.size > 0 ? Array.from(normalized) : ['ALL'];
}

export interface CategoryScopedUserLike {
  role?: string | null;
  department?: string | null;
  assignedCategories?: string[] | null;
}

/**
 * Resolves the asset categories a user is allowed to manage/view.
 * Returns 'ALL' for Overall Admins and unrestricted roles, or an explicit list of MainAssetCategory values.
 */
export function getUserAllowedCategories(
  user?: CategoryScopedUserLike | null
): MainAssetCategory[] | 'ALL' {
  if (!user) return 'ALL';
  const normalizedList = normalizeCategoryScopeList(user.assignedCategories);
  if (!normalizedList.includes('ALL')) {
    return normalizedList as MainAssetCategory[];
  }
  const roleStr = String(user.role || '').trim().toUpperCase();
  const deptStr = String(user.department || '').trim().toLowerCase();
  if (roleStr === 'EDP' || roleStr === 'EDP_STAFF' || roleStr === 'EDP_MANAGER') {
    return ['APPLIANCES'];
  }
  if ((roleStr === 'MANAGER' || roleStr === 'STAFF') && deptStr === 'edp') {
    return ['APPLIANCES'];
  }
  if ((roleStr === 'MANAGER' || roleStr === 'STAFF') && deptStr.includes('electrical')) {
    return ['UTILITY'];
  }
  return 'ALL';
}

export function isOverallCategoryAdmin(user?: CategoryScopedUserLike | null): boolean {
  return getUserAllowedCategories(user) === 'ALL';
}

export function isCategoryAllowedForUser(
  user: CategoryScopedUserLike | null | undefined,
  categoryOrMachine:
    | Partial<Machine>
    | { category?: string | null; assetCategory?: string | null; type?: string | null; machineType?: string | null; id?: string | null; machineId?: string | null }
    | string
    | null
    | undefined
): boolean {
  const allowed = getUserAllowedCategories(user);
  if (allowed === 'ALL') return true;
  if (!categoryOrMachine) return false;

  const mainCat =
    typeof categoryOrMachine === 'string'
      ? normalizeMainAssetCategory(categoryOrMachine)
      : normalizeMainAssetCategory(
          categoryOrMachine.category || ('assetCategory' in categoryOrMachine ? categoryOrMachine.assetCategory : undefined),
          categoryOrMachine.type || ('machineType' in categoryOrMachine ? categoryOrMachine.machineType : undefined),
          categoryOrMachine.id || ('machineId' in categoryOrMachine ? categoryOrMachine.machineId : undefined)
        );
  return allowed.includes(mainCat);
}

export function getCategoryMeta(
  category?: AssetCategory | string | null
): ManagedAssetCategoryMeta {
  const normalized = normalizeMainAssetCategory(category);
  return (
    MANAGED_ASSET_CATEGORIES.find((m) => m.id === normalized) ||
    MANAGED_ASSET_CATEGORIES[0]
  );
}

export function formatCategoryScopeLabel(assignedCategories?: string[] | null): string {
  const normalized = normalizeCategoryScopeList(assignedCategories);
  if (normalized.includes('ALL')) return 'Overall Admin (All Categories)';
  return normalized
    .map((cat) => MANAGED_ASSET_CATEGORIES.find((m) => m.id === cat)?.label || cat)
    .join(', ');
}

function departmentNamesMatch(a: string, b: string): boolean {
  const left = a.trim().toLowerCase();
  const right = b.trim().toLowerCase();
  if (!left || !right) return false;
  if (left === right) return true;
  if (left.includes('electrical') && right.includes('electrical')) return true;
  if ((left === 'edp' || left.includes('edp')) && (right === 'edp' || right.includes('edp'))) return true;
  return false;
}

/**
 * Checks whether a repair ticket was explicitly routed via the Common Complaint QR
 * (or manual department assignment) to a specific user's department or manager name.
 */
export function isRepairExplicitlyTargetedToUser(
  repair: {
    department?: string | null;
    targetDepartment?: string | null;
    assignedToManager?: string | null;
    attendedBy?: string | null;
  } | null | undefined,
  user: {
    name?: string | null;
    username?: string | null;
    department?: string | null;
  } | null | undefined
): boolean {
  if (!repair || !user) return false;
  const userName = String(user.name || '').trim().toLowerCase();
  const userHandle = String(user.username || '').trim().toLowerCase();
  const mgr = String(repair.assignedToManager || '').trim().toLowerCase();
  const attendant = String(repair.attendedBy || '').trim().toLowerCase();

  if (mgr && ((userName && mgr === userName) || (userHandle && mgr === userHandle))) {
    return true;
  }
  if (attendant && ((userName && attendant === userName) || (userHandle && attendant === userHandle))) {
    return true;
  }

  const ticketDept = String(repair.targetDepartment || repair.department || '').trim();
  const userDept = String(user.department || '').trim();
  if (ticketDept && userDept && departmentNamesMatch(ticketDept, userDept)) {
    return true;
  }
  return false;
}

/**
 * Returns true if a ticket is explicitly routed to a DIFFERENT department than this user's own department.
 */
export function isAccountsDepartment(
  department?: string | null,
  role?: string | null
): boolean {
  const deptStr = String(department || '').trim().toLowerCase();
  const roleStr = String(role || '').trim().toUpperCase();
  return deptStr.includes('account') || roleStr.includes('ACCOUNT');
}

export function isRepairTargetedToOtherDepartment(
  repair: {
    department?: string | null;
    targetDepartment?: string | null;
    assignedToManager?: string | null;
  } | null | undefined,
  user: {
    name?: string | null;
    username?: string | null;
    department?: string | null;
  } | null | undefined
): boolean {
  if (!repair || !user) return false;
  const ticketDept = String(repair.targetDepartment || repair.department || '').trim();
  const userDept = String(user.department || '').trim();
  if (!ticketDept || !userDept) return false;
  if (isRepairExplicitlyTargetedToUser(repair, user)) return false;
  return !departmentNamesMatch(ticketDept, userDept);
}
