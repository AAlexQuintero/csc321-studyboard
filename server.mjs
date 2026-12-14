import { createServer } from 'node:http';
import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { mkdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';

const deriveKey = promisify(scrypt);
const dataDir = process.env.DATA_DIR || 'data';
mkdirSync(dataDir, { recursive: true, mode: 0o700 });
const db = new DatabaseSync(join(dataDir, 'studyboard.sqlite'));
db.exec(`
  PRAGMA foreign_keys = ON;
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, password TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
    title TEXT NOT NULL, course TEXT NOT NULL, due TEXT NOT NULL, priority TEXT NOT NULL,
    notes TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS tasks_user ON tasks(user_id);
`);
const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
].map(([route, [file, type]]) => [route, [readFileSync(new URL('public/' + file, import.meta.url)), type]]));
const cookieName = process.env.SECURE_COOKIE === '1' ? '__Host-studyboard' : 'studyboard';
const lifetime = 7 * 24 * 60 * 60;
const attempts = new Map();
const fail = (status, message) => Object.assign(new Error(message), { status });
const hash = value => createHash('sha256').update(value).digest('hex');

function cookie(value, age) {
  const secure = process.env.SECURE_COOKIE === '1' ? '; Secure' : '';
  return `${cookieName}=${value}; Max-Age=${age}; Path=/; HttpOnly; SameSite=Strict${secure}`;
}

function readSession(req) {
  const value = req.headers.cookie?.split(';').map(part => part.trim())
    .find(part => part.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
  if (!value || !/^[a-f0-9]{64}$/.test(value)) return;
  return db.prepare(`
    SELECT sessions.token, users.id, users.email FROM sessions JOIN users ON users.id = sessions.user_id
    WHERE token = ? AND expires > ?
  `).get(hash(value), Date.now());
}

function limitAuth(key) {
  const now = Date.now();
  for (const [address, entry] of attempts) if (entry.until <= now) attempts.delete(address);
  const entry = attempts.get(key) || { count: 0, until: now + 60_000 };
  if (entry.count >= 10) throw fail(429, 'Too many attempts. Try again in a minute.');
  entry.count++;
  attempts.set(key, entry);
}

async function readBody(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw fail(415, 'Send the request as JSON.');
  }
  let total = 0;
  const chunks = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    total += chunk.length;
    if (total > 8192) {
      req.resume();
      throw fail(413, 'This request is too large.');
    }
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString());
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value;
  } catch {
    throw fail(400, 'This request could not be read.');
  }
}

async function authenticate(req, res, register, session) {
  limitAuth(req.socket.remoteAddress);
  const body = await readBody(req);
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = body.password;
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      typeof password !== 'string' || password.length < 8 || password.length > 128) {
    throw fail(400, 'Enter a valid email and a password between 8 and 128 characters.');
  }

  let userId;
  if (register) {
    const salt = randomBytes(16).toString('hex');
    const key = await deriveKey(password, salt, 64);
    const result = db.prepare('INSERT INTO users (email, password) VALUES (?, ?) ON CONFLICT(email) DO NOTHING')
      .run(email, salt + '.' + key.toString('hex'));
    if (!result.changes) throw fail(409, 'An account with that email already exists.');
    userId = result.lastInsertRowid;
  } else {
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    const [salt, stored] = user?.password.split('.') ?? ['0'.repeat(32), '0'.repeat(128)];
    const key = await deriveKey(password, salt, 64);
    if (!timingSafeEqual(key, Buffer.from(stored, 'hex')) || !user) {
      throw fail(401, 'The email or password is incorrect.');
    }
    userId = user.id;
  }

  // Keep a hash of the session token in SQLite. The actual token only goes in the cookie.
  const token = randomBytes(32).toString('hex');
  db.prepare('DELETE FROM sessions WHERE expires <= ? OR token = ?').run(Date.now(), session?.token ?? '');
  db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(hash(token), userId, Date.now() + lifetime * 1000);
  res.setHeader('Set-Cookie', cookie(token, lifetime));
  return { user: { email } };
}

function taskFields(body) {
  const clean = key => typeof body[key] === 'string' ? body[key].trim() : '';
  const title = clean('title');
  const course = clean('course');
  const notes = clean('notes');
  const due = clean('due');
  const priority = body.priority;
  const date = new Date(due + 'T00:00:00Z');
  if (!title || title.length > 100 || !course || course.length > 40 || notes.length > 1000) {
    throw fail(400, 'Add a title (up to 100 characters) and course (up to 40). Notes can be up to 1,000.');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due) || due.startsWith('0000') ||
      !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== due) {
    throw fail(400, 'Choose a valid due date.');
  }
  if (!['low', 'medium', 'high'].includes(priority)) throw fail(400, 'Choose a priority.');
  return [title, course, due, priority, notes];
}

async function api(req, res, path) {
  const method = req.method;
  if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) throw fail(405, 'Method unavailable.');
  // Require a custom header for changes so another site cannot submit a regular form here.
  if (method !== 'GET' && req.headers['x-studyboard-request'] !== '1') throw fail(403, 'Request blocked.');
  const session = readSession(req);
  if (path === '/api/session' && method === 'GET') return { user: session ? { email: session.email } : null };
  if (['/api/register', '/api/login'].includes(path) && method === 'POST') {
    return authenticate(req, res, path === '/api/register', session);
  }
  if (!session) throw fail(401, 'Sign in to continue.');
  if (path === '/api/logout' && method === 'POST') {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(session.token);
    res.setHeader('Set-Cookie', cookie('', 0));
    return { ok: true };
  }

  const user = session.id;
  const taskColumns = 'id, title, course, due, priority, notes, done';
  if (path === '/api/tasks' && method === 'GET') {
    return { tasks: db.prepare(`SELECT ${taskColumns} FROM tasks WHERE user_id = ? ORDER BY id DESC`).all(user) };
  }
  if (path === '/api/tasks' && method === 'POST') {
    const fields = taskFields(await readBody(req));
    const result = db.prepare('INSERT INTO tasks (user_id, title, course, due, priority, notes) VALUES (?, ?, ?, ?, ?, ?)')
      .run(user, ...fields);
    res.statusCode = 201;
    return { task: db.prepare(`SELECT ${taskColumns} FROM tasks WHERE id = ? AND user_id = ?`).get(result.lastInsertRowid, user) };
  }

  const match = /^\/api\/tasks\/([1-9]\d{0,14})$/.exec(path);
  if (!match) throw fail(404, 'This page could not be found.');
  const id = Number(match[1]);
  // Every change checks who owns the assignment, even if someone guesses an ID.
  let result;
  if (method === 'PUT') {
    const fields = taskFields(await readBody(req));
    result = db.prepare('UPDATE tasks SET title=?, course=?, due=?, priority=?, notes=? WHERE id=? AND user_id=?')
      .run(...fields, id, user);
  } else if (method === 'PATCH') {
    const { done } = await readBody(req);
    if (typeof done !== 'boolean') throw fail(400, 'Choose an assignment status.');
    result = db.prepare('UPDATE tasks SET done=? WHERE id=? AND user_id=?').run(Number(done), id, user);
  } else if (method === 'DELETE') {
    result = db.prepare('DELETE FROM tasks WHERE id=? AND user_id=?').run(id, user);
  } else {
    throw fail(405, 'Method unavailable.');
  }
  if (!result.changes) throw fail(404, 'Assignment not found.');
  return method === 'DELETE' ? { ok: true } : {
    task: db.prepare(`SELECT ${taskColumns} FROM tasks WHERE id = ? AND user_id = ?`).get(id, user)
  };
}

function json(res, value) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(value));
}

createServer({ requestTimeout: 15_000 }, async (req, res) => {
  res.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  const path = req.url.split('?')[0];
  if (path === '/favicon.ico' && ['GET', 'HEAD'].includes(req.method)) {
    res.statusCode = 204;
    return res.end();
  }
  const file = files.get(path);
  if (file && ['GET', 'HEAD'].includes(req.method)) {
    res.setHeader('Content-Type', file[1]);
    return res.end(req.method === 'HEAD' ? undefined : file[0]);
  }
  try {
    if (!path.startsWith('/api/')) throw fail(404, 'This page could not be found.');
    json(res, await api(req, res, path));
  } catch (error) {
    res.statusCode = error.status || 500;
    if (!error.status) console.error(error);
    if (!res.destroyed) json(res, { error: error.status ? error.message : 'Something went wrong. Try again.' });
  }
}).listen(Number(process.env.PORT || 3000), process.env.HOST || '127.0.0.1', () => {
  console.log('Studyboard is running on port ' + (process.env.PORT || 3000));
});
