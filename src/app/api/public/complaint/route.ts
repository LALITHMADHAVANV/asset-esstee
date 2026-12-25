import crypto from 'node:crypto';
import { NextResponse, after } from 'next/server';
import { getDatabase, TenantError } from '@/lib/mongodb';
import { Machine, MachineStatus, RepairTicket } from '@/types/cmms';
import { isDepartmentManagerRole, normalizeRole } from '@/lib/constants/roles';
import { matchesUnit } from '@/lib/constants/units';
import { normalizeMainAssetCategory } from '@/lib/constants/departments';
import { sendTelegramAlert } from '@/lib/services/telegramService';
import { notifyBreakdownPush } from '@/lib/services/pushNotificationService';
import { ensureMechanicCallLoopForTicket } from '@/lib/services/mechanicCallService';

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

interface PublicDepartmentDoc {
  id?: unknown;
  name?: unknown;
  description?: unknown;
}

function escapedExactRegex(value: string): RegExp {
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped}$`, 'i');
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

function resolveDepartmentManager(
  users: Array<{
    uid: string;
    name: string;
    role: string;
    title: string;
    department: string;
    unit: string;
  }>,
  chosenDepartment: string,
  targetUnit: string
) {
  const deptLower = chosenDepartment.trim().toLowerCase();
  const matchingDeptManagers = users.filter((u) => {
    const uDept = u.department.trim().toLowerCase();
    return uDept === deptLower && isDepartmentManagerRole(u.role);
  });

  const matchingDeptHeadUnit = matchingDeptManagers.find(
    (u) => matchesUnit(u.unit, targetUnit) || u.unit === 'All Units'
  );
  if (matchingDeptHeadUnit) return matchingDeptHeadUnit;
  if (matchingDeptManagers.length > 0) return matchingDeptManagers[0];

  // Next fallback: any manager/admin matching the department name even if stored with HEAD_MECHANIC_MANAGER / ADMIN / etc.
  const deptManagerFallback = users.find(
    (u) => u.department.trim().toLowerCase() === deptLower && isManagerCandidate(u.role)
  );
  if (deptManagerFallback) return deptManagerFallback;

  // Next fallback: if user is in that exact department with unit match
  const deptAnyStaff = users.find(
    (u) =>
      u.department.trim().toLowerCase() === deptLower &&
      (matchesUnit(u.unit, targetUnit) || u.unit === 'All Units')
  );
  if (deptAnyStaff) return deptAnyStaff;

  // Next fallback: trade-aligned supervisor/manager for EDP or Electrical Utilities
  if (deptLower === 'edp') {
    const edpMgr = users.find((u) => normalizeRole(u.role) === 'EDP_MANAGER');
    if (edpMgr) return edpMgr;
  }
  if (deptLower.includes('electrical')) {
    const elecMgr = users.find((u) => normalizeRole(u.role) === 'SENIOR_ELECTRICIAN');
    if (elecMgr) return elecMgr;
  }

  // Final fallback: Overall Admin / Head Mechanic Manager
  const adminMgr = users.find((u) =>
    ['HEAD_MECHANIC_MANAGER', 'ASSET_MANAGER', 'ADMIN'].includes(normalizeRole(u.role))
  );
  return adminMgr || null;
}

export async function GET(req: Request) {
  try {
    const db = await getDatabase(req);

    const [machines, deptDocs, rawUsers] = await Promise.all([
      db
        .collection<Machine>('machines')
        .find(
          {},
          {
            projection: {
              _id: 0,
              id: 1,
              name: 1,
              brand: 1,
              model: 1,
              category: 1,
              type: 1,
              typeName: 1,
              unit: 1,
              zone: 1,
              area: 1,
              currentLine: 1,
              stationNo: 1,
              department: 1,
              status: 1,
            },
          }
        )
        .toArray(),
      db
        .collection<PublicDepartmentDoc>('departments')
        .find({}, { projection: { _id: 0, id: 1, name: 1, description: 1 } })
        .toArray(),
      db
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
        .toArray(),
    ]);

    const managers = rawUsers
      .filter((u) => isManagerCandidate(String(u.role || '')))
      .map((u) => ({
        uid: String(u.uid || ''),
        name: String(u.name || 'Department Manager'),
        role: String(normalizeRole(String(u.role || 'MANAGER'))),
        title: String(u.title || 'Department Manager'),
        department: String(u.department || '').trim(),
        unit: String(u.unit || 'All Units'),
      }));

    // Build unified department options from configured Departments + user/manager departments
    const deptSet = new Map<string, { name: string; description?: string }>();
    const addDept = (raw?: unknown, desc?: unknown) => {
      const name = typeof raw === 'string' ? raw.trim() : '';
      if (!name || name.toLowerCase() === 'factory floor') return;
      const key = name.toLowerCase();
      if (!deptSet.has(key)) {
        deptSet.set(key, {
          name,
          description: typeof desc === 'string' ? desc.trim() : undefined,
        });
      }
    };

    deptDocs.forEach((d) => addDept(d.name, d.description));
    managers.forEach((m) => addDept(m.department));
    rawUsers.forEach((u) => addDept(u.department));

    return NextResponse.json({
      success: true,
      company: db.companyName,
      companySlug: db.tenant,
      machines,
      departments: Array.from(deptSet.values()),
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
      throw new TenantError('Fault / complaint title is required', 400, 'INVALID_COMPLAINT');
    }

    const department = String(body.department || '').trim();
    if (!department) {
      throw new TenantError('Please select a target department', 400, 'INVALID_DEPARTMENT');
    }

    const rawUrgency =
      body.urgency === undefined ? 'CRITICAL' : String(body.urgency).trim().toUpperCase();
    if (rawUrgency !== 'CRITICAL' && rawUrgency !== 'WARNING') {
      throw new TenantError('Urgency must be CRITICAL or WARNING', 400, 'INVALID_URGENCY');
    }
    const urgency = rawUrgency as 'CRITICAL' | 'WARNING';

    const requestedMachineId = String(body.machineId || '').trim();
    const customAssetLabel = String(body.customAssetId || '').trim();
    const selectedLocation = String(body.location || '').trim();
    const selectedCategory = String(body.category || '').trim().toUpperCase();
    const notes = String(body.notes || 'Raised via Common Complaint QR portal.').trim();
    const reportedBy = String(
      body.reportedBy || db.sessionUser?.name || 'Floor Reporter (Common QR)'
    ).trim();

    let machine: Machine | null = null;
    if (requestedMachineId && requestedMachineId !== 'GENERAL') {
      machine = await db
        .collection<Machine>('machines')
        .findOne(
          { id: { $regex: escapedExactRegex(requestedMachineId) } },
          { projection: { _id: 0 } }
        );
      if (!machine) {
        throw new TenantError('Selected asset was not found', 404, 'MACHINE_NOT_FOUND');
      }
    }

    const resolvedUnit = machine?.unit || selectedLocation || 'UNIT - 1';
    const resolvedLine =
      machine?.currentLine || machine?.area || machine?.zone || selectedLocation || department;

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
          },
        }
      )
      .toArray();

    const activeUsers = rawUsers.map((u) => ({
      uid: String(u.uid || ''),
      name: String(u.name || 'Department Manager'),
      role: String(u.role || 'STAFF'),
      title: String(u.title || 'Department Manager'),
      department: String(u.department || ''),
      unit: String(u.unit || 'All Units'),
    }));

    const matchedManager = resolveDepartmentManager(activeUsers, department, resolvedUnit);
    const managerName = matchedManager?.name || null;

    const nowIso = new Date().toISOString();
    const ticketId = `WO-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const machineIdValue = machine?.id || customAssetLabel || 'GENERAL-ASSET';
    const machineCategoryValue = (machine?.category ||
      (selectedCategory && selectedCategory !== 'ALL' ? selectedCategory : 'MACHINE')) as Machine['category'];

    const ticket: RepairTicket = {
      id: ticketId,
      machineId: machineIdValue,
      machineType: machine?.typeName || machine?.type || normalizeMainAssetCategory(machineCategoryValue),
      assetCategory: machineCategoryValue,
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

    const writes: Promise<unknown>[] = [
      db.collection('repair_tickets').insertOne({
        ...ticket,
        company: db.companyName,
        companySlug: db.tenant,
      }),
      db.collection('notifications').insertOne({
        id: `NOTIF-COMP-${ticketId}`,
        type: urgency === 'CRITICAL' ? 'CRITICAL_BREAKDOWN' : 'GENERAL',
        title: `Complaint (${department}): ${machineIdValue}`,
        message: `${faultCategory}${resolvedLine ? ` • ${resolvedLine}` : ''}${managerName ? ` • Routed to ${managerName}` : ''}`,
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
          machineId: machineIdValue,
          department,
          managerName,
          url: machine?.id
            ? `/${db.tenant}/scan/${encodeURIComponent(machine.id)}?tab=report`
            : `/${db.tenant}/dashboard/messages`,
        },
      }),
    ];

    if (machine) {
      writes.push(
        db.collection('machines').updateOne(
          { id: machine.id },
          { $set: { status: 'BREAKDOWN' as MachineStatus, updatedAt: nowIso } }
        )
      );
    }

    await Promise.all(writes);

    if (machine && managerName) {
      await ensureMechanicCallLoopForTicket(db, ticket, machine).catch((callErr) => {
        console.warn('[Common Complaint] Mechanic call loop warning:', (callErr as Error)?.message || callErr);
      });
    }

    await sendTelegramAlert({
      companySlug: db.tenant,
      category: 'BREAKDOWN',
      ticketId: ticket.id,
      title: `[${department}] ${ticket.faultCategory}`,
      unit: ticket.unit || 'UNIT - 1',
      machineId: machineIdValue,
      machineName: machine?.model || machine?.name || ticket.machineType,
      line: ticket.line,
      zone: machine?.zone || machine?.area || department,
      issue: ticket.faultDetails,
      severity: ticket.urgency === 'CRITICAL' ? 'CRITICAL' : 'HIGH',
      assignedTo: managerName || `${department} Manager`,
      timestamp: nowIso,
    }).catch(() => {});

    if (machine) {
      after(async () => {
        await notifyBreakdownPush({
          db,
          companySlug: db.tenant,
          companyName: db.companyName,
          ticket,
          machine,
        });
      });
    }

    return NextResponse.json({
      success: true,
      ticketId,
      ticket,
      department,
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
