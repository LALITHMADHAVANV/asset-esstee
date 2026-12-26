import type { Machine, PPMSchedule, RepairTicket } from '@/types/cmms';
import type { TenantDb } from '@/lib/mongodb';
import { matchesUnit } from '@/lib/constants/units';
import { resolveUserTrade, resolveWorkTrade } from '@/lib/constants/departments';
import { sendTelegramAlert } from './telegramService';

export interface PpmAssignedPushInput {
  db: TenantDb;
  companySlug: string;
  companyName: string;
  schedules: PPMSchedule[];
}

export interface BreakdownPushInput {
  db: TenantDb;
  companySlug: string;
  companyName: string;
  ticket: RepairTicket;
  machine?: Machine | null;
}

export interface UnitRelocationPushInput {
  db: TenantDb;
  companySlug: string;
  companyName: string;
  requestDoc: {
    id: string;
    machineId: string;
    fromUnit: string;
    toUnit: string;
    reason: string;
    requestedBy: string;
    requestedAt: string;
  };
}

interface FcmUserDoc {
  name?: string;
  role?: string;
  department?: string;
  unit?: string;
  fcmToken?: string;
  fcmTokens?: string[];
}

export function buildPpmScanPath(companySlug: string, machineId: string, ppmId: string): string {
  return `/${companySlug}/scan/${encodeURIComponent(machineId)}?tab=ppm&ppmId=${encodeURIComponent(ppmId)}`;
}

function extractUserFcmTokens(userDoc: FcmUserDoc): string[] {
  return Array.from(
    new Set(
      [
        ...(typeof userDoc.fcmToken === 'string' ? [userDoc.fcmToken] : []),
        ...(Array.isArray(userDoc.fcmTokens) ? userDoc.fcmTokens : []),
      ].filter((t) => typeof t === 'string' && t.trim().length > 0)
    )
  );
}

async function sendFcmMulticast(
  tokens: string[],
  notification: { title: string; body: string },
  data: Record<string, string>
): Promise<void> {
  const fcmServerKey = process.env.FCM_SERVER_KEY?.trim();
  if (!fcmServerKey || tokens.length === 0) return;

  await fetch('https://fcm.googleapis.com/fcm/send', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `key=${fcmServerKey}`,
    },
    body: JSON.stringify({
      registration_ids: Array.from(new Set(tokens)),
      notification,
      data,
    }),
  }).catch(() => {});
}

/**
 * Non-blockingly dispatches in-app, optional FCM push, and Telegram alerts
 * when PPM schedules are created or assigned to technicians.
 */
export async function notifyPpmAssignedPush({
  db,
  companySlug,
  companyName,
  schedules,
}: PpmAssignedPushInput): Promise<void> {
  if (!schedules.length) return;

  try {
    const nowIso = new Date().toISOString();
    const notificationsCol = db.collection('notifications');

    const assignedSchedules = schedules.filter((s) => Boolean(s.assignedTo && s.assignedTo.trim()));
    const targetSchedules = assignedSchedules.length > 0 ? assignedSchedules : schedules.slice(0, 1);

    const notifDocs = targetSchedules.slice(0, 50).map((schedule) => {
      const url = buildPpmScanPath(companySlug, schedule.machineId, schedule.id);
      return {
        id: `NOTIF-PPM-${schedule.id}`,
        type: 'GENERAL',
        title: `PPM Scheduled: ${schedule.machineId} (${schedule.frequency})`,
        message: `${schedule.task} • Due ${schedule.nextDue}${schedule.assignedTo ? ` • Assigned to ${schedule.assignedTo}` : ''}`,
        targetRole: 'MECHANIC',
        targetUnit: schedule.unit || 'UNIT - 1',
        senderName: schedule.assignedBy || companyName || 'Maintenance Lead',
        createdAt: nowIso,
        acknowledged: false,
        company: companyName,
        companySlug,
        meta: {
          type: 'PPM_ASSIGNED',
          ppmId: schedule.id,
          machineId: schedule.machineId,
          assignedTo: schedule.assignedTo || null,
          url,
        },
      };
    });

    if (notifDocs.length > 0) {
      await notificationsCol
        .bulkWrite(
          notifDocs.map((doc) => ({
            updateOne: {
              filter: { id: doc.id },
              update: { $set: doc },
              upsert: true,
            },
          }))
        )
        .catch((err) => {
          console.warn('[PPM Push] In-app notification persistence skipped:', (err as Error)?.message);
        });
    }

    if (process.env.FCM_SERVER_KEY?.trim() && assignedSchedules.length > 0) {
      const assigneeNames = Array.from(
        new Set(assignedSchedules.map((s) => String(s.assignedTo || '').trim()).filter(Boolean))
      );
      const users = (await db
        .collection('users')
        .find({
          name: { $in: assigneeNames },
          status: { $ne: 'INACTIVE' },
        })
        .toArray()) as FcmUserDoc[];

      const tokensByAssignee = new Map<string, string[]>();
      for (const userDoc of users) {
        const nameKey = String(userDoc.name || '').trim().toLowerCase();
        const tokens = extractUserFcmTokens(userDoc);
        if (nameKey && tokens.length > 0) {
          tokensByAssignee.set(nameKey, tokens);
        }
      }

      for (const schedule of assignedSchedules.slice(0, 25)) {
        const tokens = tokensByAssignee.get(String(schedule.assignedTo || '').trim().toLowerCase());
        if (!tokens?.length) continue;
        const url = buildPpmScanPath(companySlug, schedule.machineId, schedule.id);
        await sendFcmMulticast(
          tokens,
          {
            title: `PPM Assigned: ${schedule.machineId}`,
            body: `${schedule.task} (Due ${schedule.nextDue})`,
          },
          {
            type: 'PPM_ASSIGNED',
            ppmId: schedule.id,
            machineId: schedule.machineId,
            unit: schedule.unit || '',
            url,
          }
        );
      }
    }

    if (schedules.length <= 5) {
      for (const schedule of schedules) {
        await sendTelegramAlert({
          companySlug,
          category: 'PPM',
          title: schedule.task,
          unit: schedule.unit || 'UNIT - 1',
          machineId: schedule.machineId,
          assignedTo: schedule.assignedTo,
          timestamp: nowIso,
        }).catch(() => {});
      }
    }
  } catch (err) {
    console.warn('[PPM Push] Non-blocking notification error:', (err as Error)?.message || err);
  }
}

/**
 * Non-blockingly records an in-app breakdown notification and optional FCM push.
 */
export async function notifyBreakdownPush({
  db,
  companySlug,
  companyName,
  ticket,
  machine,
}: BreakdownPushInput): Promise<void> {
  try {
    const nowIso = ticket.reportedAt || new Date().toISOString();
    const machineId = machine?.id || ticket.machineId || 'GENERAL-ASSET';
    const url = machine?.id
      ? `/${companySlug}/scan/${encodeURIComponent(machine.id)}?tab=report`
      : `/${companySlug}/dashboard/messages`;
    const unit = ticket.unit || machine?.unit || 'UNIT - 1';

    await db
      .collection('notifications')
      .updateOne(
        { id: `NOTIF-BRK-${ticket.id}` },
        {
          $set: {
            id: `NOTIF-BRK-${ticket.id}`,
            type: 'BREAKDOWN',
            title: `Breakdown ${ticket.urgency}: ${machineId}`,
            message: `${ticket.faultCategory} on ${ticket.line} • ${ticket.faultDetails}`,
            targetRole: 'MECHANIC',
            targetUnit: unit,
            senderName: ticket.reportedBy || 'Floor QR Scan',
            createdAt: nowIso,
            acknowledged: false,
            company: companyName,
            companySlug,
            meta: {
              type: 'BREAKDOWN',
              ticketId: ticket.id,
              machineId,
              department: ticket.targetDepartment || ticket.department || null,
              assignedTo: ticket.attendedBy || ticket.assignedToManager || null,
              url,
            },
          },
        },
        { upsert: true }
      )
      .catch(() => {});

    if (process.env.FCM_SERVER_KEY?.trim()) {
      const users = (await db
        .collection('users')
        .find({ status: { $ne: 'INACTIVE' } })
        .toArray()) as FcmUserDoc[];

      const assigneeTarget = String(
        ticket.assignedToManager || ticket.attendedBy || ''
      )
        .trim()
        .toLowerCase();
      const expectedTrade = resolveWorkTrade({
        machine: machine || undefined,
        category: ticket.assetCategory || machine?.category,
        machineType: ticket.machineType || machine?.type,
        machineId,
        department: ticket.targetDepartment || ticket.department || machine?.department,
        faultCategory: ticket.faultCategory,
        faultDetails: ticket.faultDetails,
      });
      const targetTokens = users
        .filter((u) => {
          if (assigneeTarget) {
            return String(u.name || '').trim().toLowerCase() === assigneeTarget;
          }
          const role = String(u.role || '').toUpperCase();
          const isRecipientRole =
            role === 'MECHANIC' ||
            role === 'ELECTRICIAN' ||
            role === 'EDP' ||
            role === 'EDP_STAFF' ||
            role === 'EDP_MANAGER' ||
            role === 'MANAGER' ||
            role === 'STAFF' ||
            role === 'SENIOR_MECHANIC' ||
            role === 'SENIOR_ELECTRICIAN';
          const userTrade = resolveUserTrade(u.role, u.department);
          const tradeMatch =
            role.startsWith('SENIOR_') || role === 'MANAGER' ? true : userTrade === expectedTrade;
          const unitMatch = !u.unit || u.unit === 'All Units' || matchesUnit(u.unit, unit);
          return isRecipientRole && tradeMatch && unitMatch;
        })
        .flatMap(extractUserFcmTokens);

      await sendFcmMulticast(
        targetTokens,
        {
          title: `Breakdown Alert: ${machineId}`,
          body: `${ticket.faultCategory} (${ticket.line})`,
        },
        {
          type: 'BREAKDOWN',
          ticketId: ticket.id,
          machineId,
          unit,
          url,
        }
      );
    }
  } catch (err) {
    console.warn('[Breakdown Push] Non-blocking notification error:', (err as Error)?.message || err);
  }
}

/**
 * Non-blockingly records an inter-unit relocation request notification and optional FCM push.
 */
export async function notifyUnitRelocationPush({
  db,
  companySlug,
  companyName,
  requestDoc,
}: UnitRelocationPushInput): Promise<void> {
  try {
    const url = `/${companySlug}/scan/${encodeURIComponent(requestDoc.machineId)}?tab=relocate`;

    await db
      .collection('notifications')
      .updateOne(
        { id: `NOTIF-REL-${requestDoc.id}` },
        {
          $set: {
            id: `NOTIF-REL-${requestDoc.id}`,
            type: 'GENERAL',
            title: `Unit Relocation Request: ${requestDoc.machineId}`,
            message: `${requestDoc.fromUnit} → ${requestDoc.toUnit} • ${requestDoc.reason}`,
            targetRole: 'ADMIN',
            targetUnit: requestDoc.toUnit,
            senderName: requestDoc.requestedBy,
            createdAt: requestDoc.requestedAt,
            acknowledged: false,
            company: companyName,
            companySlug,
            meta: {
              type: 'UNIT_RELOCATION',
              requestId: requestDoc.id,
              machineId: requestDoc.machineId,
              url,
            },
          },
        },
        { upsert: true }
      )
      .catch(() => {});

    if (process.env.FCM_SERVER_KEY?.trim()) {
      const managers = (await db
        .collection('users')
        .find({
          role: { $in: ['ADMIN', 'ASSET_MANAGER', 'HEAD_MECHANIC_MANAGER'] },
          status: { $ne: 'INACTIVE' },
        })
        .toArray()) as FcmUserDoc[];

      await sendFcmMulticast(
        managers.flatMap(extractUserFcmTokens),
        {
          title: `Unit Relocation Request: ${requestDoc.machineId}`,
          body: `${requestDoc.fromUnit} → ${requestDoc.toUnit}`,
        },
        {
          type: 'UNIT_RELOCATION',
          requestId: requestDoc.id,
          machineId: requestDoc.machineId,
          url,
        }
      );
    }
  } catch (err) {
    console.warn('[Relocation Push] Non-blocking notification error:', (err as Error)?.message || err);
  }
}
