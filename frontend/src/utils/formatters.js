/**
 * Formats an integer kobo amount as Nigerian Naira (NGN).
 * @param {number | string} kobo
 * @returns {string}
 */
export function formatNairaFromKobo(kobo) {
  const naira = Number(kobo || 0) / 100;
  return new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: 'NGN',
    maximumFractionDigits: 2,
  }).format(naira);
}

/**
 * Formats an ISO timestamp into a concise relative sync label (e.g. "3 mins ago").
 * @param {string | undefined | null} isoDate
 * @returns {string}
 */
export function formatRelativeSync(isoDate) {
  if (!isoDate) return 'Never synced';
  const diffMs = Date.now() - new Date(isoDate).getTime();
  if (Number.isNaN(diffMs) || diffMs < 0) return 'Just now';

  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins === 1) return '1 min ago';
  if (mins < 60) return `${mins} mins ago`;

  const hours = Math.floor(mins / 60);
  if (hours === 1) return '1 hr ago';
  if (hours < 24) return `${hours} hrs ago`;

  const days = Math.floor(hours / 24);
  return days === 1 ? '1 day ago' : `${days} days ago`;
}
