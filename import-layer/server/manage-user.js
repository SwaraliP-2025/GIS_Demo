import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { hashPassword, isValidRole, normalizeUsername } from './auth.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(__dirname, 'data');
const usersFile = path.join(dataDir, 'users.json');
const [rawUsername, role] = process.argv.slice(2);
const username = normalizeUsername(rawUsername);

function readHidden(prompt) {
  if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== 'function') {
    throw new Error('Run this command in an interactive terminal so the password can be entered securely.');
  }
  return new Promise((resolve, reject) => {
    const input = process.stdin;
    let value = '';
    const cleanup = () => {
      input.removeListener('data', onData);
      input.setRawMode(false);
      input.pause();
      process.stdout.write('\n');
    };
    const onData = (chunk) => {
      for (const char of chunk.toString()) {
        if (char === '\u0003') {
          cleanup();
          reject(new Error('Cancelled.'));
          return;
        }
        if (char === '\r' || char === '\n') {
          cleanup();
          resolve(value);
          return;
        }
        if (char === '\u007f' || char === '\b') {
          value = value.slice(0, -1);
        } else if (char >= ' ' && char <= '~') {
          value += char;
        }
      }
    };
    process.stdout.write(prompt);
    input.setRawMode(true);
    input.resume();
    input.on('data', onData);
  });
}

async function main() {
  if (!/^[a-z0-9._-]{3,48}$/.test(username)) {
    throw new Error('Username must be 3-48 characters: letters, numbers, dot, underscore or hyphen.');
  }
  if (!isValidRole(role)) {
    throw new Error('Role must be admin, officer, or viewer.');
  }
  const password = await readHidden('New password (minimum 12 characters): ');
  if (password.length < 12) throw new Error('Password must be at least 12 characters.');

  fs.mkdirSync(dataDir, { recursive: true });
  const store = fs.existsSync(usersFile)
    ? JSON.parse(fs.readFileSync(usersFile, 'utf8'))
    : { users: {} };
  store.users ||= {};
  if (store.users[username]) throw new Error(`Account "${username}" already exists.`);
  const credentials = await hashPassword(password);
  store.users[username] = {
    username,
    role,
    ...credentials,
    createdAt: new Date().toISOString(),
  };
  const temporaryFile = `${usersFile}.${process.pid}.tmp`;
  fs.writeFileSync(temporaryFile, `${JSON.stringify(store, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  fs.renameSync(temporaryFile, usersFile);
  console.log(`Created ${role} account "${username}".`);
}

main().catch((error) => {
  console.error(error.message || String(error));
  process.exitCode = 1;
});
