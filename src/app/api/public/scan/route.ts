import crypto from 'crypto';
import { NextResponse, after } from 'next/server';
import { getDatabase, TenantError } from '@/lib/mongodb';
import { Machine, PPMSchedule, RepairTicket, FloorLine, MachineStatus } from '@/types/cmms';
import { isTechnicalRole } from '@/lib/constants/roles';
import { FACTORY_UNITS, matchesUnit } from '@/lib/constants/units';
import { sendTelegramAlert } from '@/lib/services/telegramService';
import { notifyBreakdownPush, notifyUnitRelocationPush } from '@/lib/services/pushNotificationService';
import { ensureMechanicCallLoopForTicket } from '@/lib/services/mechanicCallService';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const COMPANY_SLUG_REGEX = /^[a-z0-9_-]{1,80}$/i;

const ALLOWED_RELOCATION_LINES = new Set<string>([
  'Line 01',
  'Line 02',
  'Line 03',
  'Line 04',
  'Line 05',
  'Line 06',
  'Line 07',
  'Line 08',
  'Buffer Workshop',
]);

interface ScanUserDoc {
  uid?: unknown;
  _id?: unknown;
  name?: unknown;
  role?: unknown;
  unit?: unknown;
  employeeId?: unknown;
  status?: unknown;
}

function escapedExactRegex(value: string): RegExp {
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped}$`, 'i');
}

function validateCompanyParam(url: URL): string | null {
  const raw = url.searchParams.get('company');
  if (raw === null) return null;
  const trimmed = raw.trim().toLowerCase();
  if (!COMPANY_SLUG_REGEX.test(trimmed)) {
    throw new TenantError('Invalid company workspace identifier', 400, 'INVALID_COMPANY');
  }
  return trimmed;
}

async function resolveScanMachine(req: Request, machineIdRaw: string) {
  const url = new URL(req.url);
  validateCompanyParam(url);

  const machineId = machineIdRaw.trim();
  if (!machineId) {
    throw new TenantError('Machine ID is required', 400, 'MACHINE_ID_REQUIRED');
  }

  const db = await getDatabase(req);
  if (!COMPANY_SLUG_REGEX.test(db.tenant)) {
    throw new TenantError('Invalid company workspace identifier', 400, 'INVALID_COMPANY');
  }

  const idRegex = escapedExactRegex(machineId);
  const machine = await db
    .collection<Machine>('machines')
    .findOne({ id: { $regex: idRegex } }, { projection: { _id: 0 } });

  if (!machine) {
    throw new TenantError('Machine not found', 404, 'MACHINE_NOT_FOUND');
  }

  return { db, machine, idRegex };
}

async function reportBreakdown(
  db: Awaited<ReturnType<typeof getDatabase>>,
  machine: Machine,
  body: Record<string, unknown>,
  nowIso: string
) {
  const faultCategory = String(body.faultCategory || body.fault || '').trim();
  if (!faultCategory) {
    throw new TenantError('Fault category is required', 400, 'INVALID_BREAKDOWN');
  }

  const rawUrgency = body.urgency === undefined ? 'CRITICAL' : String(body.urgency).trim().toUpperCase();
  if (rawUrgency !== 'CRITICAL' && rawUrgency !== 'WARNING') {
    throw new TenantError('Urgency must be CRITICAL or WARNING', 400, 'INVALID_URGENCY');
  }
  const urgency = rawUrgency as 'CRITICAL' | 'WARNING';

  const notes = String(body.notes || 'Logged via QR sticker scan on production floor.').trim();
  const requestedAssignee = typeof body.attendedBy === 'string' ? body.attendedBy.trim() : '';

  let verifiedAssignee: string | null = null;
  if (requestedAssignee) {
    const matchedTech = (await db.collection('users').findOne(
      {
        name: { $regex: escapedExactRegex(requestedAssignee) },
        status: { $ne: 'INACTIVE' },
      },
      { projection: { name: 1, role: 1 } }
    )) as ScanUserDoc | null;

    if (!matchedTech || !isTechnicalRole(String(matchedTech.role || ''))) {
      throw new TenantError('Selected technician is not active or recognized', 400, 'INVALID_TECHNICIAN');
    }
    verifiedAssignee = String(matchedTech.name || requestedAssignee).trim();
  }

  const reportedBy = String(body.reportedBy || db.sessionUser?.name || 'Floor Operator (QR Scan)').trim();
  const ticketId = `WO-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

  const ticket: RepairTicket = {
    id: ticketId,
    machineId: machine.id,
    machineType: machine.typeName || machine.type || 'Machinery',
    assetCategory: machine.category,
    line: machine.currentLine || 'Line 01',
    unit: machine.unit || 'UNIT - 1',
    reportedAt: nowIso,
    reportedBy,
    faultCategory,
    faultDetails: notes,
    urgency,
    status: verifiedAssignee ? 'ASSIGNED' : 'PENDING',
    attendedBy: verifiedAssignee,
    assignedBy: verifiedAssignee ? reportedBy : 'Floor QR Scan',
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
    db.collection('machines').updateOne(
      { id: machine.id },
      { $set: { status: 'BREAKDOWN' as MachineStatus, updatedAt: nowIso } }
    ),
  ]);

  if (verifiedAssignee) {
    await ensureMechanicCallLoopForTicket(db, ticket, machine).catch((callErr) => {
      console.warn('[Public Scan] Mechanic call loop init warning:', (callErr as Error)?.message || callErr);
    });
  }

  await sendTelegramAlert({
    companySlug: db.tenant,
    category: 'BREAKDOWN',
    ticketId: ticket.id,
    title: ticket.faultCategory,
    unit: ticket.unit || 'UNIT - 1',
    machineId: machine.id,
    machineName: machine.model || machine.name || ticket.machineType,
    line: ticket.line,
    zone: machine.zone || machine.area || 'Sewing Floor',
    issue: ticket.faultDetails,
    severity: ticket.urgency === 'CRITICAL' ? 'CRITICAL' : 'HIGH',
    assignedTo: verifiedAssignee || undefined,
    timestamp: nowIso,
  }).catch(() => {});

  after(async () => {
    await notifyBreakdownPush({
      db,
      companySlug: db.tenant,
      companyName: db.companyName,
      ticket,
      machine,
    });
  });

  return { ticketId, ticket, companySlug: db.tenant };
}

async function recordPreventiveMaintenance(
  db: Awaited<ReturnType<typeof getDatabase>>,
  machine: Machine,
  body: Record<string, unknown>,
  nowIso: string
) {
  const performedBy = String(body.performedBy || db.sessionUser?.name || 'Floor Technician').trim();
  const notes = String(body.notes || 'Completed via QR scan checklist').trim();
  const requestedId = typeof body.scheduleId === 'string' ? body.scheduleId.trim() : '';

  const existingSchedule = requestedId
    ? await db.collection<PPMSchedule>('ppm_schedules').findOne({ id: requestedId }, { projection: { _id: 0 } })
    : await db.collection<PPMSchedule>('ppm_schedules').findOne(
        {
          machineId: { $regex: escapedExactRegex(machine.id) },
          status: { $ne: 'COMPLETED' },
        },
        { projection: { _id: 0 } }
      );

  const frequency = (body.frequency || existingSchedule?.frequency || 'Monthly') as PPMSchedule['frequency'];
  const intervalDays =
    existingSchedule?.intervalDays ||
    (frequency === 'Weekly' ? 7 : frequency === '6-Month' ? 180 : 30);
  const task = String(body.task || existingSchedule?.task || 'Preventive Maintenance & Inspection').trim();

  const nextDueDate = new Date();
  nextDueDate.setDate(nextDueDate.getDate() + intervalDays);

  const scheduleId =
    existingSchedule?.id ||
    requestedId ||
    `PPM-${machine.id}-${Date.now().toString().slice(-6)}`;
  const todayKey = nowIso.slice(0, 10);
  const durationMinutes =
    typeof body.durationMinutes === 'number' && Number.isFinite(body.durationMinutes) && body.durationMinutes > 0
      ? Math.round(body.durationMinutes)
      : existingSchedule?.startedAt
      ? Math.max(1, Math.round((Date.now() - new Date(existingSchedule.startedAt).getTime()) / 60000))
      : 30;

  await db.collection('ppm_schedules').updateOne(
    { id: scheduleId },
    {
      $set: {
        id: scheduleId,
        machineId: machine.id,
        unit: machine.unit || existingSchedule?.unit || 'UNIT - 1',
        task,
        intervalDays,
        frequency,
        lastServiced: todayKey,
        nextDue: nextDueDate.toISOString().slice(0, 10),
        status: 'COMPLETED',
        assignedTo: performedBy,
        completedAt: nowIso,
        actualDurationMinutes: durationMinutes,
        technicianNotes: notes,
        ...(typeof body.proofImage === 'string' && body.proofImage ? { completionProofImage: body.proofImage } : {}),
        company: db.companyName,
        companySlug: db.tenant,
      },
    },
    { upsert: true }
  );

  const historyTicket: RepairTicket = {
    id: `HIST-${Date.now().toString().slice(-4)}`,
    machineId: machine.id,
    machineType: machine.typeName || machine.type || 'Machinery',
    line: machine.currentLine || 'Floor Maintenance',
    unit: machine.unit || 'UNIT - 1',
    reportedAt: existingSchedule?.startedAt || nowIso,
    reportedBy: existingSchedule?.assignedBy || performedBy,
    faultCategory: 'Preventive Overhaul',
    faultDetails: task,
    urgency: 'WARNING',
    status: 'COMPLETED',
    attendedBy: performedBy,
    resolvedAt: nowIso,
    downtimeMinutes: durationMinutes,
    actionTaken: notes,
    partsUsed: [],
  };

  await db.collection('repair_tickets').insertOne({
    ...historyTicket,
    company: db.companyName,
    companySlug: db.tenant,
  });

  return { scheduleId, companySlug: db.tenant };
}

async function requestUnitRelocation(
  db: Awaited<ReturnType<typeof getDatabase>>,
  machine: Machine,
  body: Record<string, unknown>,
  nowIso: string
) {
  const targetUnit = String(body.targetUnit || '').trim();
  if (!targetUnit) {
    throw new TenantError('Destination unit is required', 400, 'TARGET_UNIT_REQUIRED');
  }

  const [machineUnits, userUnits] = await Promise.all([
    db.collection('machines').distinct('unit'),
    db.collection('users').distinct('unit'),
  ]);

  const knownUnits = [
    ...FACTORY_UNITS.map((u) => u.id).filter((id) => id !== 'All Units'),
    ...machineUnits.map((u) => String(u || '').trim()),
    ...userUnits.map((u) => String(u || '').trim()),
  ].filter((u) => u && u !== 'All Units' && u !== 'ALL');

  const matchedUnit = knownUnits.find((u) => matchesUnit(u, targetUnit));
  if (!matchedUnit) {
    throw new TenantError(`Unknown target unit "${targetUnit}"`, 400, 'INVALID_TARGET_UNIT');
  }

  if (machine.unit && matchesUnit(machine.unit, matchedUnit)) {
    throw new TenantError('Destination unit must differ from current machine unit', 400, 'SAME_UNIT');
  }

  const existingPending = await db.collection('unit_relocation_requests').findOne({
    machineId: machine.id,
    status: { $in: ['PENDING', 'PENDING_APPROVAL'] },
  });
  if (existingPending) {
    throw new TenantError(
      'A unit relocation request is already pending for this machine',
      409,
      'DUPLICATE_RELOCATION_REQUEST'
    );
  }

  const requestId = `UNIT-MOVE-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const reason = String(body.reason || 'Cross-unit production balancing').trim();
  const requestedBy = String(body.requestedBy || db.sessionUser?.name || 'Floor QR Scan').trim();

  const requestDoc = {
    id: requestId,
    machineId: machine.id,
    machineLabel: `${machine.brand || ''} ${machine.model || ''}`.trim() || machine.id,
    fromUnit: machine.unit || 'UNIT - 1',
    fromLine: String(machine.currentLine || 'Line 01'),
    fromStation: machine.stationNo || 'Station 01',
    toUnit: matchedUnit,
    toLine: 'Line 01',
    toStation: machine.stationNo || 'Station 01',
    reason,
    requestedBy,
    requestedAt: nowIso,
    status: 'PENDING',
    machineLastMovedAt: machine.lastMovedAt ?? null,
    company: db.companyName,
    companySlug: db.tenant,
  };

  await db.collection('unit_relocation_requests').insertOne(requestDoc);

  after(async () => {
    await notifyUnitRelocationPush({
      db,
      companySlug: db.tenant,
      companyName: db.companyName,
      requestDoc,
    });
  });

  return { requestId, request: requestDoc, companySlug: db.tenant };
}

async function relocateLine(
  db: Awaited<ReturnType<typeof getDatabase>>,
  machine: Machine,
  body: Record<string, unknown>,
  nowIso: string
) {
  const targetLine = String(body.targetLine || machine.currentLine || '').trim();
  if (!ALLOWED_RELOCATION_LINES.has(targetLine)) {
    throw new TenantError(
      'Target line must be Line 01 through Line 08 or Buffer Workshop',
      400,
      'INVALID_TARGET_LINE'
    );
  }

  const station = String(body.station || machine.stationNo || 'Station 01').trim() || 'Station 01';
  const reason = String(body.reason || 'Line rebalancing via QR').trim();
  const movedBy = String(body.movedBy || db.sessionUser?.name || 'Floor Staff').trim();
  const newStatus: MachineStatus = targetLine === 'Buffer Workshop' ? 'BUFFER' : 'ACTIVE';

  const moveRecord = {
    fromLine: machine.currentLine,
    fromStation: machine.stationNo || 'Station 01',
    toLine: targetLine as FloorLine,
    toStation: station,
    movedAt: nowIso,
    movedBy,
    reason,
  };

  const concurrencyFilter: Record<string, unknown> = {
    id: machine.id,
    currentLine: machine.currentLine ?? null,
    stationNo: machine.stationNo ?? null,
    ...(machine.lastMovedAt
      ? { lastMovedAt: machine.lastMovedAt }
      : { $or: [{ lastMovedAt: { $exists: false } }, { lastMovedAt: null }] }),
  };

  const updateRes = await db.collection('machines').findOneAndUpdate(
    concurrencyFilter,
    {
      $set: {
        currentLine: targetLine as FloorLine,
        area: targetLine,
        department: targetLine.startsWith('Line') ? 'Sewing Floor' : targetLine,
        stationNo: station,
        status: newStatus,
        previousLine: machine.currentLine,
        previousStation: machine.stationNo || 'Station 01',
        lastMovedAt: nowIso,
        lastMovedReason: reason,
        lastMovedBy: movedBy,
      },
      $push: {
        relocationHistory: {
          $each: [moveRecord],
          $position: 0,
        },
      } as never,
    },
    { returnDocument: 'after', projection: { _id: 0 } }
  );

  if (!updateRes) {
    throw new TenantError(
      'Machine location was modified concurrently. Please refresh and retry.',
      409,
      'STALE_MACHINE_STATE'
    );
  }

  await db.collection('repair_tickets').insertOne({
    id: `HIST-${Date.now().toString().slice(-4)}`,
    machineId: machine.id,
    machineType: machine.typeName || machine.type || 'Machinery',
    line: targetLine as FloorLine,
    unit: machine.unit || 'UNIT - 1',
    reportedAt: nowIso,
    reportedBy: movedBy,
    faultCategory: 'Line Rebalancing',
    faultDetails: `Relocated from ${machine.currentLine} (${machine.stationNo || 'Station'}) to ${targetLine} (${station}). Reason: ${reason}`,
    urgency: 'WARNING',
    status: 'COMPLETED',
    attendedBy: movedBy,
    resolvedAt: nowIso,
    downtimeMinutes: 15,
    actionTaken: `Transferred machine from ${machine.currentLine} to ${targetLine} (${station}).`,
    partsUsed: [],
    company: db.companyName,
    companySlug: db.tenant,
  });

  return { machine: updateRes, companySlug: db.tenant };
}

/**
 * Public QR Scan GET endpoint accessible by any role or guest without permission errors.
 * GET /api/public/scan?id=MC-01&company=esstee
 */
export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const { db, machine, idRegex } = await resolveScanMachine(req, url.searchParams.get('id') || '');

    const [ppms, latestTickets, repairCount, rawUsers, pendingRelocation] = await Promise.all([
      db
        .collection<PPMSchedule>('ppm_schedules')
        .find({ machineId: { $regex: idRegex } }, { projection: { _id: 0 } })
        .sort({ status: 1, nextDue: 1 })
        .toArray(),
      db
        .collection<RepairTicket>('repair_tickets')
        .find({ machineId: { $regex: idRegex } }, { projection: { _id: 0 } })
        .sort({ reportedAt: -1, _id: -1 })
        .limit(1)
        .toArray(),
      db.collection<RepairTicket>('repair_tickets').countDocuments({ machineId: { $regex: idRegex } }),
      db
        .collection('users')
        .find(
          { status: { $ne: 'INACTIVE' } },
          { projection: { _id: 0, uid: 1, name: 1, role: 1, unit: 1, employeeId: 1 } }
        )
        .toArray(),
      db
        .collection('unit_relocation_requests')
        .findOne(
          { machineId: { $regex: idRegex }, status: { $in: ['PENDING', 'PENDING_APPROVAL'] } },
          { projection: { _id: 0 } }
        ),
    ]);

    const technicians = (rawUsers as ScanUserDoc[])
      .filter((u) => isTechnicalRole(String(u.role || '')))
      .map((u) => ({
        uid: String(u.uid || ''),
        name: String(u.name || 'Technician'),
        role: String(u.role || 'MECHANIC'),
        unit: String(u.unit || 'All Units'),
        employeeId: String(u.employeeId || ''),
      }));

    return NextResponse.json({
      success: true,
      company: db.companyName,
      companySlug: db.tenant,
      machine,
      latestTicket: latestTickets[0] || null,
      ppmSchedules: ppms,
      technicians,
      pendingUnitRelocation: pendingRelocation || null,
      repairCount,
    });
  } catch (err: unknown) {
    if (err instanceof TenantError) {
      return NextResponse.json(
        { success: false, error: err.message, code: err.code },
        { status: err.statusCode }
      );
    }
    console.error('Public scan API GET error:', err);
    return NextResponse.json(
      { success: false, error: 'Unable to load machine QR record' },
      { status: 500 }
    );
  }
}

/**
 * Public QR Scan POST endpoint for breakdown reporting, line relocation, PPM completion, and unit relocation requests.
 * POST /api/public/scan?company=esstee&id=MC-01
 */
export async function POST(req: Request) {
  try {
    let body: Record<string, unknown>;
    try {
      const parsed = await req.json();
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return NextResponse.json({ success: false, error: 'Invalid JSON request body' }, { status: 400 });
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return NextResponse.json({ success: false, error: 'Invalid JSON payload' }, { status: 400 });
    }

    const url = new URL(req.url);
    const machineId = String(body.machineId || url.searchParams.get('id') || '').trim();
    const { db, machine } = await resolveScanMachine(req, machineId);

    const action = typeof body.action === 'string' ? body.action.trim() : '';
    const nowIso = new Date().toISOString();

    if (action === 'breakdown') {
      const result = await reportBreakdown(db, machine, body, nowIso);
      return NextResponse.json({ success: true, ...result });
    }

    if (action === 'ppm') {
      const result = await recordPreventiveMaintenance(db, machine, body, nowIso);
      return NextResponse.json({ success: true, ...result });
    }

    if (action === 'unit-relocation-request') {
      const result = await requestUnitRelocation(db, machine, body, nowIso);
      return NextResponse.json({ success: true, ...result });
    }

    if (!action || action === 'relocate') {
      const result = await relocateLine(db, machine, body, nowIso);
      return NextResponse.json({ success: true, ...result });
    }

    return NextResponse.json({ success: false, error: 'Unsupported scan action' }, { status: 400 });
  } catch (err: unknown) {
    if (err instanceof TenantError) {
      return NextResponse.json(
        { success: false, error: err.message, code: err.code },
        { status: err.statusCode }
      );
    }
    console.error('Public scan API POST error:', err);
    return NextResponse.json(
      { success: false, error: 'Unable to submit QR scan action' },
      { status: 500 }
    );
  }
}
