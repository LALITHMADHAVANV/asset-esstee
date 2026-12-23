'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Phone, PhoneOff, Volume2, AlertTriangle, MapPin, Wrench, ShieldAlert, X } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import type { PendingCallPayload } from '@/lib/services/mechanicCallService';

interface NativeCallStatus {
  running?: boolean;
  canDrawOverlays?: boolean;
  canUseFullScreenIntent?: boolean;
  ignoringBatteryOptimizations?: boolean;
}

interface MechanicCallCapacitorPlugin {
  startMonitoring?: (options: {
    apiBaseUrl: string;
    authToken: string;
    companySlug: string;
    userUid: string;
    userName: string;
    userRole: string;
  }) => Promise<NativeCallStatus>;
  stopMonitoring?: () => Promise<void>;
  dismissActiveCall?: (options: { ticketId: string }) => Promise<void>;
  getStatus?: () => Promise<NativeCallStatus>;
  openOverlaySettings?: () => Promise<void>;
  openFullScreenIntentSettings?: () => Promise<void>;
  requestIgnoreBatteryOptimizations?: () => Promise<void>;
}

function getNativeMechanicCallPlugin(): MechanicCallCapacitorPlugin | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    Capacitor?: {
      isNativePlatform?: () => boolean;
      Plugins?: {
        MechanicCall?: MechanicCallCapacitorPlugin;
      };
    };
  };
  if (!win.Capacitor?.isNativePlatform?.()) return null;
  return win.Capacitor.Plugins?.MechanicCall || null;
}

function formatTimer(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function MechanicCallListener() {
  const { user, companySlug } = useAuth();
  const router = useRouter();

  const [activeCall, setActiveCall] = useState<PendingCallPayload | null>(null);
  const [phase, setPhase] = useState<'IDLE' | 'RINGING' | 'SPEAKING'>('IDLE');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [nativeStatus, setNativeStatus] = useState<NativeCallStatus | null>(null);
  const [dismissedSetupBanner, setDismissedSetupBanner] = useState(false);

  const activeCallRef = useRef<PendingCallPayload | null>(null);
  const phaseRef = useRef<'IDLE' | 'RINGING' | 'SPEAKING'>('IDLE');
  const ringStartedAtRef = useRef<number>(0);
  const answeredAtRef = useRef<number>(0);
  const attendSecondsRef = useRef<number | null>(null);
  const handledAttemptsRef = useRef<Set<string>>(new Set());

  const audioCtxRef = useRef<AudioContext | null>(null);
  const ringIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const ringTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const speechFallbackRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    activeCallRef.current = activeCall;
  }, [activeCall]);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  const postCallEvent = useCallback(
    async (payload: {
      callId: string;
      attemptId: string;
      attemptNumber: number;
      event: 'RING_STARTED' | 'ANSWERED' | 'ENDED';
      outcome?: string;
      attendSeconds?: number | null;
      listenSeconds?: number | null;
    }) => {
      try {
        await fetch('/api/mechanic-calls/events', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'x-company-slug': companySlug || 'esstee',
          },
          body: JSON.stringify({
            ...payload,
            clientPlatform: 'WEB',
            timestamp: new Date().toISOString(),
          }),
        });
      } catch {
        // Non-blocking telemetry
      }
    },
    [companySlug]
  );

  const stopRingAudio = useCallback(() => {
    if (ringIntervalRef.current) {
      clearInterval(ringIntervalRef.current);
      ringIntervalRef.current = null;
    }
    if (ringTimeoutRef.current) {
      clearTimeout(ringTimeoutRef.current);
      ringTimeoutRef.current = null;
    }
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(0);
      } catch {}
    }
    if (audioCtxRef.current) {
      try {
        audioCtxRef.current.close().catch(() => {});
      } catch {}
      audioCtxRef.current = null;
    }
  }, []);

  const stopSpeech = useCallback(() => {
    if (speechFallbackRef.current) {
      clearTimeout(speechFallbackRef.current);
      speechFallbackRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
    }
  }, []);

  const playRingBurst = useCallback(() => {
    if (typeof window === 'undefined') return;
    try {
      const AudioContextCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioContextCtor) return;
      if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
        audioCtxRef.current = new AudioContextCtor();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      const now = ctx.currentTime;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.18, now + 0.04);
      gain.gain.setValueAtTime(0.18, now + 0.75);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.85);
      gain.connect(ctx.destination);

      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      osc1.type = 'sine';
      osc2.type = 'sine';
      osc1.frequency.setValueAtTime(440, now);
      osc2.frequency.setValueAtTime(480, now);
      osc1.connect(gain);
      osc2.connect(gain);
      osc1.start(now);
      osc2.start(now);
      osc1.stop(now + 0.86);
      osc2.stop(now + 0.86);

      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate([350, 200, 350]);
      }
    } catch {
      // Browser autoplay restriction before first user gesture
    }
  }, []);

  const closeOverlay = useCallback(() => {
    stopRingAudio();
    stopSpeech();
    setActiveCall(null);
    setPhase('IDLE');
    setElapsedSec(0);
    activeCallRef.current = null;
    phaseRef.current = 'IDLE';
  }, [stopRingAudio, stopSpeech]);

  const finishCall = useCallback(
    async (
      outcome: 'ANSWERED_AUTO_CUT' | 'ANSWERED_HUNG_UP' | 'MISSED' | 'DECLINED',
      shouldOpenTicket: boolean
    ) => {
      const call = activeCallRef.current;
      if (!call) return;

      const listenSec =
        outcome === 'ANSWERED_AUTO_CUT' || outcome === 'ANSWERED_HUNG_UP'
          ? Math.max(1, Math.round((Date.now() - answeredAtRef.current) / 1000))
          : 0;
      const attendSec = attendSecondsRef.current;
      const targetUrl = call.ticketUrl;

      closeOverlay();

      await postCallEvent({
        callId: call.callId,
        attemptId: call.attemptId,
        attemptNumber: call.attemptNumber,
        event: 'ENDED',
        outcome,
        attendSeconds: attendSec,
        listenSeconds: listenSec,
      });

      if (shouldOpenTicket && targetUrl) {
        router.push(targetUrl);
      }
    },
    [closeOverlay, postCallEvent, router]
  );

  const startRinging = useCallback(
    (incoming: PendingCallPayload) => {
      if (handledAttemptsRef.current.has(incoming.attemptId)) return;
      if (activeCallRef.current && phaseRef.current !== 'IDLE') return;

      handledAttemptsRef.current.add(incoming.attemptId);
      ringStartedAtRef.current = Date.now();
      answeredAtRef.current = 0;
      attendSecondsRef.current = null;

      setActiveCall(incoming);
      setPhase('RINGING');
      setElapsedSec(0);
      activeCallRef.current = incoming;
      phaseRef.current = 'RINGING';

      postCallEvent({
        callId: incoming.callId,
        attemptId: incoming.attemptId,
        attemptNumber: incoming.attemptNumber,
        event: 'RING_STARTED',
      });

      playRingBurst();
      ringIntervalRef.current = setInterval(playRingBurst, 2200);

      const timeoutMs = Math.max(15, incoming.ringTimeoutSeconds || 40) * 1000;
      ringTimeoutRef.current = setTimeout(() => {
        if (phaseRef.current === 'RINGING') {
          finishCall('MISSED', false);
        }
      }, timeoutMs);
    },
    [finishCall, playRingBurst, postCallEvent]
  );

  const handleAnswer = useCallback(() => {
    const call = activeCallRef.current;
    if (!call || phaseRef.current !== 'RINGING') return;

    stopRingAudio();
    const now = Date.now();
    const attendSec = Math.max(0, Math.round((now - ringStartedAtRef.current) / 1000));
    answeredAtRef.current = now;
    attendSecondsRef.current = attendSec;

    setPhase('SPEAKING');
    setElapsedSec(0);
    phaseRef.current = 'SPEAKING';

    postCallEvent({
      callId: call.callId,
      attemptId: call.attemptId,
      attemptNumber: call.attemptNumber,
      event: 'ANSWERED',
      attendSeconds: attendSec,
    });

    // Speak issue via Web Speech API and auto-cut when finished
    const estimatedMs = Math.min(35000, Math.max(6000, call.voiceScript.length * 85));
    let completed = false;
    const triggerAutoCut = () => {
      if (completed || phaseRef.current !== 'SPEAKING') return;
      completed = true;
      setTimeout(() => {
        if (phaseRef.current === 'SPEAKING') {
          finishCall('ANSWERED_AUTO_CUT', !call.isTest);
        }
      }, 900);
    };

    speechFallbackRef.current = setTimeout(triggerAutoCut, estimatedMs + 4000);

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(call.voiceScript);
        utter.lang = 'en-IN';
        utter.rate = 0.95;
        utter.pitch = 1;
        utter.volume = 1;
        utter.onend = triggerAutoCut;
        utter.onerror = triggerAutoCut;
        window.speechSynthesis.speak(utter);
      } catch {
        // Fallback timer will auto-cut
      }
    }
  }, [finishCall, postCallEvent, stopRingAudio]);

  // Live 1-second call timer while ringing or speaking
  useEffect(() => {
    if (phase === 'IDLE') return;
    const t = setInterval(() => {
      const origin = phase === 'SPEAKING' ? answeredAtRef.current : ringStartedAtRef.current;
      if (origin > 0) {
        setElapsedSec(Math.max(0, Math.floor((Date.now() - origin) / 1000)));
      }
    }, 500);
    return () => clearInterval(t);
  }, [phase]);

  // 1. Native Android APK Bridge: start persistent Foreground Service when logged in
  useEffect(() => {
    const plugin = getNativeMechanicCallPlugin();
    if (!plugin) return;

    if (!user) {
      plugin.stopMonitoring?.().catch(() => {});
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/auth/native-session', {
          credentials: 'include',
          cache: 'no-store',
        });
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (!data?.authenticated || !data?.token || cancelled) return;

        const status = await plugin.startMonitoring?.({
          apiBaseUrl: window.location.origin,
          authToken: data.token,
          companySlug: data.companySlug || user.companySlug || 'esstee',
          userUid: data.user?.uid || user.uid,
          userName: data.user?.name || user.name,
          userRole: data.user?.role || user.role,
        });
        if (!cancelled && status) {
          setNativeStatus(status);
        }
      } catch {
        // Non-blocking native bridge init
      }
    })();

    const refreshNativeStatus = () => {
      plugin.getStatus?.().then((st) => {
        if (!cancelled && st) setNativeStatus(st);
      }).catch(() => {});
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        refreshNativeStatus();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', refreshNativeStatus);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', refreshNativeStatus);
    };
  }, [user]);

  // 2. Web Browser Real-Time SSE Stream (only runs when NOT inside native Android APK)
  useEffect(() => {
    if (!user || typeof window === 'undefined') return;
    if (getNativeMechanicCallPlugin()) return; // Native Foreground Service handles APK calls

    let disposed = false;
    let es: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let fallbackPollTimer: ReturnType<typeof setInterval> | null = null;

    const handleActiveLoopsUpdate = (activeLoopTicketIds: string[]) => {
      const current = activeCallRef.current;
      if (!current || current.isTest) return;
      if (!activeLoopTicketIds.includes(current.ticketId)) {
        closeOverlay();
      }
    };

    const pollOnce = async () => {
      if (disposed) return;
      try {
        const res = await fetch('/api/mechanic-calls/pending', {
          credentials: 'include',
          cache: 'no-store',
          headers: { 'x-company-slug': user.companySlug || 'esstee' },
        });
        if (!res.ok || disposed) return;
        const data = await res.json();
        if (Array.isArray(data?.activeLoopTicketIds)) {
          handleActiveLoopsUpdate(data.activeLoopTicketIds);
        }
        if (data?.dueCall) {
          startRinging(data.dueCall);
        }
      } catch {
        // Ignore transient offline polls
      }
    };

    const connectStream = () => {
      if (disposed) return;
      try {
        es = new EventSource('/api/mechanic-calls/stream', { withCredentials: true });
        es.addEventListener('incoming_call', (evt) => {
          try {
            const payload = JSON.parse((evt as MessageEvent).data) as PendingCallPayload;
            if (payload?.callId && payload?.attemptId) {
              startRinging(payload);
            }
          } catch {}
        });
        es.addEventListener('active_loops', (evt) => {
          try {
            const payload = JSON.parse((evt as MessageEvent).data) as {
              activeLoopTicketIds?: string[];
            };
            if (Array.isArray(payload?.activeLoopTicketIds)) {
              handleActiveLoopsUpdate(payload.activeLoopTicketIds);
            }
          } catch {}
        });
        es.onerror = () => {
          if (es) {
            es.close();
            es = null;
          }
          if (!disposed) {
            reconnectTimer = setTimeout(connectStream, 3000);
          }
        };
      } catch {
        reconnectTimer = setTimeout(connectStream, 5000);
      }
    };

    pollOnce();
    connectStream();
    fallbackPollTimer = setInterval(pollOnce, 12000);

    return () => {
      disposed = true;
      if (es) es.close();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (fallbackPollTimer) clearInterval(fallbackPollTimer);
    };
  }, [user, closeOverlay, startRinging]);

  useEffect(() => {
    return () => {
      stopRingAudio();
      stopSpeech();
    };
  }, [stopRingAudio, stopSpeech]);

  const needsOverlayPermission = Boolean(
    user &&
      nativeStatus &&
      !dismissedSetupBanner &&
      (nativeStatus.canDrawOverlays === false || nativeStatus.canUseFullScreenIntent === false)
  );

  if (!activeCall || phase === 'IDLE') {
    if (!needsOverlayPermission) return null;
    const plugin = getNativeMechanicCallPlugin();
    return (
      <div className="fixed bottom-4 left-3 right-3 z-[9000] max-w-md mx-auto bg-slate-900 text-white rounded-2xl border border-amber-400/50 shadow-2xl p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <p className="text-xs font-extrabold uppercase tracking-wider text-amber-300">
                Enable Instant Direct Calls
              </p>
              <p className="text-[11px] text-slate-300 mt-0.5 leading-snug">
                Allow GEAR TRACK to pop up breakdown calls directly on screen without swiping notifications.
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Dismiss call permission reminder"
            onClick={() => setDismissedSetupBanner(true)}
            className="text-slate-400 hover:text-white p-1"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex flex-wrap gap-2">
          {nativeStatus?.canDrawOverlays === false && (
            <button
              type="button"
              onClick={() => plugin?.openOverlaySettings?.()}
              className="flex-1 py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
            >
              Allow Display Over Apps
            </button>
          )}
          {nativeStatus?.canUseFullScreenIntent === false && (
            <button
              type="button"
              onClick={() => plugin?.openFullScreenIntentSettings?.()}
              className="flex-1 py-2 px-3 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold cursor-pointer"
            >
              Allow Full-Screen Calls
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Incoming breakdown voice call"
      className="fixed inset-0 z-[9999] bg-slate-950/95 backdrop-blur-md flex items-center justify-center p-4 text-white"
    >
      <div className="w-full max-w-md rounded-3xl bg-gradient-to-b from-slate-900 to-slate-950 border border-slate-700/80 shadow-2xl p-6 sm:p-8 flex flex-col items-center text-center space-y-6">
        {/* Top status badge */}
        <div className="flex items-center gap-2">
          <span
            className={`px-3 py-1 rounded-full text-[11px] font-extrabold uppercase tracking-widest border ${
              activeCall.urgency === 'CRITICAL'
                ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                : 'bg-amber-500/20 text-amber-300 border-amber-500/40'
            }`}
          >
            {activeCall.isTest ? 'TEST CALL' : `${activeCall.urgency} BREAKDOWN`}
          </span>
          <span className="px-2.5 py-1 rounded-full text-[11px] font-mono font-bold bg-slate-800 text-slate-300 border border-slate-700">
            Attempt #{activeCall.attemptNumber}
          </span>
        </div>

        {/* Animated Call Avatar */}
        <div className="relative flex items-center justify-center my-2">
          <span
            className={`absolute w-28 h-28 rounded-full animate-ping opacity-25 ${
              phase === 'SPEAKING' ? 'bg-emerald-500' : 'bg-rose-500'
            }`}
          />
          <div
            className={`relative w-24 h-24 rounded-full flex items-center justify-center shadow-xl border-2 ${
              phase === 'SPEAKING'
                ? 'bg-emerald-600/30 border-emerald-400 text-emerald-300'
                : 'bg-rose-600/30 border-rose-400 text-rose-200'
            }`}
          >
            {phase === 'SPEAKING' ? (
              <Volume2 className="w-11 h-11 animate-pulse" />
            ) : (
              <Phone className="w-11 h-11 animate-bounce" />
            )}
          </div>
        </div>

        {/* Machine & Fault Details */}
        <div className="space-y-2 w-full">
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-emerald-400">
            {phase === 'SPEAKING' ? 'VOICE ANNOUNCEMENT PLAYING' : 'INCOMING BREAKDOWN CALL'}
          </p>
          <h2 className="text-3xl font-black font-mono tracking-tight text-white">
            {activeCall.machineId}
          </h2>
          <p className="text-sm font-semibold text-slate-300">{activeCall.machineName}</p>

          <div className="mt-3 p-4 rounded-2xl bg-slate-800/80 border border-slate-700/80 text-left space-y-2">
            <div className="flex items-center gap-2 text-xs text-emerald-300 font-bold">
              <MapPin className="w-4 h-4 shrink-0" />
              <span>
                {activeCall.unit} &bull; {activeCall.line}
                {activeCall.zone ? ` (${activeCall.zone})` : ''}
              </span>
            </div>
            <div className="flex items-start gap-2 text-xs text-amber-200 font-semibold">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{activeCall.faultCategory}</span>
            </div>
            {activeCall.faultDetails && (
              <div className="flex items-start gap-2 text-[11px] text-slate-300">
                <Wrench className="w-3.5 h-3.5 shrink-0 mt-0.5 text-slate-400" />
                <span>{activeCall.faultDetails}</span>
              </div>
            )}
          </div>
        </div>

        {/* Live Timer */}
        <div className="font-mono text-lg font-extrabold tabular-nums text-slate-200">
          {phase === 'SPEAKING'
            ? `Listening • ${formatTimer(elapsedSec)}`
            : `Ringing • ${formatTimer(elapsedSec)}`}
        </div>

        {/* Action Buttons */}
        {phase === 'RINGING' ? (
          <div className="grid grid-cols-2 gap-4 w-full pt-2">
            <button
              type="button"
              onClick={() => finishCall('DECLINED', false)}
              className="py-4 px-5 rounded-2xl bg-rose-600 hover:bg-rose-700 active:scale-95 text-white font-bold text-sm flex items-center justify-center gap-2 shadow-lg cursor-pointer transition"
            >
              <PhoneOff className="w-5 h-5" />
              <span>Decline</span>
            </button>
            <button
              type="button"
              onClick={handleAnswer}
              className="py-4 px-5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-bold text-sm flex items-center justify-center gap-2 shadow-lg cursor-pointer transition"
            >
              <Phone className="w-5 h-5" />
              <span>Answer</span>
            </button>
          </div>
        ) : (
          <div className="w-full space-y-2.5 pt-2">
            <p className="text-[11px] text-slate-400">
              Call will automatically end after the voice message and open the repair ticket.
            </p>
            <button
              type="button"
              onClick={() => finishCall('ANSWERED_HUNG_UP', !activeCall.isTest)}
              className="w-full py-4 px-5 rounded-2xl bg-rose-600 hover:bg-rose-700 active:scale-95 text-white font-bold text-sm flex items-center justify-center gap-2 shadow-lg cursor-pointer transition"
            >
              <PhoneOff className="w-5 h-5" />
              <span>End Call &amp; Open Ticket</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
