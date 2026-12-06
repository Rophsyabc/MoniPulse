import { Capacitor } from '@capacitor/core';
import { clearSession, getSession, saveSession } from './tokenStorage';

function resolveApiUrl() {
  const configured = import.meta.env.VITE_API_URL;
  if (configured) return configured.replace(/\/+$/, '');

  if (!Capacitor.isNativePlatform() && typeof window !== 'undefined') {
    const { hostname } = window.location;
    if (hostname !== 'localhost' && hostname !== '127.0.0.1') {
      return '';
    }
  }

  return 'http://localhost:4000';
}

export const API_URL = resolveApiUrl();

let inflightRefresh = null;

async function refreshAccessToken() {
  if (inflightRefresh) return inflightRefresh;

  inflightRefresh = (async () => {
    const { refreshToken, email } = await getSession();
    if (!refreshToken) return null;

    const res = await fetch(`${API_URL}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });

    if (!res.ok) {
      await clearSession();
      return null;
    }

    const data = await res.json();
    await saveSession({
      accessToken: data.accessToken,
      refreshToken: data.refreshToken,
      email,
    });
    return data.accessToken;
  })();

  try {
    return await inflightRefresh;
  } finally {
    inflightRefresh = null;
  }
}

/**
 * Authenticated fetch wrapper that injects the Bearer token and silently refreshes
 * expired 15-minute access tokens using the stored refresh token.
 */
export async function apiFetch(path, options = {}, { onAuthExpired } = {}) {
  const { accessToken } = await getSession();
  const headers = {
    ...(options.headers || {}),
    ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
  };

  let res = await fetch(`${API_URL}${path}`, { ...options, headers });

  if (res.status === 401 && path !== '/api/auth/refresh') {
    const newAccessToken = await refreshAccessToken();
    if (newAccessToken) {
      res = await fetch(`${API_URL}${path}`, {
        ...options,
        headers: {
          ...(options.headers || {}),
          Authorization: `Bearer ${newAccessToken}`,
        },
      });
    } else if (onAuthExpired) {
      onAuthExpired();
    }
  }

  return res;
}
