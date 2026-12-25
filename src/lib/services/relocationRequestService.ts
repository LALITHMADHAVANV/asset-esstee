import crypto from 'crypto';
import type { FloorLine, Machine } from '@/types/cmms';
import { TenantError, type TenantDb } from '@/lib/mongodb';
import { FACTORY_UNITS, matchesUnit } from '@/lib/constants/units';
import { notifyUnitRelocationPush } from '@/lib/services/pushNotificationService';

export interface StoredUnitRelocationRequest {
  id: string;
  machineId: string;
  machineLabel: string;
  fromUnit: string;
  fromLine: string;
  fromStation: string;
  toUnit: string;
  toLine: FloorLine;
  toStation: string;
  reason: string;
  requestedBy: string;
  requestedAt: string;
  status: 'PENDING' | 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';
  machineLastMovedAt: string | null;
  reviewedBy?: string;
  reviewedAt?: string;
  reviewNote?: string;
  company?: string;
  companySlug?: string;
}

export async function resolveKnownPlantUnit(
  db: TenantDb,
  targetUnit: string
): Promise<string | null> {
  const cleanTarget = targetUnit.trim();
  if (!cleanTarget) return null;

  const [machineUnits, userUnits] = await Promise.all([
    db.collection('machines').distinct('unit'),
    db.collection('users').distinct('unit'),
  ]);

  const knownUnits = [
    ...FACTORY_UNITS.map((u) => u.id).filter((id) => id !== 'All Units'),
    ...machineUnits.map((u) => String(u || '').trim()),
    ...userUnits.map((u) => String(u || '').trim()),
  ].filter((u) => u && u !== 'All Units' && u !== 'ALL');

  return knownUnits.find((u) => matchesUnit(u, cleanTarget)) || null;
}

export async function createUnitRelocationRequest(params: {
  db: TenantDb;
  machine: Machine;
  targetUnit: string;
  toLine?: FloorLine;
  toStation?: string;
  reason?: string;
  requestedBy?: string;
  nowIso?: string;
}): Promise<{
  requestId: string;
  requestDoc: StoredUnitRelocationRequest;
}> {
  const {
    db,
    machine,
    targetUnit,
    toLine = 'Line 01',
    toStation,
    reason,
    requestedBy,
    nowIso = new Date().toISOString(),
  } = params;

  const cleanTargetUnit = String(targetUnit || '').trim();
  if (!cleanTargetUnit) {
    throw new TenantError('Destination unit is required', 400, 'TARGET_UNIT_REQUIRED');
  }

  const matchedUnit = await resolveKnownPlantUnit(db, cleanTargetUnit);
  if (!matchedUnit) {
    throw new TenantError(`Unknown target unit "${cleanTargetUnit}"`, 400, 'INVALID_TARGET_UNIT');
  }

  if (machine.unit && matchesUnit(machine.unit, matchedUnit)) {
    throw new TenantError(
      'Destination unit must differ from current machine unit',
      400,
      'SAME_UNIT'
    );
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
  const cleanStation = String(toStation || machine.stationNo || 'Station 01').trim() || 'Station 01';
  const cleanReason = String(reason || 'Cross-unit production balancing').trim();
  const cleanRequester = String(requestedBy || db.sessionUser?.name || 'Floor QR Scan').trim();

  const requestDoc: StoredUnitRelocationRequest = {
    id: requestId,
    machineId: machine.id,
    machineLabel: `${machine.brand || ''} ${machine.model || ''}`.trim() || machine.id,
    fromUnit: machine.unit || 'UNIT - 1',
    fromLine: String(machine.currentLine || 'Line 01'),
    fromStation: machine.stationNo || 'Station 01',
    toUnit: matchedUnit,
    toLine,
    toStation: cleanStation,
    reason: cleanReason,
    requestedBy: cleanRequester,
    requestedAt: nowIso,
    status: 'PENDING',
    machineLastMovedAt: machine.lastMovedAt ?? null,
    company: db.companyName,
    companySlug: db.tenant,
  };

  await db.collection('unit_relocation_requests').insertOne(requestDoc);

  return { requestId, requestDoc };
}

export async function dispatchUnitRelocationPush(
  db: TenantDb,
  requestDoc: StoredUnitRelocationRequest
): Promise<void> {
  await notifyUnitRelocationPush({
    db,
    companySlug: db.tenant,
    companyName: db.companyName,
    requestDoc,
  });
}
