import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  categorizeTransaction,
  cleanNigerianNarration,
} from '../src/utils/categorizer.js';

describe('Nigerian narration cleaner & categorizer', () => {
  it('strips Nigerian banking prefixes and long session reference numbers', () => {
    const raw = 'NIP/TRF/0000132312091322123456789012345 CHICKEN REPUBLIC LEKKI';
    assert.equal(cleanNigerianNarration(raw), 'CHICKEN REPUBLIC LEKKI');
  });

  it('prioritizes user custom merchant_rules over built-in rules', async () => {
    const result = await categorizeTransaction(
      'POS/TRANSFER TO CHICKEN REPUBLIC',
      [{ keyword: 'CHICKEN REPUBLIC', category: 'Groceries & Shopping' }]
    );
    assert.equal(result.merchant, 'CHICKEN REPUBLIC');
    assert.equal(result.category, 'Groceries & Shopping');
  });

  it('matches built-in Nigerian merchant patterns accurately', async () => {
    const cases = [
      ['POS/BOLT RIDE LAGOS', 'Transport & Fuel'],
      ['WEB/IKEDC PREPAID TOKEN 123456789012', 'Bills & Utilities'],
      ['MOB/MTN VTU DATA TOPUP', 'Airtime & Data'],
      ['NIP CHARGE + VAT', 'Bank Charges & Levies'],
      ['POS/SHOPRITE IKEJA CITY MALL', 'Groceries & Shopping'],
    ];

    for (const [narration, expectedCategory] of cases) {
      const res = await categorizeTransaction(narration, []);
      assert.equal(res.category, expectedCategory, `Expected ${narration} -> ${expectedCategory}`);
    }
  });

  it('uses Gemini AI fallback for unknown narrations and sanitizes unknown categories', async () => {
    const mockAiClient = {
      models: {
        generateContent: async () => ({
          text: '{"merchant":"Amala Skye","category":"Food & Dining"}',
        }),
      },
    };

    const res = await categorizeTransaction('NIP/ADEWALE ENTERPRISES 9988776655', [], {
      aiClient: mockAiClient,
    });
    assert.deepEqual(res, { merchant: 'Amala Skye', category: 'Food & Dining' });

    const invalidCatAi = {
      models: {
        generateContent: async () => ({
          text: '{"merchant":"Mystery Store","category":"Random Invalid Category"}',
        }),
      },
    };
    const fallback = await categorizeTransaction('POS/MYSTERY STORE', [], {
      aiClient: invalidCatAi,
    });
    assert.equal(fallback.category, 'Uncategorized');
  });
});
