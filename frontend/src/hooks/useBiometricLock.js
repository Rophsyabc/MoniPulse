import { useCallback, useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { BiometricAuth } from '@aparajita/capacitor-biometric-auth';

/**
 * Enforces Android fingerprint / device credential lock on launch and whenever
 * the app returns from background. Automatically unlocks on web browsers.
 * @param {boolean} isLoggedIn
 */
export function useBiometricLock(isLoggedIn) {
  const [isLocked, setIsLocked] = useState(Capacitor.isNativePlatform());

  const unlockApp = useCallback(async () => {
    if (!Capacitor.isNativePlatform()) {
      setIsLocked(false);
      return;
    }

    try {
      const info = await BiometricAuth.checkBiometry();
      if (!info.isAvailable) {
        setIsLocked(false);
        return;
      }

      await BiometricAuth.authenticate({
        reason: 'Unlock NairaExpense to view your accounts',
        cancelTitle: 'Cancel',
        allowDeviceCredential: true,
      });

      setIsLocked(false);
    } catch (err) {
      console.warn('Biometric unlock failed or cancelled:', err);
      setIsLocked(true);
    }
  }, []);

  useEffect(() => {
    if (!isLoggedIn || !Capacitor.isNativePlatform()) {
      setIsLocked(false);
      return undefined;
    }

    unlockApp();

    const listenerPromise = CapApp.addListener('appStateChange', ({ isActive }) => {
      if (!isActive) {
        setIsLocked(true);
      } else {
        unlockApp();
      }
    });

    return () => {
      listenerPromise.then((handle) => handle.remove());
    };
  }, [isLoggedIn, unlockApp]);

  return { isLocked, unlockApp };
}
