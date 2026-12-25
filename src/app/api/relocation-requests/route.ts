import { NextResponse, after } from 'next/server';
import { getDatabase, TenantError } from '@/lib/mongodb';
import type { FloorLine, Machine, MachineStatus } from '@/types/cmms';
import { canAccessRoute } from '@/lib/constants/roles';
import { isUserAdmin } from '@/lib/constants/units';
import {
  createUnitRelocationRequest,
  dispatchUnitRelocationPush,
  type StoredUnitRelocationRequest,
} from '@/lib/services/relocationRequestService';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

function escapedExactRegex(value: string): RegExp {
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped}$`, 'i');
}

export async function GET(req: Request) {
  try {
    const db = await getDatabase(req);
    const sessionUser = db.sessionUser;
    if (!sessionUser) {
      throw new TenantError('Authentication required', 401, 'AUTH_REQUIRED');
    }
    if (!canAccessRoute(sessionUser.role, '/dashboard/relocation-requests')) {
      throw new TenantError('Access denied to unit relocation requests', 403, 'FORBIDDEN');
    }

    const requests = await db
      .collection<StoredUnitRelocationRequest>('unit_relocation_requests')
      .find({}, { projection: { _id: 0 } })
      .sort({ requestedAt: -1, _id: -1 })
      .toArray();

    return NextResponse.json({
      success: true,
      company: db.companyName,
      companySlug: db.tenant,
      data: requests,
    });
  } catch (err: unknown) {
    if (err instanceof TenantError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.statusCode });
    }
    console.error('API /relocation-requests GET error:', err);
    return NextResponse.json({ error: 'Failed to load unit relocation requests' }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const db = await getDatabase(req);
    const sessionUser = db.sessionUser;
    if (!sessionUser) {
      throw new TenantError('Authentication required', 401, 'AUTH_REQUIRED');
    }
    if (!canAccessRoute(sessionUser.role, '/dashboard/relocation-requests')) {
      throw new TenantError('Access denied to create relocation requests', 403, 'FORBIDDEN');
    }

    let body: Record<string, unknown>;
    try {
      const parsed = await req.json();
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }

    const machineId = String(body.machineId || '').trim();
    if (!machineId) {
      return NextResponse.json({ error: 'Machine ID is required' }, { status: 400 });
    }

    const machine = await db
      .collection<Machine>('machines')
      .findOne({ id: { $regex: escapedExactRegex(machineId) } }, { projection: { _id: 0 } });
    if (!machine) {
      return NextResponse.json({ error: `Machine ${machineId} not found` }, { status: 404 });
    }

    const targetUnit = String(body.toUnit || body.targetUnit || '').trim();
    const toLine = (String(body.toLine || 'Line 01').trim() || 'Line 01') as FloorLine;
    const toStation = String(body.toStation || machine.stationNo || 'Station 01').trim();
    const reason = String(body.reason || '').trim();

    const { requestDoc } = await createUnitRelocationRequest({
      db,
      machine,
      targetUnit,
      toLine,
      toStation,
      reason,
      requestedBy: sessionUser.name || 'Operations',
    });

    after(async () => {
      await dispatchUnitRelocationPush(db, requestDoc);
    });

    return NextResponse.json(
      {
        success: true,
        data: requestDoc,
        companySlug: db.tenant,
      },
      { status: 201 }
    );
  } catch (err: unknown) {
    if (err instanceof TenantError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.statusCode });
    }
    console.error('API /relocation-requests POST error:', err);
    return NextResponse.json({ error: 'Failed to create unit relocation request' }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    const db = await getDatabase(req);
    const sessionUser = db.sessionUser;
    if (!sessionUser) {
      throw new TenantError('Authentication required', 401, 'AUTH_REQUIRED');
    }
    if (!isUserAdmin(sessionUser.role)) {
      throw new TenantError(
        'Only Plant Administrators, Asset Managers, Head Mechanic Managers, or CEOs can accept or reject unit relocations',
        403,
        'FORBIDDEN'
      );
    }

    let body: Record<string, unknown>;
    try {
      const parsed = await req.json();
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }

    const id = String(body.id || '').trim();
    const rawAction = String(body.action || '').trim().toUpperCase();
    const reviewNote = typeof body.reviewNote === 'string' ? body.reviewNote.trim().slice(0, 500) : '';

    if (!id || (rawAction !== 'APPROVE' && rawAction !== 'REJECT')) {
      return NextResponse.json(
        { error: 'Request ID and valid action (APPROVE or REJECT) are required' },
        { status: 400 }
      );
    }

    const col = db.collection<StoredUnitRelocationRequest>('unit_relocation_requests');
    const existingReq = await col.findOne({ id }, { projection: { _id: 0 } });
    if (!existingReq) {
      return NextResponse.json({ error: 'Relocation request not found' }, { status: 404 });
    }

    if (existingReq.status !== 'PENDING' && existingReq.status !== 'PENDING_APPROVAL') {
      return NextResponse.json(
        { error: `Request ${id} has already been ${existingReq.status.toLowerCase()}` },
        { status: 409 }
      );
    }

    const nowIso = new Date().toISOString();
    const reviewer = sessionUser.name || 'Administrator';

    if (rawAction === 'REJECT') {
      const updatedReq = await col.findOneAndUpdate(
        { id, status: { $in: ['PENDING', 'PENDING_APPROVAL'] } },
        {
          $set: {
            status: 'REJECTED',
            reviewedBy: reviewer,
            reviewedAt: nowIso,
            ...(reviewNote ? { reviewNote } : {}),
            company: db.companyName,
            companySlug: db.tenant,
          },
        },
        { returnDocument: 'after', projection: { _id: 0 } }
      );

      if (!updatedReq) {
        return NextResponse.json(
          { error: 'Relocation request was updated concurrently. Please refresh.' },
          { status: 409 }
        );
      }

      return NextResponse.json({
        success: true,
        data: updatedReq,
        companySlug: db.tenant,
      });
    }

    // APPROVE flow: update machine unit + line/station atomically, record history, then mark request APPROVED
    const machine = await db
      .collection<Machine>('machines')
      .findOne({ id: { $regex: escapedExactRegex(existingReq.machineId) } }, { projection: { _id: 0 } });

    if (!machine) {
      return NextResponse.json(
        { error: `Machine ${existingReq.machineId} no longer exists` },
        { status: 404 }
      );
    }

    const targetLine = (existingReq.toLine || 'Line 01') as FloorLine;
    const targetStation = existingReq.toStation || machine.stationNo || 'Station 01';
    const newStatus: MachineStatus =
      targetLine === 'Buffer Workshop' ? 'BUFFER' : targetLine === 'Scrap Bay' ? 'SCRAP' : 'ACTIVE';
    const transferReason = `${existingReq.reason} (Approved ${existingReq.id} • ${existingReq.fromUnit} → ${existingReq.toUnit})`;

    const moveRecord = {
      fromUnit: machine.unit || existingReq.fromUnit,
      toUnit: existingReq.toUnit,
      fromLine: machine.currentLine,
      fromStation: machine.stationNo || 'Station 01',
      toLine: targetLine,
      toStation: targetStation,
      movedAt: nowIso,
      movedBy: reviewer,
      reason: transferReason,
    };

    const machineConcurrencyFilter: Record<string, unknown> = { id: machine.id };
    if (existingReq.machineLastMovedAt !== undefined) {
      if (existingReq.machineLastMovedAt) {
        machineConcurrencyFilter.lastMovedAt = existingReq.machineLastMovedAt;
      } else {
        machineConcurrencyFilter.$or = [
          { lastMovedAt: { $exists: false } },
          { lastMovedAt: null },
        ];
      }
    }

    const updatedMachine = await db.collection('machines').findOneAndUpdate(
      machineConcurrencyFilter,
      {
        $set: {
          unit: existingReq.toUnit,
          previousUnit: machine.unit || existingReq.fromUnit,
          currentLine: targetLine,
          area: targetLine,
          department: String(targetLine).startsWith('Line') ? 'Sewing Floor' : targetLine,
          stationNo: targetStation,
          status: newStatus,
          previousLine: machine.currentLine,
          previousStation: machine.stationNo || 'Station 01',
          lastMovedAt: nowIso,
          lastMovedReason: transferReason,
          lastMovedBy: reviewer,
          company: db.companyName,
          companySlug: db.tenant,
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

    if (!updatedMachine) {
      return NextResponse.json(
        {
          error:
            'This machine was moved or updated after the relocation request was submitted. Please reject and create a fresh request if needed.',
        },
        { status: 409 }
      );
    }

    const updatedReq = await col.findOneAndUpdate(
      { id, status: { $in: ['PENDING', 'PENDING_APPROVAL'] } },
      {
        $set: {
          status: 'APPROVED',
          reviewedBy: reviewer,
          reviewedAt: nowIso,
          ...(reviewNote ? { reviewNote } : {}),
          company: db.companyName,
          companySlug: db.tenant,
        },
      },
      { returnDocument: 'after', projection: { _id: 0 } }
    );

    await db.collection('repair_tickets').insertOne({
      id: `HIST-${Date.now().toString().slice(-4)}`,
      machineId: machine.id,
      machineType: machine.typeName || machine.type || 'Machinery',
      line: targetLine,
      unit: existingReq.toUnit,
      reportedAt: nowIso,
      reportedBy: existingReq.requestedBy || reviewer,
      faultCategory: 'Unit Relocation',
      faultDetails: `Inter-unit transfer approved (${existingReq.id}): ${existingReq.fromUnit} (${machine.currentLine}) → ${existingReq.toUnit} (${targetLine} • ${targetStation}). Reason: ${existingReq.reason}`,
      urgency: 'WARNING',
      status: 'COMPLETED',
      attendedBy: reviewer,
      resolvedAt: nowIso,
      downtimeMinutes: 15,
      actionTaken: `Authorized unit transfer from ${existingReq.fromUnit} to ${existingReq.toUnit} (${targetLine} • ${targetStation}).`,
      partsUsed: [],
      company: db.companyName,
      companySlug: db.tenant,
    });

    return NextResponse.json({
      success: true,
      data: updatedReq,
      machine: updatedMachine,
      companySlug: db.tenant,
    });
  } catch (err: unknown) {
    if (err instanceof TenantError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.statusCode });
    }
    console.error('API /relocation-requests PATCH error:', err);
    return NextResponse.json({ error: 'Failed to process relocation request' }, { status: 500 });
  }
}
