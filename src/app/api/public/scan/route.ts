import { NextResponse } from 'next/server';
import { getDatabase, TenantError } from '@/lib/mongodb';
import { Machine, PPMSchedule, RepairTicket, FloorLine, MachineStatus } from '@/types/cmms';
import { normalizeRole } from '@/lib/constants/roles';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const TECHNICAL_ROLES = new Set([
  'MECHANIC',
  'SERVICE_MECHANIC',
  'ELECTRICIAN',
  'SENIOR_MECHANIC',
  'SENIOR_ELECTRICIAN',
]);

function escapedExactRegex(value: string): RegExp {
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped}$`, 'i');
}

/**
 * Public QR Scan GET endpoint accessible by any role or guest without permission errors.
 * GET /api/public/scan?id=MC-01&company=esstee
 */
export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const machineId = (url.searchParams.get('id') || '').trim();
    if (!machineId) {
      return NextResponse.json({ success: false, error: 'Machine ID is required' }, { status: 400 });
    }

    const db = await getDatabase(req);
    const idRegex = escapedExactRegex(machineId);
    const machine = await db.collection<Machine>('machines').findOne({ id: { $regex: idRegex } });

    if (!machine) {
      return NextResponse.json({ success: false, error: 'Machine not found' }, { status: 404 });
    }

    const { _id, ...cleanMachine } = machine as Machine & { _id?: unknown };

    const [ppms, repairCount, rawUsers] = await Promise.all([
      db
        .collection<PPMSchedule>('ppm_schedules')
        .find({ machineId: { $regex: idRegex } })
        .toArray(),
      db
        .collection<RepairTicket>('repair_tickets')
        .countDocuments({ machineId: { $regex: idRegex } }),
      db.collection('users').find({ status: { $ne: 'INACTIVE' } }).toArray(),
    ]);

    const cleanPpms = ppms.map(({ _id: _pid, ...p }: PPMSchedule & { _id?: unknown }) => p);
    const technicians = rawUsers
      .filter((u: any) => TECHNICAL_ROLES.has(normalizeRole(u.role)))
      .map((u: any) => ({
        uid: String(u.uid || u._id || ''),
        name: String(u.name || 'Technician'),
        role: String(u.role || 'MECHANIC'),
        unit: String(u.unit || 'All Units'),
        employeeId: String(u.employeeId || ''),
      }));

    return NextResponse.json({
      success: true,
      company: db.companyName,
      companySlug: db.tenant,
      machine: cleanMachine,
      ppmSchedules: cleanPpms,
      technicians,
      repairCount,
    });
  } catch (err: unknown) {
    if (err instanceof TenantError) {
      return NextResponse.json({ success: false, error: err.message, code: err.code }, { status: err.statusCode });
    }
    console.error('Public scan API GET error:', err);
    return NextResponse.json({ success: false, error: 'Unable to load machine QR record' }, { status: 500 });
  }
}

/**
 * Public QR Scan POST endpoint for breakdown reporting, line relocation, PPM completion, and unit relocation requests.
 * POST /api/public/scan?company=esstee&id=MC-01
 */
export async function POST(req: Request) {
  try {
    const body = await req.json();
    const url = new URL(req.url);
    const machineId = String(body.machineId || url.searchParams.get('id') || '').trim();
    if (!machineId) {
      return NextResponse.json({ success: false, error: 'Machine ID is required' }, { status: 400 });
    }

    const db = await getDatabase(req);
    const idRegex = escapedExactRegex(machineId);
    const machine = await db.collection<Machine>('machines').findOne({ id: { $regex: idRegex } });

    if (!machine) {
      return NextResponse.json({ success: false, error: 'Machine not found' }, { status: 404 });
    }

    const action = String(body.action || (body.targetLine ? 'relocate' : 'breakdown')).trim();
    const nowIso = new Date().toISOString();

    // 1. Breakdown call booking
    if (action === 'breakdown') {
      const ticketId = `WO-${Date.now().toString().slice(-5)}`;
      const ticket: RepairTicket = {
        id: ticketId,
        machineId: machine.id,
        machineType: machine.typeName || machine.type || 'Machinery',
        assetCategory: machine.category,
        line: machine.currentLine || 'Line 01',
        unit: machine.unit || 'UNIT - 1',
        reportedAt: nowIso,
        reportedBy: String(body.reportedBy || 'Floor Operator (QR Scan)').trim(),
        faultCategory: String(body.faultCategory || 'Mechanical Fault').trim(),
        faultDetails: String(body.notes || 'Logged via QR sticker scan on production floor.').trim(),
        urgency: body.urgency === 'WARNING' ? 'WARNING' : 'CRITICAL',
        status: body.attendedBy ? 'ASSIGNED' : 'PENDING',
        attendedBy: body.attendedBy ? String(body.attendedBy).trim() : null,
        assignedBy: body.reportedBy ? String(body.reportedBy).trim() : 'Floor QR Scan',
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
          { $set: { status: 'BREAKDOWN' as MachineStatus } }
        ),
      ]);

      return NextResponse.json({ success: true, ticketId, companySlug: db.tenant });
    }

    // 2. Preventive Maintenance (PPM) completion
    if (action === 'ppm') {
      const performedBy = String(body.performedBy || 'Floor Technician').trim();
      const notes = String(body.notes || 'Completed via QR scan checklist').trim();
      const task = String(body.task || 'Preventive Maintenance & Inspection').trim();
      const frequency = (body.frequency || 'Monthly') as PPMSchedule['frequency'];
      const intervalDays = frequency === 'Weekly' ? 7 : frequency === '6-Month' ? 180 : 30;
      const nextDueDate = new Date();
      nextDueDate.setDate(nextDueDate.getDate() + intervalDays);

      const scheduleId = String(body.scheduleId || `PPM-QR-${Date.now().toString().slice(-6)}`).trim();
      const todayKey = nowIso.slice(0, 10);

      await db.collection('ppm_schedules').updateOne(
        { id: scheduleId },
        {
          $set: {
            id: scheduleId,
            machineId: machine.id,
            unit: machine.unit || 'UNIT - 1',
            task,
            intervalDays,
            frequency,
            lastServiced: todayKey,
            nextDue: nextDueDate.toISOString().slice(0, 10),
            status: 'COMPLETED',
            assignedTo: performedBy,
            completedAt: nowIso,
            actualDurationMinutes: 30,
            technicianNotes: notes,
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
        reportedAt: nowIso,
        reportedBy: performedBy,
        faultCategory: 'Preventive Overhaul',
        faultDetails: task,
        urgency: 'WARNING',
        status: 'COMPLETED',
        attendedBy: performedBy,
        resolvedAt: nowIso,
        downtimeMinutes: 30,
        actionTaken: notes,
        partsUsed: [],
      };

      await db.collection('repair_tickets').insertOne({
        ...historyTicket,
        company: db.companyName,
        companySlug: db.tenant,
      });

      return NextResponse.json({ success: true, scheduleId, companySlug: db.tenant });
    }

    // 3. Unit relocation approval request
    if (action === 'unit-relocation-request') {
      const requestId = `REL-${Date.now().toString().slice(-5)}`;
      const targetUnit = String(body.targetUnit || 'UNIT-2').trim();
      const reason = String(body.reason || 'Cross-unit production balancing').trim();
      const requestedBy = String(body.requestedBy || db.sessionUser?.name || 'Floor QR Scan').trim();

      const requestDoc = {
        id: requestId,
        machineId: machine.id,
        machineLabel: `${machine.brand || ''} ${machine.model || ''}`.trim() || machine.id,
        fromUnit: machine.unit || 'UNIT - 1',
        fromLine: String(machine.currentLine || 'Line 01'),
        fromStation: machine.stationNo || 'Station 01',
        toUnit: targetUnit,
        toLine: 'Line 01',
        toStation: machine.stationNo || 'Station 01',
        reason,
        requestedBy,
        requestedAt: nowIso,
        status: 'PENDING_APPROVAL',
        company: db.companyName,
        companySlug: db.tenant,
      };

      await db.collection('unit_relocation_requests').insertOne(requestDoc);
      return NextResponse.json({ success: true, requestId, companySlug: db.tenant });
    }

    // 4. Line relocation (immediate line/station change)
    if (action === 'relocate') {
      const targetLine = String(body.targetLine || machine.currentLine || 'Line 01') as FloorLine;
      const station = String(body.station || machine.stationNo || 'Station 01').trim();
      const reason = String(body.reason || 'Line rebalancing via QR').trim();
      const movedBy = String(body.movedBy || 'Floor Staff').trim();
      const newStatus: MachineStatus =
        targetLine === 'Buffer Workshop' ? 'BUFFER' : targetLine === 'Scrap Bay' ? 'SCRAP' : 'ACTIVE';

      const moveRecord = {
        fromLine: machine.currentLine,
        fromStation: machine.stationNo || 'Station 01',
        toLine: targetLine,
        toStation: station,
        movedAt: nowIso,
        movedBy,
        reason,
      };

      await db.collection('machines').updateOne(
        { id: machine.id },
        {
          $set: {
            currentLine: targetLine,
            area: targetLine,
            department: String(targetLine).includes('Line') ? 'Sewing Floor' : targetLine,
            stationNo: station,
            status: newStatus,
            previousLine: machine.currentLine,
            previousStation: machine.stationNo || 'Station 01',
            lastMovedAt: nowIso,
            lastMovedReason: reason,
            lastMovedBy: movedBy,
            relocationHistory: [moveRecord, ...(Array.isArray(machine.relocationHistory) ? machine.relocationHistory : [])],
          },
        }
      );

      await db.collection('repair_tickets').insertOne({
        id: `HIST-${Date.now().toString().slice(-4)}`,
        machineId: machine.id,
        machineType: machine.typeName || machine.type || 'Machinery',
        line: targetLine,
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

      return NextResponse.json({ success: true, companySlug: db.tenant });
    }

    return NextResponse.json({ success: false, error: 'Unsupported scan action' }, { status: 400 });
  } catch (err: unknown) {
    if (err instanceof TenantError) {
      return NextResponse.json({ success: false, error: err.message, code: err.code }, { status: err.statusCode });
    }
    console.error('Public scan API POST error:', err);
    return NextResponse.json({ success: false, error: 'Unable to submit QR scan action' }, { status: 500 });
  }
}
