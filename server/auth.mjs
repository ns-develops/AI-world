// Åtkomstkontroll för riktiga API-läget.
// Koderna ligger bara i miljövariabeln ACCESS_CODES (t.ex. i Railway), aldrig i koden.
// Utan ACCESS_CODES är servern öppen – det är bara tänkt för lokal utveckling.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const codes = (process.env.ACCESS_CODES || '')
  .split(',')
  .map((c) => c.trim())
  .filter(Boolean);
const digests = codes.map((c) => createHash('sha256').update(c).digest());

export const locked = codes.length > 0;

const SESSION_MS = 12 * 60 * 60 * 1000; // inloggningen gäller i 12 timmar
const FAIL_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILS = 5; // max felaktiga försök per IP-adress och kvart
const sessions = new Map(); // token -> utgångstid
const failures = new Map(); // ip -> { count, first }

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

export function clientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  const first = (Array.isArray(fwd) ? fwd[0] : fwd || '').split(',')[0].trim();
  return first || req.socket.remoteAddress || 'okänd';
}

export function unlock(code, ip) {
  if (!locked) throw httpError(400, 'Servern kräver ingen kod');
  const now = Date.now();
  const f = failures.get(ip);
  if (f && now - f.first < FAIL_WINDOW_MS && f.count >= MAX_FAILS) {
    throw httpError(429, 'För många försök. Vänta en stund och försök igen.');
  }
  const digest = createHash('sha256').update(String(code ?? '')).digest();
  const ok = digests.some((d) => timingSafeEqual(d, digest));
  if (!ok) {
    if (!f || now - f.first >= FAIL_WINDOW_MS) failures.set(ip, { count: 1, first: now });
    else f.count += 1;
    throw httpError(401, 'Fel kod');
  }
  failures.delete(ip);
  const token = randomBytes(24).toString('base64url');
  sessions.set(token, now + SESSION_MS);
  return { token, expiresAt: now + SESSION_MS };
}

export function isAuthorized(req, url) {
  if (!locked) return true;
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : url.searchParams.get('token');
  if (!token) return false;
  const expires = sessions.get(token);
  if (!expires) return false;
  if (expires < Date.now()) {
    sessions.delete(token);
    return false;
  }
  return true;
}

// Städa bort gamla inloggningar och misslyckade försök
setInterval(() => {
  const now = Date.now();
  for (const [t, exp] of sessions) if (exp < now) sessions.delete(t);
  for (const [ip, f] of failures) if (now - f.first > FAIL_WINDOW_MS) failures.delete(ip);
}, 10 * 60 * 1000).unref();
