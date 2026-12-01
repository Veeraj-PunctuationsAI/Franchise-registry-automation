import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const usersPath = resolve(__dirname, 'users.json');

/**
 * Load QA user credentials from config/users.json.
 * @returns {Array<{key: string, label: string, username: string, password: string}>}
 */
function loadUsers() {
  if (!existsSync(usersPath)) {
    throw new Error(
      'config/users.json not found. Copy config/users.example.json to config/users.json and fill in the QA credentials.'
    );
  }
  const data = JSON.parse(readFileSync(usersPath, 'utf-8'));
  if (!Array.isArray(data.users) || data.users.length === 0) {
    throw new Error('config/users.json must contain a non-empty "users" array.');
  }
  return data.users;
}

export const users = loadUsers();

/**
 * @param {string} key
 * @returns {{key: string, label: string, username: string, password: string} | undefined}
 */
export function getUserByKey(key) {
  return users.find((u) => u.key === key);
}
