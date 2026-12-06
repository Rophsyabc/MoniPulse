import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from '../config/db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const schemaPath = path.resolve(__dirname, '../../sql/schema.sql');

async function main() {
  const sql = fs.readFileSync(schemaPath, 'utf8');
  try {
    await pool.query(sql);
    console.log('Successfully applied schema.sql to PostgreSQL.');
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Failed to apply schema.sql:', err);
  process.exit(1);
});
