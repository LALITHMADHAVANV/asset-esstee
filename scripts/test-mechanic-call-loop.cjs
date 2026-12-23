const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const crypto = require('node:crypto');

// Transpile and load src/lib/services/mechanicCallService.ts against an in-memory mock TenantDb
const src = fs.readFileSync('src/lib/services/mechanicCallService.ts', 'utf8');
const compiled = ts.transpileModule(src, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;

const svc = {};
vm.runInNewContext(compiled, {
  exports: svc,
  module: { exports: svc },
  require: (name) => {
    if (name === 'node:crypto' || name === 'crypto') return { default: crypto, ...crypto };
    throw new Error(`Unexpected require: ${name}`);
  },
  console,
  Date,
  Math,
  Number,
  String,
  Array,
  Set,
  Map,
  RegExp,
  Promise,
  Error,
});

function createMockDb() {
  const store = {
    users: [
      {
        uid: 'MCH-SANTHOSH-01',
        name: 'Santhosh',
        email: 'santhosh@esstee.com',
        username: 'santhosh',
        role: 'MECHANIC',
        status: 'ACTIVE',
      },
    ],
    repair_tickets: [
      {
        id: 'WO-TEST-9001',
        machineId: 'MC-SNLS-101',
        machineType: 'SNLS',
        line: 'Line 02',
        unit: 'UNIT - 1',
        status: 'ASSIGNED',
        attendedBy: 'Santhosh',
        startedAt: null,
      },
    ],
    mechanic_calls: [],
  };

  function matchDoc(doc, filter) {
    if (!filter || Object.keys(filter).length === 0) return true;
    for (const [key, cond] of Object.entries(filter)) {
      if (key === '$or') {
        if (!cond.some((sub) => matchDoc(doc, sub))) return false;
        continue;
      }
      const val = doc[key];
      if (cond && typeof cond === 'object' && !Array.isArray(cond) && !(cond instanceof RegExp)) {
        if ('$ne' in cond && val === cond.$ne) return false;
        if ('$in' in cond && !cond.$in.includes(val)) return false;
        if ('$regex' in cond && !(typeof val === 'string' && cond.$regex.test(val))) return false;
      } else if (cond instanceof RegExp) {
        if (!(typeof val === 'string' && cond.test(val))) return false;
      } else if (val !== cond) {
        return false;
      }
    }
    return true;
  }

  function makeCol(name) {
    return {
      createIndex: async () => {},
      findOne: async (filter) => {
        const found = (store[name] || []).find((d) => matchDoc(d, filter));
        return found ? structuredClone(found) : null;
      },
      find: (filter) => {
        let rows = (store[name] || []).filter((d) => matchDoc(d, filter)).map((d) => structuredClone(d));
        const cursor = {
          sort: () => cursor,
          limit: (n) => {
            rows = rows.slice(0, n);
            return cursor;
          },
          toArray: async () => rows,
        };
        return cursor;
      },
      insertOne: async (doc) => {
        store[name].push(structuredClone(doc));
        return { insertedId: doc.id };
      },
      updateOne: async (filter, update) => {
        const target = (store[name] || []).find((d) => matchDoc(d, filter));
        if (target && update.$set) {
          Object.assign(target, structuredClone(update.$set));
        }
        return { matchedCount: target ? 1 : 0 };
      },
    };
  }

  return {
    tenant: 'esstee',
    companyName: 'Esstee',
    store,
    collection: makeCol,
    rawCollection: makeCol,
  };
}

(async () => {
  const db = createMockDb();
  const santhoshSession = {
    uid: 'MCH-SANTHOSH-01',
    name: 'Santhosh',
    email: 'santhosh@esstee.com',
    role: 'MECHANIC',
    companySlug: 'esstee',
    companyName: 'Esstee',
  };

  // 1. Create breakdown call loop for Santhosh
  const created = await svc.ensureMechanicCallLoopForTicket(
    db,
    {
      id: 'WO-TEST-9001',
      machineId: 'MC-SNLS-101',
      line: 'Line 02',
      unit: 'UNIT - 1',
      faultCategory: 'Skipping Stitches',
      faultDetails: 'Needle bar misaligned',
      urgency: 'CRITICAL',
      status: 'ASSIGNED',
      attendedBy: 'Santhosh',
      reportedBy: 'Floor Supervisor',
    },
    { id: 'MC-SNLS-101', brand: 'Juki', model: 'DDL-8700', unit: 'UNIT - 1', zone: 'Sewing Floor', currentLine: 'Line 02' }
  );

  assert.ok(created, 'Call loop should be created');
  assert.equal(created.assigneeUid, 'MCH-SANTHOSH-01');
  assert.equal(created.loopStatus, 'ACTIVE');
  assert.match(created.voiceScript, /Santhosh/);
  assert.match(created.voiceScript, /MC-SNLS-101/);
  assert.match(created.voiceScript, /Line 02/);
  assert.match(created.voiceScript, /Skipping Stitches/);

  // 2. Santhosh's APK polls -> immediately receives Attempt #1
  const poll1 = await svc.getPendingCallForUser(db, santhoshSession);
  assert.ok(poll1.dueCall, 'Attempt #1 should be due immediately');
  assert.equal(poll1.dueCall.attemptNumber, 1);

  // 3. Attempt #1 rings and is MISSED -> nextCallAt scheduled 5 minutes later
  const t0 = new Date(Date.now() - 360_000).toISOString();
  const tMiss = new Date(Date.now() - 320_000).toISOString();
  await svc.recordMechanicCallEvent(db, santhoshSession, {
    callId: poll1.dueCall.callId,
    attemptId: poll1.dueCall.attemptId,
    attemptNumber: 1,
    event: 'RING_STARTED',
    clientPlatform: 'ANDROID_APK',
    timestamp: t0,
  });
  const afterMiss = await svc.recordMechanicCallEvent(db, santhoshSession, {
    callId: poll1.dueCall.callId,
    attemptId: poll1.dueCall.attemptId,
    attemptNumber: 1,
    event: 'ENDED',
    outcome: 'MISSED',
    clientPlatform: 'ANDROID_APK',
    timestamp: tMiss,
  });
  assert.equal(afterMiss.missedAttempts, 1);
  assert.equal(afterMiss.loopStatus, 'ACTIVE');
  assert.equal(
    Math.round((new Date(afterMiss.nextCallAt).getTime() - new Date(tMiss).getTime()) / 1000),
    300,
    'Retry interval must be exactly 300 seconds (5 minutes)'
  );

  // 4. Since tMiss was 320s ago (> 300s), Attempt #2 is now due!
  const poll2 = await svc.getPendingCallForUser(db, santhoshSession);
  assert.ok(poll2.dueCall, 'Attempt #2 should trigger after 5 minutes');
  assert.equal(poll2.dueCall.attemptNumber, 2);
  assert.match(poll2.dueCall.voiceScript, /Reminder call number 2/);

  // 5. Santhosh answers Attempt #2 after 7 seconds and listens for 16 seconds (auto-cut)
  const tRing2 = new Date(Date.now() - 25_000).toISOString();
  const tAns2 = new Date(Date.now() - 18_000).toISOString();
  const tEnd2 = new Date(Date.now() - 2_000).toISOString();
  await svc.recordMechanicCallEvent(db, santhoshSession, {
    callId: poll2.dueCall.callId,
    attemptId: poll2.dueCall.attemptId,
    attemptNumber: 2,
    event: 'RING_STARTED',
    clientPlatform: 'ANDROID_APK',
    timestamp: tRing2,
  });
  await svc.recordMechanicCallEvent(db, santhoshSession, {
    callId: poll2.dueCall.callId,
    attemptId: poll2.dueCall.attemptId,
    attemptNumber: 2,
    event: 'ANSWERED',
    attendSeconds: 7,
    clientPlatform: 'ANDROID_APK',
    timestamp: tAns2,
  });
  const afterAns = await svc.recordMechanicCallEvent(db, santhoshSession, {
    callId: poll2.dueCall.callId,
    attemptId: poll2.dueCall.attemptId,
    attemptNumber: 2,
    event: 'ENDED',
    outcome: 'ANSWERED_AUTO_CUT',
    attendSeconds: 7,
    listenSeconds: 16,
    clientPlatform: 'ANDROID_APK',
    timestamp: tEnd2,
  });
  assert.equal(afterAns.answeredAttempts, 1);
  assert.equal(afterAns.firstAttendSeconds, 7);
  assert.equal(afterAns.totalListenSeconds, 16);
  assert.equal(afterAns.loopStatus, 'ACTIVE', 'Loop stays active until Start Work is clicked');

  // Right after answering, nextCallAt is 5 minutes in the future so poll returns dueCall: null
  const pollWait = await svc.getPendingCallForUser(db, santhoshSession);
  assert.equal(pollWait.dueCall, null);
  assert.deepEqual([...pollWait.activeLoopTicketIds], ['WO-TEST-9001']);

  // 6. Santhosh clicks Start Work -> call loop closes immediately!
  db.store.repair_tickets[0].status = 'IN_PROGRESS';
  db.store.repair_tickets[0].startedAt = new Date().toISOString();
  await svc.closeMechanicCallLoop(db, 'WO-TEST-9001', 'CLOSED_WORK_STARTED');

  const pollClosed = await svc.getPendingCallForUser(db, santhoshSession);
  assert.equal(pollClosed.dueCall, null);
  assert.deepEqual([...pollClosed.activeLoopTicketIds], []);

  // 7. Verify Reports aggregation
  const report = await svc.getMechanicCallReports(db, {});
  assert.equal(report.summary.totalLoops, 1);
  assert.equal(report.summary.activeLoops, 0);
  assert.equal(report.summary.closedWorkStarted, 1);
  assert.equal(report.summary.totalAttempts, 2);
  assert.equal(report.summary.answeredAttempts, 1);
  assert.equal(report.summary.missedAttempts, 1);
  assert.equal(report.summary.answerRatePercent, 50);
  assert.equal(report.summary.avgAttendSeconds, 7);
  assert.equal(report.summary.avgListenSeconds, 16);
  assert.equal(report.summary.avgAttemptsBeforeStart, 2);

  console.log('PASS: QR breakdown call loop -> Attempt #1 missed -> 5-min retry -> Attempt #2 answered (7s attend, 16s listen, auto-cut) -> closed on Start Work -> reports verified!');
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
