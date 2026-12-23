import crypto from 'node:crypto';
import type { TenantDb } from '@/lib/mongodb';
import type { SessionPayload } from '@/lib/auth';
import type {
  Machine,
  MechanicCallAttempt,
  MechanicCallLoopStatus,
  MechanicCallOutcome,
  MechanicCallRecord,
  RepairTicket,
  RepairUrgency,
} from '@/types/cmms';

export const MECHANIC_CALL_COLLECTION = 'mechanic_calls';
export const DEFAULT_RETRY_INTERVAL_SECONDS = 300; // 5 minutes
export const DEFAULT_RING_TIMEOUT_SECONDS = 40; // 40 seconds ring before marking missed
const STALE_ATTEMPT_GRACE_SECONDS = 95; // Reap abandoned ringing/in-call attempt after 95s

interface MatchedUserDoc {
  uid?: string;
  _id?: unknown;
  name?: string;
  email?: string;
  username?: string;
  role?: string;
  status?: string;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function cleanSpeechSegment(value?: string | null): string {
  if (!value) return '';
  return String(value)
    .replace(/[_/]+/g, ' ')
    .replace(/\s*-\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Formats a clear, natural English announcement for Android TextToSpeech / Web Speech API.
 */
export function buildMechanicVoiceScript(input: {
  assigneeName: string;
  machineId: string;
  machineName?: string;
  unit?: string;
  zone?: string;
  line?: string;
  faultCategory: string;
  faultDetails?: string;
  urgency?: RepairUrgency;
  attemptNumber?: number;
  isTest?: boolean;
}): string {
  const name = cleanSpeechSegment(input.assigneeName) || 'Mechanic';
  const machineId = String(input.machineId || '').trim();
  const unit = cleanSpeechSegment(input.unit);
  const zone = cleanSpeechSegment(input.zone);
  const line = cleanSpeechSegment(input.line);
  const fault = cleanSpeechSegment(input.faultCategory) || 'Machine breakdown';
  const details = cleanSpeechSegment(input.faultDetails);
  const urgencyPrefix = input.urgency === 'CRITICAL' ? 'Urgent breakdown call.' : 'Breakdown call.';

  if (input.isTest) {
    return `Hello ${name}. This is a Gear Track test voice call. Machine ${machineId}, ${unit || 'Unit 1'}, ${line || 'Line 1'}. Your mobile breakdown call alert is working properly. This call will now end.`;
  }

  const locationParts = [unit, zone && zone.toLowerCase() !== line.toLowerCase() ? zone : '', line].filter(Boolean);
  const locationPhrase = locationParts.length > 0 ? `at ${locationParts.join(', ')}` : '';
  const detailPhrase =
    details &&
    details.toLowerCase() !== fault.toLowerCase() &&
    !details.toLowerCase().startsWith('logged via qr')
      ? ` Details: ${details.slice(0, 140)}.`
      : '';

  const reminderPrefix =
    input.attemptNumber && input.attemptNumber > 1
      ? `Reminder call number ${input.attemptNumber}. Work has not started yet. `
      : '';

  return `Attention ${name}. ${reminderPrefix}${urgencyPrefix} Machine ${machineId}, ${locationPhrase}. Issue: ${fault}.${detailPhrase} Please go to the machine and tap Start Work in Gear Track.`;
}

export async function resolveAssigneeUser(
  db: TenantDb,
  assigneeIdentifier?: string | null
): Promise<MatchedUserDoc | null> {
  const clean = String(assigneeIdentifier || '').trim();
  if (!clean) return null;

  const exact = new RegExp(`^${escapeRegex(clean)}$`, 'i');
  const user = (await db.collection('users').findOne(
    {
      status: { $ne: 'INACTIVE' },
      $or: [
        { uid: { $regex: exact } },
        { email: { $regex: exact } },
        { username: { $regex: exact } },
        { name: { $regex: exact } },
        { employeeId: { $regex: exact } },
      ],
    },
    { projection: { uid: 1, name: 1, email: 1, username: 1, role: 1, status: 1 } }
  )) as MatchedUserDoc | null;

  return user;
}

/**
 * Starts or updates the active 5-minute call alert loop for a breakdown ticket assigned to a mechanic.
 */
export async function ensureMechanicCallLoopForTicket(
  db: TenantDb,
  ticket: Partial<RepairTicket> & { id: string; machineId: string },
  machine?: Partial<Machine> | null
): Promise<MechanicCallRecord | null> {
  const assigneeRaw = String(ticket.attendedBy || (ticket as { assignedTo?: string }).assignedTo || '').trim();
  const status = String(ticket.status || 'PENDING').toUpperCase();

  if (!assigneeRaw) return null;
  if (status === 'IN_PROGRESS' || status === 'COMPLETED' || status === 'REJECTED') {
    return null;
  }

  const nowIso = new Date().toISOString();
  const matchedUser = await resolveAssigneeUser(db, assigneeRaw);
  const assigneeName = String(matchedUser?.name || assigneeRaw).trim();
  const assigneeUid = matchedUser?.uid || (matchedUser?._id ? String(matchedUser._id) : null);
  const assigneeEmail = matchedUser?.email ? String(matchedUser.email).toLowerCase().trim() : null;
  const assigneeUsername = matchedUser?.username ? String(matchedUser.username).toLowerCase().trim() : null;

  const col = db.collection<MechanicCallRecord>(MECHANIC_CALL_COLLECTION);
  await col.createIndex({ id: 1 }, { unique: true }).catch(() => {});
  await col.createIndex({ ticketId: 1, loopStatus: 1 }).catch(() => {});
  await col.createIndex({ loopStatus: 1, nextCallAt: 1 }).catch(() => {});

  const existingActive = await col.findOne({ ticketId: ticket.id, loopStatus: 'ACTIVE' });
  if (existingActive) {
    const sameAssignee =
      (assigneeUid && existingActive.assigneeUid === assigneeUid) ||
      existingActive.assigneeName.toLowerCase() === assigneeName.toLowerCase();

    if (sameAssignee) {
      return existingActive;
    }

    // Reassigned to a different mechanic: close previous mechanic's loop first
    await col.updateOne(
      { id: existingActive.id },
      {
        $set: {
          loopStatus: 'CLOSED_REASSIGNED',
          activeAttemptId: null,
          activeAttemptStartedAt: null,
          closedAt: nowIso,
          updatedAt: nowIso,
        },
      }
    );
  }

  const unit = String(ticket.unit || machine?.unit || 'UNIT - 1').trim();
  const zone = String(machine?.zone || machine?.area || 'Sewing Floor').trim();
  const line = String(ticket.line || machine?.currentLine || 'Line 01').trim();
  const machineName =
    [machine?.brand, machine?.model].filter(Boolean).join(' ').trim() ||
    machine?.name ||
    ticket.machineType ||
    ticket.machineId;
  const faultCategory = String(ticket.faultCategory || 'Machine Breakdown').trim();
  const faultDetails = String(ticket.faultDetails || faultCategory).trim();
  const urgency: RepairUrgency = ticket.urgency === 'WARNING' ? 'WARNING' : 'CRITICAL';
  const reportedBy = String(ticket.reportedBy || 'Floor Supervisor').trim();

  const voiceScript = buildMechanicVoiceScript({
    assigneeName,
    machineId: ticket.machineId,
    machineName,
    unit,
    zone,
    line,
    faultCategory,
    faultDetails,
    urgency,
    attemptNumber: 1,
  });

  const callId = `CALL-${ticket.id}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
  const ticketUrl = `/${encodeURIComponent(db.tenant)}/assigned-repair/${encodeURIComponent(ticket.id)}`;

  const doc: MechanicCallRecord = {
    id: callId,
    ticketId: ticket.id,
    machineId: ticket.machineId,
    machineName,
    unit,
    zone,
    line,
    faultCategory,
    faultDetails,
    urgency,
    reportedBy,
    company: db.companyName,
    companySlug: db.tenant,
    assigneeUid,
    assigneeName,
    assigneeEmail,
    assigneeUsername,
    voiceScript,
    ticketUrl,
    loopStatus: 'ACTIVE',
    retryIntervalSeconds: DEFAULT_RETRY_INTERVAL_SECONDS,
    ringTimeoutSeconds: DEFAULT_RING_TIMEOUT_SECONDS,
    nextCallAt: nowIso,
    activeAttemptId: null,
    activeAttemptStartedAt: null,
    totalAttempts: 0,
    answeredAttempts: 0,
    missedAttempts: 0,
    declinedAttempts: 0,
    firstAnsweredAt: null,
    firstAttendSeconds: null,
    totalListenSeconds: 0,
    workStartedAt: null,
    timeToStartWorkSeconds: null,
    isTest: false,
    attempts: [],
    createdAt: nowIso,
    updatedAt: nowIso,
    closedAt: null,
  };

  await col.insertOne(doc);
  return doc;
}

/**
 * Closes any active call loops for a ticket (e.g., when mechanic clicks Start Work, completes, or rejects).
 */
export async function closeMechanicCallLoop(
  db: TenantDb,
  ticketId: string,
  reason: Exclude<MechanicCallLoopStatus, 'ACTIVE'>,
  eventTimeIso?: string
): Promise<void> {
  if (!ticketId) return;
  const nowIso = eventTimeIso || new Date().toISOString();
  const col = db.collection<MechanicCallRecord>(MECHANIC_CALL_COLLECTION);

  const activeLoops = await col.find({ ticketId, loopStatus: 'ACTIVE' }).toArray();
  for (const loop of activeLoops) {
    const createdMs = new Date(loop.createdAt).getTime();
    const closedMs = new Date(nowIso).getTime();
    const timeToStartWorkSeconds =
      reason === 'CLOSED_WORK_STARTED' && Number.isFinite(createdMs) && Number.isFinite(closedMs)
        ? Math.max(0, Math.round((closedMs - createdMs) / 1000))
        : loop.timeToStartWorkSeconds;

    const updatedAttempts: MechanicCallAttempt[] = (loop.attempts || []).map((att) => {
      if (att.outcome === 'RINGING') {
        return {
          ...att,
          endedAt: nowIso,
          outcome: 'CANCELLED_WORK_STARTED',
        };
      }
      return att;
    });

    await col.updateOne(
      { id: loop.id },
      {
        $set: {
          loopStatus: reason,
          activeAttemptId: null,
          activeAttemptStartedAt: null,
          workStartedAt: reason === 'CLOSED_WORK_STARTED' ? nowIso : loop.workStartedAt,
          timeToStartWorkSeconds,
          attempts: updatedAttempts,
          closedAt: nowIso,
          updatedAt: nowIso,
        },
      }
    );
  }
}

export function doesCallBelongToUser(call: MechanicCallRecord, user: SessionPayload): boolean {
  if (call.assigneeUid && user.uid && call.assigneeUid.toLowerCase() === user.uid.toLowerCase()) {
    return true;
  }
  if (call.assigneeEmail && user.email && call.assigneeEmail.toLowerCase() === user.email.toLowerCase()) {
    return true;
  }
  const userNameClean = String(user.name || '').trim().toLowerCase();
  const assigneeClean = String(call.assigneeName || '').trim().toLowerCase();
  if (userNameClean && assigneeClean && userNameClean === assigneeClean) {
    return true;
  }
  return false;
}

export interface PendingCallPayload {
  callId: string;
  attemptId: string;
  attemptNumber: number;
  ticketId: string;
  machineId: string;
  machineName: string;
  unit: string;
  zone: string;
  line: string;
  faultCategory: string;
  faultDetails: string;
  urgency: RepairUrgency;
  reportedBy: string;
  assigneeName: string;
  voiceScript: string;
  ticketUrl: string;
  ringTimeoutSeconds: number;
  retryIntervalSeconds: number;
  isTest: boolean;
}

/**
 * Checks MongoDB for any due breakdown call assigned to the authenticated mechanic.
 * Automatically reconciles closed/in-progress tickets and reaps abandoned attempts.
 */
export async function getPendingCallForUser(
  db: TenantDb,
  sessionUser: SessionPayload
): Promise<{
  dueCall: PendingCallPayload | null;
  activeLoopTicketIds: string[];
  activeCallIds: string[];
  serverTime: string;
}> {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const col = db.collection<MechanicCallRecord>(MECHANIC_CALL_COLLECTION);

  const activeLoops = await col.find({ loopStatus: 'ACTIVE' }).sort({ nextCallAt: 1 }).toArray();
  const userLoops = activeLoops.filter((loop) => doesCallBelongToUser(loop, sessionUser));

  if (userLoops.length === 0) {
    return {
      dueCall: null,
      activeLoopTicketIds: [],
      activeCallIds: [],
      serverTime: nowIso,
    };
  }

  // Batch check live ticket status so calls never ring after work started
  const realTicketIds = Array.from(
    new Set(userLoops.filter((l) => !l.isTest).map((l) => l.ticketId))
  );
  const liveTickets = realTicketIds.length
    ? await db
        .rawCollection<RepairTicket>('repair_tickets')
        .find({ id: { $in: realTicketIds } }, { projection: { id: 1, status: 1, startedAt: 1, attendedBy: 1 } })
        .toArray()
    : [];
  const ticketById = new Map(liveTickets.map((t) => [t.id, t]));

  const stillActiveLoops: MechanicCallRecord[] = [];
  for (const loop of userLoops) {
    if (!loop.isTest) {
      const liveTicket = ticketById.get(loop.ticketId);
      if (!liveTicket) {
        await closeMechanicCallLoop(db, loop.ticketId, 'CLOSED_COMPLETED', nowIso);
        continue;
      }
      const st = String(liveTicket.status || '').toUpperCase();
      if (st === 'IN_PROGRESS' || liveTicket.startedAt) {
        await closeMechanicCallLoop(db, loop.ticketId, 'CLOSED_WORK_STARTED', liveTicket.startedAt || nowIso);
        continue;
      }
      if (st === 'COMPLETED') {
        await closeMechanicCallLoop(db, loop.ticketId, 'CLOSED_COMPLETED', nowIso);
        continue;
      }
      if (st === 'REJECTED') {
        await closeMechanicCallLoop(db, loop.ticketId, 'CLOSED_REJECTED', nowIso);
        continue;
      }
    }

    // Reap stale unended active attempt if phone dropped offline mid-ring
    let currentLoop = loop;
    if (loop.activeAttemptId && loop.activeAttemptStartedAt) {
      const startedMs = new Date(loop.activeAttemptStartedAt).getTime();
      if (Number.isFinite(startedMs) && nowMs - startedMs > STALE_ATTEMPT_GRACE_SECONDS * 1000) {
        const nextRetryIso = new Date(startedMs + (loop.retryIntervalSeconds || DEFAULT_RETRY_INTERVAL_SECONDS) * 1000).toISOString();
        const updatedAttempts = (loop.attempts || []).map((att) =>
          att.attemptId === loop.activeAttemptId && !att.endedAt
            ? { ...att, endedAt: nowIso, outcome: 'MISSED' as MechanicCallOutcome }
            : att
        );
        const missedAttempts = updatedAttempts.filter((a) => a.outcome === 'MISSED').length;

        if (loop.isTest) {
          await col.updateOne(
            { id: loop.id },
            {
              $set: {
                loopStatus: 'CLOSED_COMPLETED',
                activeAttemptId: null,
                activeAttemptStartedAt: null,
                missedAttempts,
                attempts: updatedAttempts,
                closedAt: nowIso,
                updatedAt: nowIso,
              },
            }
          );
          continue;
        }

        await col.updateOne(
          { id: loop.id },
          {
            $set: {
              activeAttemptId: null,
              activeAttemptStartedAt: null,
              nextCallAt: nextRetryIso,
              missedAttempts,
              attempts: updatedAttempts,
              updatedAt: nowIso,
            },
          }
        );
        currentLoop = {
          ...loop,
          activeAttemptId: null,
          activeAttemptStartedAt: null,
          nextCallAt: nextRetryIso,
          missedAttempts,
          attempts: updatedAttempts,
        };
      }
    }

    stillActiveLoops.push(currentLoop);
  }

  let dueCall: PendingCallPayload | null = null;
  for (const loop of stillActiveLoops) {
    if (loop.activeAttemptId) continue; // Already ringing/in-call on device
    const nextMs = new Date(loop.nextCallAt).getTime();
    if (!Number.isFinite(nextMs) || nextMs <= nowMs) {
      const nextAttemptNum = (loop.totalAttempts || 0) + 1;
      const attemptId = `${loop.id}-ATT-${nextAttemptNum}`;
      const voiceScript = buildMechanicVoiceScript({
        assigneeName: loop.assigneeName,
        machineId: loop.machineId,
        machineName: loop.machineName,
        unit: loop.unit,
        zone: loop.zone,
        line: loop.line,
        faultCategory: loop.faultCategory,
        faultDetails: loop.faultDetails,
        urgency: loop.urgency,
        attemptNumber: nextAttemptNum,
        isTest: loop.isTest,
      });

      dueCall = {
        callId: loop.id,
        attemptId,
        attemptNumber: nextAttemptNum,
        ticketId: loop.ticketId,
        machineId: loop.machineId,
        machineName: loop.machineName,
        unit: loop.unit,
        zone: loop.zone,
        line: loop.line,
        faultCategory: loop.faultCategory,
        faultDetails: loop.faultDetails,
        urgency: loop.urgency,
        reportedBy: loop.reportedBy,
        assigneeName: loop.assigneeName,
        voiceScript,
        ticketUrl: loop.ticketUrl,
        ringTimeoutSeconds: loop.ringTimeoutSeconds || DEFAULT_RING_TIMEOUT_SECONDS,
        retryIntervalSeconds: loop.retryIntervalSeconds || DEFAULT_RETRY_INTERVAL_SECONDS,
        isTest: Boolean(loop.isTest),
      };
      break;
    }
  }

  return {
    dueCall,
    activeLoopTicketIds: stillActiveLoops.map((l) => l.ticketId),
    activeCallIds: stillActiveLoops.map((l) => l.id),
    serverTime: nowIso,
  };
}

export interface MechanicCallEventInput {
  callId: string;
  attemptId: string;
  attemptNumber?: number;
  event: 'RING_STARTED' | 'ANSWERED' | 'ENDED';
  outcome?: MechanicCallOutcome;
  attendSeconds?: number | null;
  listenSeconds?: number | null;
  clientPlatform?: 'ANDROID_APK' | 'WEB';
  timestamp?: string;
}

/**
 * Persists a mechanic call lifecycle event (RING_STARTED, ANSWERED, ENDED) and schedules
 * the 5-minute retry loop until the mechanic starts work.
 */
export async function recordMechanicCallEvent(
  db: TenantDb,
  sessionUser: SessionPayload,
  input: MechanicCallEventInput
): Promise<MechanicCallRecord | null> {
  const col = db.collection<MechanicCallRecord>(MECHANIC_CALL_COLLECTION);
  const call = await col.findOne({ id: input.callId });
  if (!call) return null;

  const isAdmin = ['ADMIN', 'ASSET_MANAGER', 'HEAD_MECHANIC_MANAGER'].includes(
    String(sessionUser.role || '').toUpperCase()
  );
  if (!isAdmin && !doesCallBelongToUser(call, sessionUser)) {
    return null;
  }

  const nowIso = input.timestamp && !isNaN(new Date(input.timestamp).getTime())
    ? new Date(input.timestamp).toISOString()
    : new Date().toISOString();
  const nowMs = new Date(nowIso).getTime();
  const platform: 'ANDROID_APK' | 'WEB' = input.clientPlatform === 'ANDROID_APK' ? 'ANDROID_APK' : 'WEB';

  const attempts = Array.isArray(call.attempts) ? [...call.attempts] : [];
  let idx = attempts.findIndex((a) => a.attemptId === input.attemptId);

  if (input.event === 'RING_STARTED') {
    if (idx === -1) {
      const attemptNum = input.attemptNumber || attempts.length + 1;
      attempts.push({
        attemptId: input.attemptId,
        attemptNumber: attemptNum,
        ringStartedAt: nowIso,
        answeredAt: null,
        endedAt: null,
        outcome: 'RINGING',
        attendSeconds: null,
        listenSeconds: null,
        clientPlatform: platform,
      });
    }
    const update: Partial<MechanicCallRecord> = {
      attempts,
      totalAttempts: attempts.length,
      activeAttemptId: input.attemptId,
      activeAttemptStartedAt: nowIso,
      updatedAt: nowIso,
    };
    await col.updateOne({ id: call.id }, { $set: update });
    return { ...call, ...update };
  }

  if (idx === -1) {
    attempts.push({
      attemptId: input.attemptId,
      attemptNumber: input.attemptNumber || attempts.length + 1,
      ringStartedAt: call.activeAttemptStartedAt || nowIso,
      answeredAt: null,
      endedAt: null,
      outcome: 'RINGING',
      attendSeconds: null,
      listenSeconds: null,
      clientPlatform: platform,
    });
    idx = attempts.length - 1;
  }

  const target = { ...attempts[idx] };

  if (input.event === 'ANSWERED') {
    const ringMs = new Date(target.ringStartedAt).getTime();
    const computedAttend =
      typeof input.attendSeconds === 'number' && Number.isFinite(input.attendSeconds)
        ? Math.max(0, Math.round(input.attendSeconds))
        : Number.isFinite(ringMs)
          ? Math.max(0, Math.round((nowMs - ringMs) / 1000))
          : 0;

    target.answeredAt = target.answeredAt || nowIso;
    target.attendSeconds = computedAttend;
    target.outcome = 'IN_CALL';
    target.clientPlatform = platform;
    attempts[idx] = target;

    const firstAnsweredAt = call.firstAnsweredAt || target.answeredAt;
    const firstAttendSeconds =
      call.firstAttendSeconds !== null && call.firstAttendSeconds !== undefined
        ? call.firstAttendSeconds
        : computedAttend;

    const update: Partial<MechanicCallRecord> = {
      attempts,
      totalAttempts: attempts.length,
      activeAttemptId: input.attemptId,
      firstAnsweredAt,
      firstAttendSeconds,
      updatedAt: nowIso,
    };
    await col.updateOne({ id: call.id }, { $set: update });
    return { ...call, ...update };
  }

  // input.event === 'ENDED'
  const outcome: MechanicCallOutcome =
    input.outcome || (target.answeredAt ? 'ANSWERED_AUTO_CUT' : 'MISSED');

  target.endedAt = nowIso;
  target.outcome = outcome;
  target.clientPlatform = platform;

  if (typeof input.attendSeconds === 'number' && Number.isFinite(input.attendSeconds)) {
    target.attendSeconds = Math.max(0, Math.round(input.attendSeconds));
  }

  if (outcome === 'ANSWERED_AUTO_CUT' || outcome === 'ANSWERED_HUNG_UP') {
    const ansMs = target.answeredAt ? new Date(target.answeredAt).getTime() : NaN;
    const computedListen =
      typeof input.listenSeconds === 'number' && Number.isFinite(input.listenSeconds)
        ? Math.max(1, Math.round(input.listenSeconds))
        : Number.isFinite(ansMs)
          ? Math.max(1, Math.round((nowMs - ansMs) / 1000))
          : 1;
    target.listenSeconds = computedListen;
    if (target.attendSeconds === null) {
      target.attendSeconds = 0;
    }
  } else {
    target.listenSeconds = 0;
  }

  attempts[idx] = target;

  const answeredAttempts = attempts.filter(
    (a) => a.outcome === 'ANSWERED_AUTO_CUT' || a.outcome === 'ANSWERED_HUNG_UP'
  ).length;
  const missedAttempts = attempts.filter((a) => a.outcome === 'MISSED').length;
  const declinedAttempts = attempts.filter((a) => a.outcome === 'DECLINED').length;
  const totalListenSeconds = attempts.reduce((acc, a) => acc + (a.listenSeconds || 0), 0);

  const firstAnsweredAttempt = attempts.find(
    (a) => a.outcome === 'ANSWERED_AUTO_CUT' || a.outcome === 'ANSWERED_HUNG_UP'
  );
  const firstAnsweredAt = call.firstAnsweredAt || firstAnsweredAttempt?.answeredAt || null;
  const firstAttendSeconds =
    call.firstAttendSeconds !== null && call.firstAttendSeconds !== undefined
      ? call.firstAttendSeconds
      : firstAnsweredAttempt?.attendSeconds ?? null;

  const retrySeconds = call.retryIntervalSeconds || DEFAULT_RETRY_INTERVAL_SECONDS;
  const nextCallAt = new Date(nowMs + retrySeconds * 1000).toISOString();

  const shouldCloseTest = Boolean(call.isTest);
  const update: Partial<MechanicCallRecord> = {
    attempts,
    totalAttempts: attempts.length,
    answeredAttempts,
    missedAttempts,
    declinedAttempts,
    totalListenSeconds,
    firstAnsweredAt,
    firstAttendSeconds,
    activeAttemptId: null,
    activeAttemptStartedAt: null,
    nextCallAt,
    updatedAt: nowIso,
    ...(shouldCloseTest ? { loopStatus: 'CLOSED_COMPLETED', closedAt: nowIso } : {}),
  };

  await col.updateOne({ id: call.id }, { $set: update });
  return { ...call, ...update };
}

/**
 * Triggers a one-shot test voice call to verify a mechanic's APK call screen and TTS.
 */
export async function createTestMechanicCall(
  db: TenantDb,
  assigneeIdentifier: string,
  triggeredBy: string
): Promise<MechanicCallRecord> {
  const nowIso = new Date().toISOString();
  const matchedUser = await resolveAssigneeUser(db, assigneeIdentifier);
  if (!matchedUser) {
    throw new Error(`Mechanic "${assigneeIdentifier}" not found in active users.`);
  }

  const assigneeName = String(matchedUser.name || assigneeIdentifier).trim();
  const assigneeUid = matchedUser.uid || (matchedUser._id ? String(matchedUser._id) : null);
  const assigneeEmail = matchedUser.email ? String(matchedUser.email).toLowerCase().trim() : null;
  const assigneeUsername = matchedUser.username ? String(matchedUser.username).toLowerCase().trim() : null;

  const ticketId = `TEST-${Date.now().toString().slice(-6)}`;
  const callId = `CALL-${ticketId}`;
  const voiceScript = buildMechanicVoiceScript({
    assigneeName,
    machineId: 'MC-TEST-01',
    machineName: 'Test Sewing Machine',
    unit: 'UNIT - 1',
    zone: 'Sewing Floor',
    line: 'Line 01',
    faultCategory: 'Voice Call Connectivity Test',
    faultDetails: 'Automated Gear Track APK voice alert verification',
    urgency: 'CRITICAL',
    attemptNumber: 1,
    isTest: true,
  });

  const doc: MechanicCallRecord = {
    id: callId,
    ticketId,
    machineId: 'MC-TEST-01',
    machineName: 'Test Sewing Machine',
    unit: 'UNIT - 1',
    zone: 'Sewing Floor',
    line: 'Line 01',
    faultCategory: 'Voice Call Connectivity Test',
    faultDetails: 'Automated Gear Track APK voice alert verification',
    urgency: 'CRITICAL',
    reportedBy: triggeredBy,
    company: db.companyName,
    companySlug: db.tenant,
    assigneeUid,
    assigneeName,
    assigneeEmail,
    assigneeUsername,
    voiceScript,
    ticketUrl: `/${encodeURIComponent(db.tenant)}/dashboard`,
    loopStatus: 'ACTIVE',
    retryIntervalSeconds: DEFAULT_RETRY_INTERVAL_SECONDS,
    ringTimeoutSeconds: DEFAULT_RING_TIMEOUT_SECONDS,
    nextCallAt: nowIso,
    activeAttemptId: null,
    activeAttemptStartedAt: null,
    totalAttempts: 0,
    answeredAttempts: 0,
    missedAttempts: 0,
    declinedAttempts: 0,
    firstAnsweredAt: null,
    firstAttendSeconds: null,
    totalListenSeconds: 0,
    workStartedAt: null,
    timeToStartWorkSeconds: null,
    isTest: true,
    attempts: [],
    createdAt: nowIso,
    updatedAt: nowIso,
    closedAt: null,
  };

  await db.collection<MechanicCallRecord>(MECHANIC_CALL_COLLECTION).insertOne(doc);
  return doc;
}

export interface MechanicCallSummary {
  totalLoops: number;
  activeLoops: number;
  closedWorkStarted: number;
  totalAttempts: number;
  answeredAttempts: number;
  missedAttempts: number;
  declinedAttempts: number;
  answerRatePercent: number;
  avgAttendSeconds: number;
  avgListenSeconds: number;
  avgAttemptsBeforeStart: number;
}

export async function getMechanicCallReports(
  db: TenantDb,
  options?: {
    mechanic?: string;
    unit?: string;
    status?: string;
    includeTests?: boolean;
    limit?: number;
  }
): Promise<{ calls: MechanicCallRecord[]; summary: MechanicCallSummary }> {
  const col = db.collection<MechanicCallRecord>(MECHANIC_CALL_COLLECTION);
  const filter: Record<string, unknown> = {};

  if (!options?.includeTests) {
    filter.isTest = { $ne: true };
  }
  if (options?.status && options.status !== 'ALL') {
    filter.loopStatus = options.status;
  }
  if (options?.unit && options.unit !== 'ALL' && options.unit !== 'All Units') {
    filter.unit = new RegExp(`^${escapeRegex(options.unit)}$`, 'i');
  }
  if (options?.mechanic && options.mechanic !== 'ALL') {
    const exact = new RegExp(`^${escapeRegex(options.mechanic)}$`, 'i');
    filter.$or = [{ assigneeName: { $regex: exact } }, { assigneeUid: { $regex: exact } }];
  }

  const rawCalls = await col
    .find(filter, { projection: { _id: 0 } })
    .sort({ createdAt: -1 })
    .limit(options?.limit || 300)
    .toArray();

  const totalLoops = rawCalls.length;
  const activeLoops = rawCalls.filter((c) => c.loopStatus === 'ACTIVE').length;
  const closedWorkStarted = rawCalls.filter((c) => c.loopStatus === 'CLOSED_WORK_STARTED').length;

  let totalAttempts = 0;
  let answeredAttempts = 0;
  let missedAttempts = 0;
  let declinedAttempts = 0;
  const attendList: number[] = [];
  const listenList: number[] = [];
  const attemptsBeforeStartList: number[] = [];

  for (const call of rawCalls) {
    const atts = Array.isArray(call.attempts) ? call.attempts : [];
    totalAttempts += atts.length;
    for (const att of atts) {
      if (att.outcome === 'ANSWERED_AUTO_CUT' || att.outcome === 'ANSWERED_HUNG_UP') {
        answeredAttempts += 1;
        if (typeof att.attendSeconds === 'number') attendList.push(att.attendSeconds);
        if (typeof att.listenSeconds === 'number') listenList.push(att.listenSeconds);
      } else if (att.outcome === 'MISSED') {
        missedAttempts += 1;
      } else if (att.outcome === 'DECLINED') {
        declinedAttempts += 1;
      }
    }
    if (call.loopStatus === 'CLOSED_WORK_STARTED' && atts.length > 0) {
      attemptsBeforeStartList.push(atts.length);
    }
  }

  const finishedAttempts = answeredAttempts + missedAttempts + declinedAttempts;
  const answerRatePercent =
    finishedAttempts > 0 ? Math.round((answeredAttempts / finishedAttempts) * 100) : 0;
  const avgAttendSeconds =
    attendList.length > 0
      ? Math.round(attendList.reduce((a, b) => a + b, 0) / attendList.length)
      : 0;
  const avgListenSeconds =
    listenList.length > 0
      ? Math.round(listenList.reduce((a, b) => a + b, 0) / listenList.length)
      : 0;
  const avgAttemptsBeforeStart =
    attemptsBeforeStartList.length > 0
      ? Number(
          (
            attemptsBeforeStartList.reduce((a, b) => a + b, 0) / attemptsBeforeStartList.length
          ).toFixed(1)
        )
      : 0;

  return {
    calls: rawCalls,
    summary: {
      totalLoops,
      activeLoops,
      closedWorkStarted,
      totalAttempts,
      answeredAttempts,
      missedAttempts,
      declinedAttempts,
      answerRatePercent,
      avgAttendSeconds,
      avgListenSeconds,
      avgAttemptsBeforeStart,
    },
  };
}
