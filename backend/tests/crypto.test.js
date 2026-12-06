import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { decryptField, encryptField, hashIdentifier } from '../src/utils/crypto.js';

describe('AES-256-GCM encryption & SHA-256 hashing', () => {
  const validHexKey = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

  it('encrypts and decrypts a Mono Account ID with unique random IVs', () => {
    process.env.ENCRYPTION_KEY = validHexKey;
    const monoId = '66141b98aaa34e17e8cfdb76';

    const cipherA = encryptField(monoId);
    const cipherB = encryptField(monoId);

    assert.notEqual(cipherA, cipherB);
    assert.equal(cipherA.split(':').length, 3);
    assert.equal(decryptField(cipherA), monoId);
    assert.equal(decryptField(cipherB), monoId);
  });

  it('rejects tampered ciphertext via GCM auth tag verification', () => {
    process.env.ENCRYPTION_KEY = validHexKey;
    const cipher = encryptField('mono_acc_12345');
    const [iv, tag, data] = cipher.split(':');
    const flipped = `${data.slice(0, -2)}${data.endsWith('00') ? 'ff' : '00'}`;

    assert.throws(() => decryptField(`${iv}:${tag}:${flipped}`));
  });

  it('validates ENCRYPTION_KEY length and hex format', () => {
    process.env.ENCRYPTION_KEY = 'too-short';
    assert.throws(() => encryptField('test'), /64-character hex/);
    process.env.ENCRYPTION_KEY = validHexKey;
  });

  it('computes deterministic SHA-256 identifier hashes', () => {
    const h1 = hashIdentifier('66141b98aaa34e17e8cfdb76');
    const h2 = hashIdentifier('66141b98aaa34e17e8cfdb76');
    assert.equal(h1, h2);
    assert.equal(h1.length, 64);
  });
});
