import { Preferences } from '@capacitor/preferences';

const ACCESS_TOKEN_KEY = 'naira_access_token';
const REFRESH_TOKEN_KEY = 'naira_refresh_token';
const USER_EMAIL_KEY = 'naira_user_email';

/**
 * Persists JWT session tokens using Capacitor Preferences (native SharedPreferences on Android).
 */
export async function saveSession({ accessToken, refreshToken, email }) {
  const tasks = [
    Preferences.set({ key: ACCESS_TOKEN_KEY, value: accessToken }),
    Preferences.set({ key: REFRESH_TOKEN_KEY, value: refreshToken }),
  ];
  if (email) {
    tasks.push(Preferences.set({ key: USER_EMAIL_KEY, value: email }));
  }
  await Promise.all(tasks);
}

export async function getSession() {
  const [accessRes, refreshRes, emailRes] = await Promise.all([
    Preferences.get({ key: ACCESS_TOKEN_KEY }),
    Preferences.get({ key: REFRESH_TOKEN_KEY }),
    Preferences.get({ key: USER_EMAIL_KEY }),
  ]);

  return {
    accessToken: accessRes.value || '',
    refreshToken: refreshRes.value || '',
    email: emailRes.value || '',
  };
}

export async function clearSession() {
  await Promise.all([
    Preferences.remove({ key: ACCESS_TOKEN_KEY }),
    Preferences.remove({ key: REFRESH_TOKEN_KEY }),
    Preferences.remove({ key: USER_EMAIL_KEY }),
  ]);
}
