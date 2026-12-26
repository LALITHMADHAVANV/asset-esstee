import { UserRole } from '@/types/cmms';
import { isAccountsDepartment } from '@/lib/constants/departments';

/**
 * Normalizes any role string (e.g. from DB, custom department name, or input casing)
 * into a standardized UserRole constant.
 */
export function normalizeRole(role?: string | null): UserRole {
  if (typeof role !== 'string' || !role) return 'MECHANIC';
  const clean = role.trim().toUpperCase().replace(/[\s-]+/g, '_');

  if (clean.includes('CEO') || clean.includes('EXECUTIVE') || clean.includes('DIRECTOR')) {
    return 'CEO';
  }
  if (clean === 'HEAD_MECHANIC_MANAGER' || (clean.includes('HEAD') && clean.includes('MECH'))) {
    return 'HEAD_MECHANIC_MANAGER';
  }
  if (clean === 'ASSET_MANAGER' || (clean.includes('ASSET') && clean.includes('MANAGER'))) {
    return 'ASSET_MANAGER';
  }
  if (
    clean === 'EDP_MANAGER' ||
    (clean.includes('EDP') &&
      (clean.includes('MANAGER') || clean.includes('SENIOR') || clean.includes('HEAD') || clean.includes('LEAD')))
  ) {
    return 'EDP_MANAGER';
  }
  if (clean === 'EDP_STAFF') {
    return 'EDP_STAFF';
  }
  if (clean.includes('EDP') || clean.includes('APPLIANCE')) {
    return 'EDP';
  }
  if (clean.includes('ADMIN')) {
    return 'ADMIN';
  }
  if (clean.includes('STORE') || clean.includes('CRIB') || clean.includes('INVENTORY')) {
    return 'STORE_PERSON';
  }
  if (clean.includes('SENIOR') && (clean.includes('ELEC') || clean.includes('POWER'))) {
    return 'SENIOR_ELECTRICIAN';
  }
  if (
    clean === 'SENIOR_MECHANIC' ||
    (clean.includes('SENIOR') && clean.includes('MECH')) ||
    (clean.includes('CHIEF') && clean.includes('MECH')) ||
    clean === 'SUPERVISOR'
  ) {
    return 'SENIOR_MECHANIC';
  }
  if (clean === 'MANAGER' || clean.endsWith('_MANAGER') || clean.includes('MANAGER')) {
    return 'MANAGER';
  }
  if (clean === 'STAFF' || clean.endsWith('_STAFF')) {
    return 'STAFF';
  }
  if (clean.includes('ELEC')) {
    return 'ELECTRICIAN';
  }
  if (clean === 'SERVICE_MECHANIC' || (clean.includes('SERVICE') && clean.includes('MECH'))) {
    return 'SERVICE_MECHANIC';
  }
  if (clean.includes('MECH') || clean.includes('TECH')) {
    return 'MECHANIC';
  }

  return clean as UserRole;
}

const TECHNICAL_ROLES = new Set<string>([
  'SENIOR_MECHANIC',
  'MECHANIC',
  'SERVICE_MECHANIC',
  'SENIOR_ELECTRICIAN',
  'ELECTRICIAN',
  'EDP_MANAGER',
  'EDP_STAFF',
  'EDP',
  'MANAGER',
  'STAFF',
]);

const OPERATIONS_MANAGER_ROLES = new Set<string>([
  'ADMIN',
  'ASSET_MANAGER',
  'HEAD_MECHANIC_MANAGER',
  'SENIOR_MECHANIC',
  'SENIOR_ELECTRICIAN',
  'EDP_MANAGER',
  'MANAGER',
]);

const DEPARTMENT_MANAGER_ROLES = new Set<string>([
  'SENIOR_MECHANIC',
  'SENIOR_ELECTRICIAN',
  'EDP_MANAGER',
  'MANAGER',
]);

const DEPARTMENT_STAFF_ROLES = new Set<string>([
  'MECHANIC',
  'SERVICE_MECHANIC',
  'ELECTRICIAN',
  'EDP_STAFF',
  'EDP',
  'STAFF',
]);

export function isDepartmentManagerRole(role?: string | null): boolean {
  if (!role) return false;
  return DEPARTMENT_MANAGER_ROLES.has(normalizeRole(role));
}

export function isDepartmentStaffRole(role?: string | null): boolean {
  if (!role) return false;
  return DEPARTMENT_STAFF_ROLES.has(normalizeRole(role));
}

export function isTechnicalRole(role?: string | null): boolean {
  if (!role) return false;
  return TECHNICAL_ROLES.has(normalizeRole(role));
}

export function canManageOperations(role?: string | null): boolean {
  if (!role) return false;
  return OPERATIONS_MANAGER_ROLES.has(normalizeRole(role));
}

/**
 * Checks whether a given role is allowed to view a specific route path.
 */
export function canAccessRoute(
  rawRole: string | null | undefined,
  pathname: string,
  rawDepartment?: string | null
): boolean {
  const role = normalizeRole(rawRole);
  const cleanPath = pathname
    .replace(/^\/[^/]+(?=\/dashboard)/, '')
    .replace(/^\/[^/]+(?=\/assigned-repair)/, '');

  // Admin, Asset Manager, and Head Mechanic Manager have full administrative access
  if (role === 'ADMIN' || role === 'ASSET_MANAGER' || role === 'HEAD_MECHANIC_MANAGER') {
    return true;
  }

  // Accounts team: restricted strictly to Approved Quotations page only
  if (role !== 'CEO' && isAccountsDepartment(rawDepartment, rawRole)) {
    return (
      cleanPath === '/dashboard/quotation-approvals' ||
      cleanPath.startsWith('/dashboard/quotation-approvals/')
    );
  }

  if (
    cleanPath === '/dashboard' ||
    cleanPath === '/dashboard/messages' ||
    cleanPath === '/assigned-repair' ||
    cleanPath.startsWith('/assigned-repair/')
  ) {
    return true;
  }

  // 1. CEO / Executive permissions
  if (role === 'CEO') {
    const ceoAllowed = [
      '/dashboard',
      '/dashboard/messages',
      '/dashboard/daily-report',
      '/dashboard/asset-types',
      '/dashboard/history',
      '/dashboard/call-reports',
      '/dashboard/kpi',
      '/dashboard/allowance',
      '/dashboard/floor-tracker',
      '/dashboard/quotation-approvals',
      '/dashboard/relocation-requests',
    ];
    return ceoAllowed.some((r) => cleanPath === r || cleanPath.startsWith(`${r}/`));
  }

  // 2. STORE_PERSON permissions
  if (role === 'STORE_PERSON') {
    const storeAllowed = [
      '/dashboard',
      '/dashboard/store-issue',
      '/dashboard/store-inbox',
      '/dashboard/inventory',
      '/dashboard/quotation-approvals',
      '/dashboard/asset-types',
      '/dashboard/history',
      '/dashboard/messages',
    ];
    return storeAllowed.some((r) => cleanPath === r || cleanPath.startsWith(`${r}/`));
  }

  // 3. MECHANIC, SERVICE_MECHANIC, ELECTRICIAN, EDP, EDP_STAFF & STAFF permissions
  if (DEPARTMENT_STAFF_ROLES.has(role)) {
    const mechanicAllowed = [
      '/dashboard',
      '/assigned-repair',
      '/dashboard/calendar',
      '/dashboard/inventory',
      '/dashboard/history',
      '/dashboard/call-reports',
      '/dashboard/messages',
      '/dashboard/asset-types',
      '/dashboard/floor-tracker',
      '/dashboard/ppm-scheduler',
      ...(isAccountsDepartment(rawDepartment, rawRole) ? ['/dashboard/quotation-approvals'] : []),
    ];
    return mechanicAllowed.some((r) => cleanPath === r || cleanPath.startsWith(`${r}/`));
  }

  // 4. Department Managers & Supervisors (SENIOR_MECHANIC, SENIOR_ELECTRICIAN, EDP_MANAGER, MANAGER)
  if (DEPARTMENT_MANAGER_ROLES.has(role)) {
    const restrictedForSupervisor = [
      '/dashboard/settings',
      '/dashboard/users',
      '/dashboard/active-tna',
    ];
    return !restrictedForSupervisor.some((r) => cleanPath === r || cleanPath.startsWith(`${r}/`));
  }

  return false;
}
