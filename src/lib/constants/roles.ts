import { UserRole } from '@/types/cmms';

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
  if (clean.includes('ADMIN') || clean.includes('MANAGER')) {
    return 'ADMIN';
  }
  if (clean.includes('STORE') || clean.includes('CRIB') || clean.includes('INVENTORY')) {
    return 'STORE_PERSON';
  }
  if (clean.includes('SENIOR') && (clean.includes('ELEC') || clean.includes('POWER'))) {
    return 'SENIOR_ELECTRICIAN';
  }
  if (
    clean.includes('SENIOR') ||
    (clean.includes('CHIEF') && clean.includes('MECH')) ||
    clean.includes('SUPERVISOR') ||
    clean.includes('LEAD')
  ) {
    return 'SENIOR_MECHANIC';
  }
  if (clean.includes('EDP') || clean.includes('APPLIANCE')) {
    return 'EDP';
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
  'EDP',
]);

const OPERATIONS_MANAGER_ROLES = new Set<string>([
  'ADMIN',
  'ASSET_MANAGER',
  'HEAD_MECHANIC_MANAGER',
  'SENIOR_MECHANIC',
  'SENIOR_ELECTRICIAN',
]);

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
export function canAccessRoute(rawRole: string | null | undefined, pathname: string): boolean {
  const role = normalizeRole(rawRole);
  const cleanPath = pathname
    .replace(/^\/[^/]+(?=\/dashboard)/, '')
    .replace(/^\/[^/]+(?=\/assigned-repair)/, '');

  // Admin, Asset Manager, and Head Mechanic Manager have full administrative access
  if (role === 'ADMIN' || role === 'ASSET_MANAGER' || role === 'HEAD_MECHANIC_MANAGER') {
    return true;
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
      '/dashboard/store-inbox',
      '/dashboard/inventory',
      '/dashboard/asset-types',
      '/dashboard/history',
      '/dashboard/messages',
    ];
    return storeAllowed.some((r) => cleanPath === r || cleanPath.startsWith(`${r}/`));
  }

  // 3. MECHANIC, SERVICE_MECHANIC, ELECTRICIAN & EDP permissions
  if (role === 'MECHANIC' || role === 'SERVICE_MECHANIC' || role === 'ELECTRICIAN' || role === 'EDP') {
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
    ];
    return mechanicAllowed.some((r) => cleanPath === r || cleanPath.startsWith(`${r}/`));
  }

  // 4. SENIOR_MECHANIC & SENIOR_ELECTRICIAN permissions
  if (role === 'SENIOR_MECHANIC' || role === 'SENIOR_ELECTRICIAN') {
    const restrictedForSupervisor = [
      '/dashboard/settings',
      '/dashboard/users',
      '/dashboard/active-tna',
    ];
    return !restrictedForSupervisor.some((r) => cleanPath === r || cleanPath.startsWith(`${r}/`));
  }

  return false;
}
