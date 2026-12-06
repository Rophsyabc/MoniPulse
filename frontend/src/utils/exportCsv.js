import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

function escapeCsvCell(value) {
  const str = String(value ?? '');
  const escaped = str.replace(/"/g, '""');
  return `"${escaped}"`;
}

/**
 * Exports transactions as a UTF-8 CSV statement.
 * Uses native Android Share sheet via Capacitor Filesystem on mobile, and Blob download on web.
 */
export async function exportTransactionsCsv(transactions, filename = 'naira-expenses.csv') {
  const headers = [
    'Date',
    'Merchant / Description',
    'Category',
    'Type',
    'Amount (NGN)',
    'Source / Bank',
    'Internal Transfer',
    'Raw Narration',
  ];

  const rows = transactions.map((tx) => {
    const amountNaira = (Number(tx.amount_kobo || 0) / 100).toFixed(2);
    const signedAmount = tx.tx_type === 'debit' ? `-${amountNaira}` : amountNaira;
    const sourceLabel = tx.account_mask
      ? `${tx.bank_name} ${tx.account_mask}`
      : tx.bank_name || 'Cash Wallet';

    return [
      new Date(tx.tx_date).toISOString().split('T')[0],
      tx.clean_merchant || tx.raw_narration,
      tx.category,
      tx.tx_type,
      signedAmount,
      sourceLabel,
      tx.is_internal_transfer ? 'Yes' : 'No',
      tx.raw_narration,
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  const csvContent = [headers.map(escapeCsvCell).join(','), ...rows].join('\n');

  if (Capacitor.isNativePlatform()) {
    const saved = await Filesystem.writeFile({
      path: filename,
      data: csvContent,
      directory: Directory.Cache,
      encoding: Encoding.UTF8,
    });

    await Share.share({
      title: 'NairaExpense Statement',
      text: 'Exported expense statement (NGN)',
      url: saved.uri,
      dialogTitle: 'Share or Save CSV Statement',
    });
    return;
  }

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
