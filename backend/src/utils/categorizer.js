import { GoogleGenAI } from '@google/genai';

export const CATEGORIES = [
  'Food & Dining',
  'Transport & Fuel',
  'Bills & Utilities',
  'Groceries & Shopping',
  'Airtime & Data',
  'Bank Charges & Levies',
  'Transfers Out',
  'Uncategorized',
];

// Fast local rules for common Nigerian merchants & bank fees
const NIGERIA_KEYWORD_RULES = [
  {
    pattern: /\b(BOLT|UBER|INDRIVE|GIGM|GUO|TOTALENERGIES|TOTAL|MOBIL|NNPC|OANDO|ARDVA|FUEL)\b/i,
    category: 'Transport & Fuel',
  },
  {
    pattern: /\b(CHICKEN REPUBLIC|DOMINOS|KFC|BUKKA|KILIMANJARO|CHOWDECK|GLOVO|TANTALIZERS|SWEET SENSATION)\b/i,
    category: 'Food & Dining',
  },
  {
    pattern: /\b(SHOPRITE|SPAR|JUST RITE|FOODCO|JUMIA|KONGA|EBANO|HUBMART|PRINCE EBEANO)\b/i,
    category: 'Groceries & Shopping',
  },
  {
    pattern: /\b(IKEDC|EKEDC|IBEDC|AEDC|BEDC|EEDC|DSTV|GOTV|SPECTRANET|SMILE|STARLINK|LAWMA)\b/i,
    category: 'Bills & Utilities',
  },
  {
    pattern: /\b(MTN|AIRTEL|GLO|9MOBILE|VTU|AIRTIME|DATA)\b/i,
    category: 'Airtime & Data',
  },
  {
    pattern: /\b(SMS ALERT|STAMP DUTY|EMTL|CARD MAINT|VAT|NIP CHARGE|TRANSFER FEE|ELECTRONIC MONEY TRANSFER LEVY)\b/i,
    category: 'Bank Charges & Levies',
  },
];

let cachedAiClient = null;
let cachedAiKey = null;

function getAiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.startsWith('replace_with_')) {
    return null;
  }
  if (!cachedAiClient || cachedAiKey !== apiKey) {
    cachedAiClient = new GoogleGenAI({ apiKey });
    cachedAiKey = apiKey;
  }
  return cachedAiClient;
}

/**
 * Strips Nigerian banking transfer prefixes (NIP/, POS/, TRF/, etc.) and long numeric session IDs.
 * @param {string} raw
 * @returns {string}
 */
export function cleanNigerianNarration(raw) {
  return String(raw ?? '')
    .replace(/^(?:(?:NIP|TRF|POS|WEB|MOB|USSD|FIP)[/\-\s]+)+/gi, '')
    .replace(/\b\d{10,}\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Categorizes a Nigerian bank narration using:
 * 1) user's learned custom rules, 2) built-in Nigerian merchant patterns, 3) Gemini 2.5 Flash fallback.
 * @param {string} rawNarration
 * @param {Array<{keyword: string, category: string}>} userCustomRules
 * @param {{ aiClient?: { models: { generateContent: Function } } }} [options]
 * @returns {Promise<{ merchant: string, category: string }>}
 */
export async function categorizeTransaction(rawNarration, userCustomRules = [], options = {}) {
  const cleaned = cleanNigerianNarration(rawNarration);
  const upperCleaned = cleaned.toUpperCase();
  const fallbackMerchant = (cleaned || String(rawNarration ?? '')).slice(0, 40) || 'Unknown';

  // 1. Check user's custom saved rules first
  for (const rule of userCustomRules) {
    if (rule?.keyword && upperCleaned.includes(rule.keyword.toUpperCase())) {
      return { merchant: rule.keyword, category: rule.category };
    }
  }

  // 2. Check built-in Nigerian merchant patterns
  for (const rule of NIGERIA_KEYWORD_RULES) {
    if (rule.pattern.test(cleaned)) {
      return { merchant: fallbackMerchant, category: rule.category };
    }
  }

  // 3. Fallback to Gemini 2.5 Flash for unclear narrations
  const aiClient = options.aiClient ?? getAiClient();
  if (!aiClient) {
    return { merchant: fallbackMerchant, category: 'Uncategorized' };
  }

  try {
    const prompt =
      `Analyze this Nigerian bank transaction narration: "${cleaned}". ` +
      `Extract a short clean merchant/recipient name and assign ONE category from: ${CATEGORIES.join(', ')}. ` +
      `Respond strictly in JSON: {"merchant": "Name", "category": "Category"}`;

    const response = await aiClient.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: prompt,
      config: { responseMimeType: 'application/json' },
    });

    const rawText = (response.text ?? '').replace(/^```json\s*|\s*```$/g, '').trim();
    const parsed = JSON.parse(rawText);

    return {
      merchant: (parsed.merchant || fallbackMerchant).slice(0, 60),
      category: CATEGORIES.includes(parsed.category) ? parsed.category : 'Uncategorized',
    };
  } catch (err) {
    console.error('AI Categorization fallback failed:', err.message);
    return { merchant: fallbackMerchant, category: 'Uncategorized' };
  }
}
