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

declare global {
  interface Window {
    __gearTrackHandleBack?: () => boolean;
  }
}

function isElementVisible(el: Element | null): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  const style = window.getComputedStyle(el);
  return style.display !== 'none' && style.visibility !== 'hidden' && el.getClientRects().length > 0;
}

/**
 * NativePushRegistration
 * Registers Android hardware-back coordination and FCM push notifications when running
 * inside a Capacitor Android APK shell. Safely no-ops push registration on web browsers.
 */
export function NativePushRegistration() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const registeredRef = useRef(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    window.__gearTrackHandleBack = () => {
      const backEvent = new CustomEvent('geartrack-back', { cancelable: true });
      if (!window.dispatchEvent(backEvent)) {
        return true;
      }

      const notifPanel =
        document.getElementById('workspace-notification-panel') ||
        document.querySelector('.workspace-notification-panel');
      if (isElementVisible(notifPanel)) {
        document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
        return true;
      }

      const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"], [aria-modal="true"]');
      for (let i = dialogs.length - 1; i >= 0; i -= 1) {
        const dialog = dialogs[i];
        if (isElementVisible(dialog)) {
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
          const closeBtn = dialog.querySelector(
            'button[aria-label*="Close" i], button[aria-label*="Dismiss" i], button[title*="Close" i]'
          );
          if (closeBtn instanceof HTMLElement) {
            closeBtn.click();
          }
          return true;
        }
      }

      const mobileNav = document.getElementById('mobile-navigation');
      if (isElementVisible(mobileNav)) {
        const closeBtn = mobileNav.querySelector('button[aria-label="Close navigation"]');
        if (closeBtn instanceof HTMLElement) {
          closeBtn.click();
          return true;
        }
      }

      return false;
    };

    return () => {
      delete window.__gearTrackHandleBack;
    };
  }, []);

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
