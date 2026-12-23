import { NextResponse } from 'next/server';
import { getDatabase, TenantError } from '@/lib/mongodb';
import { RepairTicket } from '@/types/cmms';
import { sendTelegramAlert } from '@/lib/services/telegramService';
import {
  closeMechanicCallLoop,
  ensureMechanicCallLoopForTicket,
} from '@/lib/services/mechanicCallService';

export async function GET(req: Request) {
  try {
    const db = await getDatabase(req);
    const repairs = await db
      .collection<RepairTicket>('repair_tickets')
      .find({})
      .sort({ reportedAt: -1, _id: -1 })
      .toArray();
    const cleanRepairs = repairs.map(({ _id, ...r }: any) => ({
      ...r,
      company: r.company || db.companyName,
    }));
    return NextResponse.json({ success: true, data: cleanRepairs });
  } catch (err: unknown) {
    if (err instanceof TenantError) return NextResponse.json({ error: err.message }, { status: err.statusCode });
    console.error('Error fetching repairs from MongoDB:', err);
    return NextResponse.json({ success: false, error: 'Database error', data: [] }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const ticket: RepairTicket = await req.json();
    if (!ticket.id) {
      return NextResponse.json({ error: 'Repair Ticket ID is required' }, { status: 400 });
    }

    const db = await getDatabase(req);

    // 1. Authoritative Company Resolution:
    // Look up the machine in the database to guarantee the ticket is placed into the required company
    let machine: any = null;
    const authoritativeCompany = db.companyName;

    if (ticket.machineId) {
      machine = await db.rawCollection('machines').findOne({ id: ticket.machineId });
      if (!machine) return NextResponse.json({ error: 'Asset not found in your company.' }, { status: 404 });
    }

    (ticket as any).company = authoritativeCompany;
    (ticket as any).companySlug = db.tenant;
    if (machine?.unit && !ticket.unit) {
      ticket.unit = machine.unit;
    }

    // Save ticket with the authoritative company
    await db.rawCollection('repair_tickets').updateOne(
      { id: ticket.id },
      { $set: { ...ticket, company: authoritativeCompany } },
      { upsert: true }
    );

    // 2. Ensure machine status is updated to BREAKDOWN directly in machines collection
    if (ticket.machineId && ticket.status !== 'COMPLETED') {
      await db.rawCollection('machines').updateOne(
        { id: ticket.machineId },
        { $set: { status: 'BREAKDOWN', updatedAt: new Date().toISOString() } }
      );
    }

    // 2b. Queue automated APK voice call loop when assigned to a mechanic
    const postAssignee = ticket.attendedBy || (ticket as unknown as { assignedTo?: string }).assignedTo;
    if (postAssignee && ticket.status !== 'IN_PROGRESS' && ticket.status !== 'COMPLETED' && ticket.status !== 'REJECTED') {
      await ensureMechanicCallLoopForTicket(db, ticket, machine).catch((callErr) => {
        console.warn('[API Repairs POST] Mechanic call loop init warning:', (callErr as Error)?.message || callErr);
      });
    }

    // 3. Trigger Telegram notification for new breakdown tickets (routed by Unit with Attender)
    if (ticket.status === 'PENDING' || !ticket.resolvedAt) {
      try {
        const targetUnit = ticket.unit || (machine as any)?.unit || 'UNIT - 1';
        const attender = ticket.attendedBy || (ticket as any).assignedTo || undefined;

        const tgRes = await sendTelegramAlert({
          companySlug: db.tenant,
          category: 'BREAKDOWN',
          ticketId: ticket.id,
          title: ticket.faultCategory || 'Machine Breakdown',
          unit: targetUnit,
          machineId: ticket.machineId,
          machineName: (machine as any)?.model || (machine as any)?.name || ticket.machineType || 'Sewing Machine',
          line: ticket.line || (machine as any)?.currentLine || 'Line 01',
          zone: (machine as any)?.zone || (machine as any)?.location || 'Sewing Floor',
          issue: ticket.faultDetails || ticket.faultCategory || 'Breakdown reported',
          severity: ticket.urgency === 'CRITICAL' ? 'CRITICAL' : 'HIGH',
          assignedTo: attender,
          timestamp: ticket.reportedAt || new Date(),
        });
        console.log(`[API Repairs] Breakdown alert dispatched for ${ticket.id}:`, tgRes);
      } catch (tgErr) {
        console.warn('Telegram dispatch error:', tgErr);
      }
    }

    return NextResponse.json({
      success: true,
      message: `Repair ticket ${ticket.id} saved under ${authoritativeCompany}`,
      company: authoritativeCompany,
    });
  } catch (err: unknown) {
    if (err instanceof TenantError) return NextResponse.json({ error: err.message }, { status: err.statusCode });
    console.error('Error saving repair ticket in MongoDB:', err);
    return NextResponse.json({ error: 'Failed to save repair ticket' }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    const { id, updates } = await req.json();
    if (!id || !updates) {
      return NextResponse.json({ error: 'Repair Ticket ID and updates are required' }, { status: 400 });
    }

    const db = await getDatabase(req);

    // Look up existing ticket in raw collection to preserve authoritative company & machineId
    const existingTicket = await db.rawCollection('repair_tickets').findOne({
      $or: [{ id }, { ticketId: id }],
    });

    const ticketCompany = existingTicket?.company || updates.company || db.companyName;
    const authoritativeCompany = ticketCompany || db.companyName;

    await db.rawCollection('repair_tickets').updateOne(
      { $or: [{ id }, { ticketId: id }] },
      { $set: { ...updates, company: existingTicket?.company || authoritativeCompany, companySlug: db.tenant } },
      { upsert: true }
    );

    const machineId = existingTicket?.machineId || updates.machineId;

    // 1. If technician starts work (status = IN_PROGRESS or startedAt is set), close call loop & dispatch STARTED notification
    if (updates.status === 'IN_PROGRESS' || (updates.startedAt && updates.status !== 'COMPLETED')) {
      await closeMechanicCallLoop(db, id, 'CLOSED_WORK_STARTED', updates.startedAt || new Date().toISOString()).catch((callErr) => {
        console.warn('[API Repairs PATCH] Close call loop warning:', (callErr as Error)?.message || callErr);
      });
      try {
        const ticket = existingTicket || await db.rawCollection('repair_tickets').findOne({ $or: [{ id }, { ticketId: id }] });
        const machine = machineId ? await db.rawCollection('machines').findOne({ id: machineId }) : null;
        const targetUnit = ticket?.unit || (machine as any)?.unit || 'UNIT - 1';
        const attender = updates.attendedBy || ticket?.attendedBy || 'Technician';

        const tgRes = await sendTelegramAlert({
          companySlug: db.tenant,
          category: 'STARTED',
          ticketId: id,
          title: 'Technician Started Work',
          unit: targetUnit,
          machineId: machineId || 'N/A',
          machineName: (machine as any)?.model || (machine as any)?.name || ticket?.machineType || 'Machine',
          line: ticket?.line || (machine as any)?.currentLine || 'Line 01',
          zone: (machine as any)?.zone || (machine as any)?.location || 'Sewing Floor',
          issue: ticket?.faultDetails || ticket?.faultCategory || 'Breakdown repair commenced',
          severity: 'HIGH',
          assignedTo: attender,
          timestamp: updates.startedAt || new Date(),
        });
        console.log(`[API Repairs] Started alert dispatched for ${id}:`, tgRes);
      } catch (err) {
        console.warn('Error sending Telegram started alert:', err);
      }
    }

    // 2. If ticket is marked COMPLETED, restore machine to ACTIVE and dispatch resolved alert
    if (updates.status === 'COMPLETED') {
      await closeMechanicCallLoop(db, id, 'CLOSED_COMPLETED', updates.completedAt || updates.resolvedAt || new Date().toISOString()).catch(() => {});
      try {
        if (machineId) {
          await db.rawCollection('machines').updateOne(
            { id: machineId },
            { $set: { status: 'ACTIVE', updatedAt: new Date().toISOString() } }
          );
        }
        const ticket = existingTicket || await db.rawCollection('repair_tickets').findOne({ $or: [{ id }, { ticketId: id }] });
        const machine = machineId ? await db.rawCollection('machines').findOne({ id: machineId }) : null;
        const targetUnit = ticket?.unit || (machine as any)?.unit || 'UNIT - 1';
        const completedBy = updates.attendedBy || ticket?.attendedBy || 'Technician';

        // Calculate time spent between startedAt and completedAt/now
        const completedDate = updates.completedAt || updates.resolvedAt
          ? new Date(updates.completedAt || updates.resolvedAt)
          : new Date();

        let timeSpentMins: number | undefined = updates.timeSpentMinutes;
        let startedTimeStr: string | undefined;

        const startIso = ticket?.startedAt || updates.startedAt;
        if (startIso) {
          const startDate = new Date(startIso);
          if (!isNaN(startDate.getTime())) {
            const diffMs = completedDate.getTime() - startDate.getTime();
            if (timeSpentMins === undefined) {
              timeSpentMins = Math.max(1, Math.round(diffMs / 60000));
            }
            startedTimeStr = startDate.toLocaleTimeString('en-IN', {
              timeZone: 'Asia/Kolkata',
              hour: '2-digit',
              minute: '2-digit',
              hour12: true,
            });
          }
        }

        // Fallback to downtimeMinutes if startedAt was not recorded
        if (timeSpentMins === undefined && updates.downtimeMinutes) {
          timeSpentMins = updates.downtimeMinutes;
        }

        const tgRes = await sendTelegramAlert({
          companySlug: db.tenant,
          category: 'RESOLVED',
          ticketId: id,
          title: 'Breakdown Resolved & Restored',
          unit: targetUnit,
          machineId: machineId || 'N/A',
          machineName: (machine as any)?.model || (machine as any)?.name || ticket?.machineType || 'Machine',
          line: ticket?.line || (machine as any)?.currentLine || 'Line 01',
          zone: (machine as any)?.zone || (machine as any)?.location || 'Sewing Floor',
          actionTaken: updates.actionTaken || 'Repair verified and completed',
          downtimeMinutes: updates.downtimeMinutes || ticket?.downtimeMinutes || timeSpentMins || 0,
          timeSpentMinutes: timeSpentMins,
          startedAtTime: startedTimeStr,
          timestamp: completedDate,
          severity: 'LOW',
          assignedTo: completedBy,
        });
        console.log(`[API Repairs] Resolved alert dispatched for ${id}:`, tgRes);
      } catch (err) {
        console.warn('Error sending Telegram resolution alert:', err);
      }
    }

    // 3. If ticket is marked REJECTED, restore machine to ACTIVE and dispatch rejection alert
    if (updates.status === 'REJECTED') {
      await closeMechanicCallLoop(db, id, 'CLOSED_REJECTED', new Date().toISOString()).catch(() => {});
      try {
        if (machineId) {
          await db.rawCollection('machines').updateOne(
            { id: machineId },
            { $set: { status: 'ACTIVE', updatedAt: new Date().toISOString() } }
          );
        }
        const ticket = existingTicket || await db.rawCollection('repair_tickets').findOne({ $or: [{ id }, { ticketId: id }] });
        const machine = machineId ? await db.rawCollection('machines').findOne({ id: machineId }) : null;
        const targetUnit = ticket?.unit || (machine as any)?.unit || 'UNIT - 1';
        const rejectedBy = updates.attendedBy || updates.rejectedBy || ticket?.attendedBy || 'Supervisor';
        const reason = updates.actionTaken || updates.rejectionReason || ticket?.actionTaken || 'False alarm / operator cleared';

        const tgRes = await sendTelegramAlert({
          companySlug: db.tenant,
          category: 'REJECTED',
          ticketId: id,
          title: 'Issue Rejected / Cancelled',
          unit: targetUnit,
          machineId: machineId || 'N/A',
          machineName: (machine as any)?.model || (machine as any)?.name || ticket?.machineType || 'Machine',
          line: ticket?.line || (machine as any)?.currentLine || 'Line 01',
          zone: (machine as any)?.zone || (machine as any)?.location || 'Sewing Floor',
          actionTaken: reason,
          severity: 'WARNING',
          assignedTo: rejectedBy,
          timestamp: new Date(),
        });
        console.log(`[API Repairs] Rejected alert dispatched for ${id}:`, tgRes);
      } catch (err) {
        console.warn('Error sending Telegram rejection alert:', err);
      }
    }

    // 4. If ticket was assigned/reassigned to a mechanic while still pending/assigned, start or transfer call loop
    const patchAssignee = updates.attendedBy || updates.assignedTo;
    const effectiveStatus = String(updates.status || existingTicket?.status || 'PENDING').toUpperCase();
    if (
      patchAssignee &&
      effectiveStatus !== 'IN_PROGRESS' &&
      effectiveStatus !== 'COMPLETED' &&
      effectiveStatus !== 'REJECTED' &&
      !updates.startedAt
    ) {
      try {
        const mergedTicket = {
          ...(existingTicket || {}),
          ...updates,
          id,
          machineId: machineId || existingTicket?.machineId || '',
          attendedBy: patchAssignee,
          status: effectiveStatus,
        };
        const machine = mergedTicket.machineId
          ? await db.rawCollection('machines').findOne({ id: mergedTicket.machineId })
          : null;
        if (mergedTicket.machineId) {
          await ensureMechanicCallLoopForTicket(db, mergedTicket as RepairTicket, machine as any);
        }
      } catch (callErr) {
        console.warn('[API Repairs PATCH] Reassignment call loop warning:', (callErr as Error)?.message || callErr);
      }
    }

    return NextResponse.json({ success: true, message: `Repair ticket ${id} updated` });
  } catch (err: unknown) {
    if (err instanceof TenantError) return NextResponse.json({ error: err.message }, { status: err.statusCode });
    console.error('Error updating repair ticket in MongoDB:', err);
    return NextResponse.json({ error: 'Failed to update repair ticket' }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');
    const all = searchParams.get('all') === 'true';

    const db = await getDatabase(req);

    if (all) {
      const result = await db.rawCollection('repair_tickets').deleteMany({});
      return NextResponse.json({
        success: true,
        message: `Deleted ${result.deletedCount} repair tickets`,
        deletedCount: result.deletedCount,
      });
    }

    if (!id) {
      return NextResponse.json({ error: 'Ticket ID or all=true query parameter is required' }, { status: 400 });
    }

    await db.rawCollection('repair_tickets').deleteOne({ id });
    await closeMechanicCallLoop(db, id, 'CLOSED_REJECTED', new Date().toISOString()).catch(() => {});
    return NextResponse.json({ success: true, message: `Repair ticket ${id} deleted` });
  } catch (err: unknown) {
    if (err instanceof TenantError) return NextResponse.json({ error: err.message }, { status: err.statusCode });
    console.error('Error deleting repair ticket in MongoDB:', err);
    return NextResponse.json({ error: 'Failed to delete repair ticket' }, { status: 500 });
  }
}
