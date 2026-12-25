import { NextResponse } from 'next/server';
import { getDatabase, TenantError } from '@/lib/mongodb';
import { Machine, PPMSchedule } from '@/types/cmms';
import { canManageOperations, isTechnicalRole } from '@/lib/constants/roles';
import { getUserAllowedCategories, isCategoryAllowedForUser } from '@/lib/constants/departments';
import { notifyPpmAssignedPush } from '@/lib/services/pushNotificationService';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

function isUnscopedUnit(unit?: string | null): boolean {
  const clean = typeof unit === 'string' ? unit.trim().toLowerCase() : '';
  return !clean || clean === 'all units' || clean === 'all' || clean === 'plant-wide';
}

export async function GET(req: Request) {
  try {
    const db = await getDatabase(req);
    const ppm = await db.collection<PPMSchedule>('ppm_schedules').find({}).toArray();
    let scopedPpm = ppm;
    if (db.sessionUser && getUserAllowedCategories(db.sessionUser) !== 'ALL') {
      const machines = await db
        .collection<Machine>('machines')
        .find({}, { projection: { _id: 0, id: 1, category: 1, type: 1 } })
        .toArray();
      const allowedMachineIds = new Set(
        machines
          .filter((m) => isCategoryAllowedForUser(db.sessionUser, m))
          .map((m) => String(m.id || '').trim().toLowerCase())
      );
      scopedPpm = ppm.filter((p) =>
        allowedMachineIds.has(String(p.machineId || '').trim().toLowerCase())
      );
    }
    const cleanPpm = scopedPpm.map(({ _id, ...p }: PPMSchedule & { _id?: unknown }) => ({
      ...p,
      company: (p as PPMSchedule & { company?: string }).company || db.companyName,
      companySlug: db.tenant,
    }));
    return NextResponse.json({ success: true, data: cleanPpm });
  } catch (err: unknown) {
    if (err instanceof TenantError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.statusCode });
    }
    console.error('Error fetching PPM schedules from MongoDB:', err);
    return NextResponse.json(
      { success: false, error: (err as Error)?.message || 'Database error', data: [] },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    const db = await getDatabase(req);
    if (!db.sessionUser) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }
    if (!canManageOperations(db.sessionUser.role)) {
      return NextResponse.json({ error: 'Operations manager access required to schedule PPM' }, { status: 403 });
    }

    const payload: PPMSchedule | PPMSchedule[] = await req.json();
    const items = Array.isArray(payload) ? payload : [payload];
    if (items.length === 0 || items.some((item) => !item?.id || !item?.machineId)) {
      return NextResponse.json({ error: 'PPM Schedule ID and machineId are required' }, { status: 400 });
    }
    if (items.length > 500) {
      return NextResponse.json({ error: 'Bulk PPM schedule limit is 500 items per request' }, { status: 400 });
    }

    // Resolve machine unit for any schedule missing unit or using 'All Units'
    const machineIds = Array.from(
      new Set(items.map((item) => String(item.machineId).trim()).filter(Boolean))
    );
    const machineDocs = machineIds.length > 0
      ? await db.collection<Machine>('machines').find({ id: { $in: machineIds } }).toArray()
      : [];
    const machineUnitMap = new Map<string, string>();
    machineDocs.forEach((m) => {
      if (m.id && m.unit && !isUnscopedUnit(m.unit)) {
        machineUnitMap.set(m.id.trim().toLowerCase(), m.unit.trim());
      }
    });

    const operations = items.map((item) => {
      const cleanMachineId = String(item.machineId).trim();
      const resolvedUnit = !isUnscopedUnit(item.unit)
        ? String(item.unit).trim()
        : machineUnitMap.get(cleanMachineId.toLowerCase()) || 'UNIT - 1';
      const trimmedAssignee = typeof item.assignedTo === 'string' ? item.assignedTo.trim() : '';

      const setFields: Record<string, unknown> = {
        ...item,
        machineId: cleanMachineId,
        unit: resolvedUnit,
        company: db.companyName,
        companySlug: db.tenant,
      };
      delete setFields._id;

      if (trimmedAssignee) {
        setFields.assignedTo = trimmedAssignee;
      } else {
        delete setFields.assignedTo;
      }

      return {
        schedule: setFields as unknown as PPMSchedule,
        updateOp: {
          updateOne: {
            filter: { id: item.id },
            update: trimmedAssignee
              ? { $set: setFields }
              : { $set: setFields, $unset: { assignedTo: '' } },
            upsert: true,
          },
        },
      };
    });

    if (operations.length === 1) {
      await db.collection('ppm_schedules').updateOne(
        operations[0].updateOp.updateOne.filter,
        operations[0].updateOp.updateOne.update,
        { upsert: true }
      );
    } else {
      await db.collection('ppm_schedules').bulkWrite(operations.map((o) => o.updateOp));
    }

    const savedSchedules = operations.map((o) => o.schedule);
    void notifyPpmAssignedPush({
      db,
      companySlug: db.tenant,
      companyName: db.companyName,
      schedules: savedSchedules,
    }).catch((err) => {
      console.warn('PPM push notification dispatch error:', err);
    });

    if (savedSchedules.length === 1) {
      return NextResponse.json({
        success: true,
        message: `PPM schedule ${savedSchedules[0].id} saved in ${db.companyName}`,
      });
    }

    return NextResponse.json({
      success: true,
      count: savedSchedules.length,
      message: `${savedSchedules.length} PPM schedules saved in ${db.companyName}`,
    });
  } catch (err: unknown) {
    if (err instanceof TenantError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.statusCode });
    }
    console.error('Error saving PPM schedule in MongoDB:', err);
    return NextResponse.json({ error: (err as Error)?.message || 'Failed to save PPM schedule' }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    const db = await getDatabase(req);
    if (!db.sessionUser) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }
    if (!isTechnicalRole(db.sessionUser.role) && !canManageOperations(db.sessionUser.role)) {
      return NextResponse.json({ error: 'Technical or manager role required to update PPM schedules' }, { status: 403 });
    }

    const { id, updates } = await req.json();
    if (!id || !updates || typeof updates !== 'object') {
      return NextResponse.json({ error: 'PPM Schedule ID and updates are required' }, { status: 400 });
    }

    const { _id, ...safeUpdates } = updates as Record<string, unknown>;
    const setPayload: Record<string, unknown> = {
      ...safeUpdates,
      company: db.companyName,
      companySlug: db.tenant,
    };

    const unsetPayload: Record<string, string> = {};
    if ('assignedTo' in setPayload) {
      const trimmed = typeof setPayload.assignedTo === 'string' ? setPayload.assignedTo.trim() : '';
      if (trimmed) {
        setPayload.assignedTo = trimmed;
      } else {
        delete setPayload.assignedTo;
        unsetPayload.assignedTo = '';
      }
    }

    const updateDoc = Object.keys(unsetPayload).length > 0
      ? { $set: setPayload, $unset: unsetPayload }
      : { $set: setPayload };

    await db.collection('ppm_schedules').updateOne(
      { id },
      updateDoc,
      { upsert: true }
    );

    return NextResponse.json({ success: true, message: `PPM schedule ${id} updated in ${db.companyName}` });
  } catch (err: unknown) {
    if (err instanceof TenantError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.statusCode });
    }
    console.error('Error updating PPM schedule in MongoDB:', err);
    return NextResponse.json({ error: (err as Error)?.message || 'Failed to update PPM schedule' }, { status: 500 });
  }
}
