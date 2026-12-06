import crypto from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH_BYTES = 12;

/**
 * Validates and returns the 32-byte AES-256 master key from ENCRYPTION_KEY.
 * @returns {Buffer}
 */
function getMasterKey() {
  const hex = process.env.ENCRYPTION_KEY;
  if (!hex || !/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error('ENCRYPTION_KEY must be a 64-character hex string (32 bytes)');
  }
  return Buffer.from(hex, 'hex');
}

/**
 * Encrypts sensitive strings (e.g., Mono Account IDs) using AES-256-GCM.
 * Output format: "<ivHex>:<authTagHex>:<cipherHex>".
 * @param {string} plainText
 * @returns {string}
 */
export function encryptField(plainText) {
  if (typeof plainText !== 'string' || plainText.length === 0) {
    throw new Error('encryptField requires a non-empty string');
  }

  const key = getMasterKey();
  const iv = crypto.randomBytes(IV_LENGTH_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

  const encrypted = Buffer.concat([
    cipher.update(plainText, 'utf8'),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

/**
 * Decrypts AES-256-GCM payload produced by encryptField back to plain text.
 * @param {string} cipherPayload
 * @returns {string}
 */
export function decryptField(cipherPayload) {
  if (typeof cipherPayload !== 'string') {
    throw new Error('decryptField requires a valid payload string');
  }

  const parts = cipherPayload.split(':');
  if (parts.length !== 3) {
    throw new Error('Invalid encrypted payload format');
  }

  const [ivHex, authTagHex, encryptedHex] = parts;
  const key = getMasterKey();
  const decipher = crypto.createDecipheriv(
    ALGORITHM,
    key,
    Buffer.from(ivHex, 'hex')
  );
  decipher.setAuthTag(Buffer.from(authTagHex, 'hex'));

  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(encryptedHex, 'hex')),
    decipher.final(),
  ]);

  return decrypted.toString('utf8');
}

/**
 * Computes a deterministic SHA-256 hex digest for indexed lookups without decrypting rows.
 * @param {string} value
 * @returns {string}
 */
export function hashIdentifier(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}
