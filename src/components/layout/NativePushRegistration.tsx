'use client';

import { useEffect, useRef } from 'react';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';

interface CapacitorPushPlugin {
  requestPermissions?: () => Promise<{ receive: string }>;
  register?: () => Promise<void>;
  addListener?: (
    event: string,
    callback: (data: Record<string, unknown>) => void
  ) => Promise<{ remove: () => Promise<void> }>;
}

/**
 * NativePushRegistration
 * Registers FCM push notifications when running inside a Capacitor Android APK shell.
 * Safely no-ops on standard desktop/mobile web browsers.
 */
export function NativePushRegistration() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const registeredRef = useRef(false);

  useEffect(() => {
    if (!user || registeredRef.current || typeof window === 'undefined') return;

    const win = window as unknown as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        getPlatform?: () => string;
        Plugins?: {
          PushNotifications?: CapacitorPushPlugin;
        };
      };
    };

    const capacitor = win.Capacitor;
    if (!capacitor?.isNativePlatform?.()) return;

    const pushPlugin = capacitor.Plugins?.PushNotifications;
    if (!pushPlugin?.requestPermissions || !pushPlugin?.register) return;

    registeredRef.current = true;
    const handles: Array<{ remove: () => Promise<void> }> = [];

    (async () => {
      try {
        const perm = await pushPlugin.requestPermissions!();
        if (perm?.receive !== 'granted') return;

        if (pushPlugin.addListener) {
          const tokenHandle = await pushPlugin.addListener('registration', (tokenData) => {
            const tokenValue = typeof tokenData?.value === 'string' ? tokenData.value : '';
            if (tokenValue) {
              try {
                localStorage.setItem('cmms_fcm_token', tokenValue);
              } catch {
                // Ignore storage quota errors
              }
            }
          });
          handles.push(tokenHandle);

          const notifHandle = await pushPlugin.addListener('pushNotificationReceived', (notification) => {
            const title = typeof notification?.title === 'string' ? notification.title : 'Plant Alert';
            const body = typeof notification?.body === 'string' ? notification.body : '';
            showToast(body ? `${title}: ${body}` : title, 'warning');
          });
          handles.push(notifHandle);
        }

        await pushPlugin.register!();
      } catch {
        // Ignore native bridge registration errors outside Android build
      }
    })();

    return () => {
      handles.forEach((h) => {
        h.remove().catch(() => {});
      });
    };
  }, [user, showToast]);

  return null;
}
