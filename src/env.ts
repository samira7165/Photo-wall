/**
 * Loads settings from a `.env` file in the project folder (PORT, ADMIN_PASSWORD,
 * PRINT_AGENT_KEY, HOT_FOLDER), so they work whether they are set in the host's
 * environment-variable settings or in a `.env` file. Values already set in the
 * environment win over the file. No file: nothing happens.
 *
 * Imported first in main.ts, before anything reads process.env.
 */
import { existsSync } from 'fs';
import { join } from 'path';

const file = join(process.cwd(), '.env');
const load = (process as unknown as { loadEnvFile?: (path: string) => void }).loadEnvFile;

if (existsSync(file)) {
  if (typeof load === 'function') {
    load(file);
    console.log('Loaded settings from .env');
  } else {
    console.warn('Found .env but this Node.js version cannot read it (needs 20.12 or newer). Set the values as environment variables instead.');
  }
}
