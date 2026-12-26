import crypto from 'node:crypto';
import { NextResponse, after } from 'next/server';
import { getDatabase, TenantError } from '@/lib/mongodb';
import { RepairTicket } from '@/types/cmms';
import { isDepartmentManagerRole, normalizeRole } from '@/lib/constants/roles';
import { matchesUnit } from '@/lib/constants/units';
import {
  getCategoryMeta,
  MainAssetCategory,
  MANAGED_ASSET_CATEGORIES,
  normalizeCategoryScopeList,
  normalizeMainAssetCategory,
} from '@/lib/constants/departments';
import { sendTelegramAlert } from '@/lib/services/telegramService';
import { notifyBreakdownPush } from '@/lib/services/pushNotificationService';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

interface PublicUserDoc {
  uid?: unknown;
  name?: unknown;
  role?: unknown;
  title?: unknown;
  department?: unknown;
  unit?: unknown;
  assignedCategories?: unknown;
  status?: unknown;
}

interface CandidateUser {
  uid: string;
  name: string;
  role: string;
  title: string;
  department: string;
  unit: string;
  assignedCategories: string[];
}

function isManagerCandidate(roleRaw?: string | null): boolean {
  const norm = normalizeRole(roleRaw);
  return (
    isDepartmentManagerRole(norm) ||
    norm === 'HEAD_MECHANIC_MANAGER' ||
    norm === 'ASSET_MANAGER' ||
    norm === 'ADMIN'
  );
}

function inferUnitFromLocation(locationText: string): string {
  const lower = locationText.trim().toLowerCase();
  if (/unit\s*[-–]?\s*2\b/.test(lower)) return 'UNIT-2';
  if (/unit\s*[-–]?\s*1\b/.test(lower)) return 'UNIT - 1';
  return 'UNIT - 1';
}

function pickByUnit(candidates: CandidateUser[], targetUnit: string): CandidateUser | null {
  if (candidates.length === 0) return null;
  const unitMatch = candidates.find(
    (u) => matchesUnit(u.unit, targetUnit) || u.unit === 'All Units'
  );
  return unitMatch || candidates[0];
}

function resolveCategoryManager(
  users: CandidateUser[],
  category: MainAssetCategory,
  department: string,
  targetUnit: string
): CandidateUser | null {
  const deptLower = department.trim().toLowerCase();

  // 1. Category-specific Managers / Admins explicitly assigned to this category
  const explicitCategoryManagers = users.filter((u) => {
    const scope = normalizeCategoryScopeList(u.assignedCategories);
    return !scope.includes('ALL') && scope.includes(category) && isManagerCandidate(u.role);
  });
  const pickedExplicitMgr = pickByUnit(explicitCategoryManagers, targetUnit);
  if (pickedExplicitMgr) return pickedExplicitMgr;

  // 2. Any active staff/admin explicitly scoped to this category
  const explicitCategoryUsers = users.filter((u) => {
    const scope = normalizeCategoryScopeList(u.assignedCategories);
    return !scope.includes('ALL') && scope.includes(category);
  });
  const pickedExplicitUser = pickByUnit(explicitCategoryUsers, targetUnit);
  if (pickedExplicitUser) return pickedExplicitUser;

  // 3. Department Managers matching the category's mapped department
  const deptManagers = users.filter(
    (u) => u.department.trim().toLowerCase() === deptLower && isManagerCandidate(u.role)
  );
  const pickedDeptMgr = pickByUnit(deptManagers, targetUnit);
  if (pickedDeptMgr) return pickedDeptMgr;

  // 4. Trade-aligned supervisor fallback
  if (category === 'APPLIANCES') {
    const edp = pickByUnit(
      users.filter((u) => ['EDP_MANAGER', 'EDP', 'EDP_STAFF'].includes(normalizeRole(u.role))),
      targetUnit
    );
    if (edp) return edp;
  } else if (category === 'UTILITY') {
    const elec = pickByUnit(
      users.filter((u) =>
        ['SENIOR_ELECTRICIAN', 'ELECTRICIAN'].includes(normalizeRole(u.role))
      ),
      targetUnit
    );
    if (elec) return elec;
  } else if (category === 'MACHINE') {
    const mech = pickByUnit(
      users.filter((u) =>
        ['SENIOR_MECHANIC', 'HEAD_MECHANIC_MANAGER', 'MECHANIC'].includes(normalizeRole(u.role))
      ),
      targetUnit
    );
    if (mech) return mech;
  }

  // 5. Fallback: Overall Admin / Asset Manager / Head Mechanic Manager
  return pickByUnit(
    users.filter((u) =>
      ['HEAD_MECHANIC_MANAGER', 'ASSET_MANAGER', 'ADMIN'].includes(normalizeRole(u.role))
    ),
    targetUnit
  );
}

export async function GET(req: Request) {
  try {
    const db = await getDatabase(req);

    const rawUsers = await db
      .collection<PublicUserDoc>('users')
      .find(
        { status: { $ne: 'INACTIVE' } },
        {
          projection: {
            _id: 0,
            uid: 1,
            name: 1,
            role: 1,
            title: 1,
            department: 1,
            unit: 1,
            assignedCategories: 1,
          },
        }
      )
      .toArray();

    const managers = rawUsers
      .filter((u) => isManagerCandidate(String(u.role || '')))
      .map((u) => ({
        uid: String(u.uid || ''),
        name: String(u.name || 'Category Manager'),
        role: String(normalizeRole(String(u.role || 'MANAGER'))),
        title: String(u.title || 'Manager'),
        department: String(u.department || '').trim(),
        unit: String(u.unit || 'All Units'),
        assignedCategories: normalizeCategoryScopeList(u.assignedCategories),
      }));

    return NextResponse.json({
      success: true,
      company: db.companyName,
      companySlug: db.tenant,
      categories: MANAGED_ASSET_CATEGORIES,
      managers,
    });
  } catch (err: unknown) {
    if (err instanceof TenantError) {
      return NextResponse.json(
        { success: false, error: err.message, code: err.code },
        { status: err.statusCode }
      );
    }
    console.error('Public complaint GET error:', err);
    return NextResponse.json(
      { success: false, error: 'Failed to load common complaint workspace' },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    const db = await getDatabase(req);
    const body = (await req.json()) as Record<string, unknown>;

    const faultCategory = String(body.faultCategory || body.fault || '').trim();
    if (!faultCategory) {
      throw new TenantError('Fault / complaint details are required', 400, 'INVALID_COMPLAINT');
    }

    const rawCategory = String(body.category || '').trim();
    if (!rawCategory) {
      throw new TenantError('Please select a category', 400, 'INVALID_CATEGORY');
    }
    const category = normalizeMainAssetCategory(rawCategory);
    const catMeta = getCategoryMeta(category);
    const department = catMeta.department;

    const rawUrgency =
      body.urgency === undefined ? 'CRITICAL' : String(body.urgency).trim().toUpperCase();
    if (rawUrgency !== 'CRITICAL' && rawUrgency !== 'WARNING') {
      throw new TenantError('Urgency must be CRITICAL or WARNING', 400, 'INVALID_URGENCY');
    }
    const urgency = rawUrgency as 'CRITICAL' | 'WARNING';

    const typedLocation = String(body.location || '').trim();
    const notes = String(body.notes || 'Raised via Common Complaint QR portal.').trim();
    const reportedBy = String(
      body.reportedBy || db.sessionUser?.name || 'Floor Reporter (Common QR)'
    ).trim();

    const resolvedUnit = inferUnitFromLocation(typedLocation);
    const resolvedLine = typedLocation || catMeta.label;

    const rawUsers = await db
      .collection<PublicUserDoc>('users')
      .find(
        { status: { $ne: 'INACTIVE' } },
        {
          projection: {
            _id: 0,
            uid: 1,
            name: 1,
            role: 1,
            title: 1,
            department: 1,
            unit: 1,
            assignedCategories: 1,
          },
        }
      )
      .toArray();

    const activeUsers: CandidateUser[] = rawUsers.map((u) => ({
      uid: String(u.uid || ''),
      name: String(u.name || 'Manager'),
      role: String(u.role || 'STAFF'),
      title: String(u.title || 'Manager'),
      department: String(u.department || ''),
      unit: String(u.unit || 'All Units'),
      assignedCategories: normalizeCategoryScopeList(u.assignedCategories),
    }));

    const matchedManager = resolveCategoryManager(
      activeUsers,
      category,
      department,
      resolvedUnit
    );
    const managerName = matchedManager?.name || null;

    const nowIso = new Date().toISOString();
    const ticketId = `WO-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const machineIdLabel = `${category}-COMPLAINT`;

    const ticket: RepairTicket = {
      id: ticketId,
      machineId: machineIdLabel,
      machineType: catMeta.label,
      assetCategory: category,
      department,
      targetDepartment: department,
      assignedToManager: managerName,
      line: resolvedLine,
      unit: resolvedUnit,
      reportedAt: nowIso,
      reportedBy,
      faultCategory,
      faultDetails: notes,
      urgency,
      status: managerName ? 'ASSIGNED' : 'PENDING',
      attendedBy: managerName,
      assignedBy: 'Common Complaint QR',
      resolvedAt: null,
      downtimeMinutes: 0,
      actionTaken: '',
      partsUsed: [],
    };

    await Promise.all([
      db.collection('repair_tickets').insertOne({
        ...ticket,
        company: db.companyName,
        companySlug: db.tenant,
      }),
      db.collection('notifications').insertOne({
        id: `NOTIF-COMP-${ticketId}`,
        type: urgency === 'CRITICAL' ? 'CRITICAL_BREAKDOWN' : 'GENERAL',
        title: `${catMeta.label} Complaint (${resolvedLine})`,
        message: `${faultCategory}${managerName ? ` • Sent to ${managerName}` : ''}`,
        targetRole: (matchedManager ? normalizeRole(matchedManager.role) : 'MANAGER') as RepairTicket['status'],
        targetUserId: matchedManager?.uid || undefined,
        targetUnit: resolvedUnit,
        senderName: reportedBy,
        createdAt: nowIso,
        acknowledged: false,
        company: db.companyName,
        companySlug: db.tenant,
        meta: {
          type: 'COMMON_COMPLAINT',
          ticketId,
          category,
          department,
          location: resolvedLine,
          managerName,
          url: `/${db.tenant}/dashboard/messages`,
        },
      }),
    ]);

    await sendTelegramAlert({
      companySlug: db.tenant,
      category: 'BREAKDOWN',
      ticketId: ticket.id,
      title: `[${catMeta.label}] ${ticket.faultCategory}`,
      unit: ticket.unit || 'UNIT - 1',
      machineId: machineIdLabel,
      machineName: catMeta.label,
      line: ticket.line,
      zone: department,
      issue: ticket.faultDetails,
      severity: ticket.urgency === 'CRITICAL' ? 'CRITICAL' : 'HIGH',
      assignedTo: managerName || `${catMeta.label} Manager`,
      timestamp: nowIso,
    }).catch(() => {});

    after(async () => {
      await notifyBreakdownPush({
        db,
        companySlug: db.tenant,
        companyName: db.companyName,
        ticket,
        machine: null,
      });
    });

    return NextResponse.json({
      success: true,
      ticketId,
      ticket,
      category: catMeta.label,
      department,
      location: resolvedLine,
      managerName,
      companySlug: db.tenant,
    });
  } catch (err: unknown) {
    if (err instanceof TenantError) {
      return NextResponse.json(
        { success: false, error: err.message, code: err.code },
        { status: err.statusCode }
      );
    }
    console.error('Public complaint POST error:', err);
    return NextResponse.json(
      { success: false, error: (err as Error)?.message || 'Failed to submit complaint' },
      { status: 500 }
    );
  }
}
