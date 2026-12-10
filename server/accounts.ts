import { randomBytes, randomUUID, scrypt as scryptCallback, createHash, timingSafeEqual } from 'node:crypto';
import { Buffer } from 'node:buffer';

// OWASP's 32 MiB scrypt profile fits the Worker memory limit.
const COST = { N: 32768, r: 8, p: 3, maxmem: 48 * 1024 * 1024 };
const scrypt = (value: string, salt: string) => new Promise<Buffer>((resolve, reject) => scryptCallback(value, salt, 64, COST, (e, key) => e ? reject(e) : resolve(key)));
const COOKIE = '__Host-rokkiralli_session';
const MiB = 1048576, WEEK = 7 * 86400000;
const sha = (b: string | Uint8Array) => createHash('sha256').update(b).digest('hex');
const fail = (status: number, message: string): never => { throw Object.assign(new Error(message), { status }); };
const equal = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
export const username = (v: unknown) => {
  const s = String(v || '').normalize('NFKC').trim().toLowerCase();
  if (!/^[a-z0-9åäö][a-z0-9åäö._-]{2,31}$/.test(s)) fail(400, 'Använd 3–32 tecken: bokstäver, siffror, punkt, bindestreck eller understreck.');
  return s;
};
const password = (v: unknown): string => {
  if (typeof v !== 'string' || v.length < 12 || v.length > 128) fail(400, 'Lösenordet ska innehålla 12–128 tecken.');
  return v as string;
};
export async function hashPassword(value: string) {
  const salt = randomBytes(16).toString('hex');
  const key = await scrypt(value, salt);
  return `scrypt$32768$8$3$${salt}$${key.toString('hex')}`;
}
export async function verifyPassword(value: string, encoded?: string) {
  const p = String(encoded || '').split('$');
  const valid = p.length === 6 && p.slice(0, 4).join('$') === 'scrypt$32768$8$3' && /^[a-f0-9]{32}$/.test(p[4]) && /^[a-f0-9]{128}$/.test(p[5]);
  const key = await scrypt(value, valid ? p[4] : '0'.repeat(32));
  return timingSafeEqual(key, Buffer.from(valid ? p[5] : '0'.repeat(128), 'hex')) && valid;
}
const recovery = () => randomBytes(24).toString('hex').match(/.{1,8}/g)!.join('-');
const recoveryHash = (v: unknown) => sha(String(v || '').replace(/[\s-]/g, '').toLowerCase());
type User = { id: string; username: string; owner: string; password_hash: string; recovery_hash: string; auth_version: number };
type Piece = { hash: string; size: number };
type Manifest = { version: number; document: Piece[]; files: Piece[] };
function validHash(v: unknown): string {
  if (typeof v !== 'string' || !/^[a-f0-9]{64}$/.test(v)) fail(400, 'Ogiltig filreferens.');
  return v as string;
}
function manifest(m: Manifest): Manifest {
  if (!m || m.version !== 1 || !Array.isArray(m.document) || !m.document.length || m.document.length > 32 || !Array.isArray(m.files) || m.files.length > 256) fail(400, 'Ogiltigt datapaket.');
  let total = 0;
  for (const d of [...m.document, ...m.files]) {
    if (!d || typeof d !== 'object') fail(400, 'Ogiltigt datapaket.');
    validHash(d.hash);
    if (!Number.isInteger(d.size) || d.size < 1 || d.size > MiB) fail(400, 'Ogiltig filstorlek.');
    total += d.size;
  }
  if (total > 256 * MiB) fail(413, 'Kontots datapaket får vara högst 256 MB.');
  return { version: 1, document: m.document.map(({ hash, size }) => ({ hash, size })), files: m.files.map(({ hash, size }) => ({ hash, size })) };
}
// Stream limits also protect requests without Content-Length.
async function bytes(req: Request, max: number) {
  const reader = req.body?.getReader();
  if (!reader) return new Uint8Array();
  const parts: Uint8Array[] = []; let size = 0;
  for (;;) {
    const p = await reader.read(); if (p.done) break;
    size += p.value.length;
    if (size > max) { await reader.cancel(); fail(413, 'För stor begäran.'); }
    parts.push(p.value);
  }
  const result = new Uint8Array(size); let offset = 0;
  for (const p of parts) { result.set(p, offset); offset += p.length; }
  return result;
}
async function body(req: Request, max = 32768): Promise<any> {
  try { const b = JSON.parse(new TextDecoder().decode(await bytes(req, max))); if (!b || Array.isArray(b) || typeof b !== 'object') fail(400, 'Ogiltiga uppgifter.'); return b; }
  catch (e: any) { if (e.status) throw e; fail(400, 'Ogiltiga uppgifter.'); }
}

export async function handleAccount(req: Request, db: D1Database, files: R2Bucket, { development = false } = {}): Promise<Response> {
  const cookieName = development ? 'rokkiralli_dev_session' : COOKIE;
  const headers: Record<string, string> = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Cookie', 'X-Robots-Tag': 'noindex, nofollow' };
  const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers });
  const query = (sql: string, ...params: any[]) => db.prepare(sql).bind(...params);
  const cleanUser = (u: { id: string; username: string }) => ({ id: u.id, username: u.username });
  const cookie = (token: string, age = 7 * 86400) => `${cookieName}=${token}; Path=/; HttpOnly;${development ? '' : ' Secure;'} SameSite=Strict; Max-Age=${age}`;
  const now = Date.now();
  try {
    // Sites supplies this header after private hosting authentication. It is never trusted from browser JS.
    const owner = req.headers.get('oai-authenticated-user-id') || (development ? 'local-private-preview' : '');
    if (!owner) fail(401, 'Öppna appen via din privata länk och logga in med ChatGPT.');
    if (!db || !files) fail(503, 'Lagringen är inte tillgänglig. Försök igen senare.');
    const url = new URL(req.url), action = url.searchParams.get('action') || 'session';
    if (!['GET', 'POST', 'PUT'].includes(req.method)) fail(405, 'Metoden stöds inte.');
    if (req.method !== 'GET') {
      if (req.headers.get('origin') !== url.origin || req.headers.get('sec-fetch-site') === 'cross-site') fail(403, 'Begäran måste komma från appens egen sida.');
      if (req.headers.get('content-type')?.split(';')[0] !== (action === 'chunk' ? 'application/octet-stream' : 'application/json')) fail(415, 'Ogiltigt format.');
      if (Number(req.headers.get('content-length') || 0) > (action === 'chunk' ? MiB : 131072)) fail(413, 'För stor begäran.');
    }
    async function limit(key: string, max: number, seconds: number) {
      const r: any = await query(`INSERT INTO garage_limits(key,count,expires_at) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN garage_limits.expires_at<? THEN 1 ELSE garage_limits.count+1 END,expires_at=CASE WHEN garage_limits.expires_at<? THEN excluded.expires_at ELSE garage_limits.expires_at END RETURNING count`, sha(owner + ':' + key), now + seconds * 1000, now, now).first();
      if (r.count > max) fail(429, 'För många försök. Vänta en stund och försök igen.');
    }
    async function issue(u: User | any) {
      const token = randomBytes(32).toString('hex');
      await query('INSERT INTO garage_sessions(token_hash,user_id,auth_version,expires_at) VALUES(?,?,?,?)', sha(token), u.id, u.auth_version, now + WEEK).run();
      headers['Set-Cookie'] = cookie(token);
    }
    if (['register', 'login', 'recover'].includes(action)) {
      if (req.method !== 'POST') fail(405, 'Använd formuläret i appen.');
      const ip = req.headers.get('cf-connecting-ip') || 'private-site';
      await limit('auth-ip:' + ip, 40, 900);
      await db.batch([query('DELETE FROM garage_limits WHERE expires_at<?', now), query('DELETE FROM garage_sessions WHERE expires_at<?', now)]);
      const b = await body(req), name = username(b.username);
      await limit('auth-user:' + name, 15, 900);
      if (action === 'register') {
        await limit('register:' + ip, 8, 3600);
        const pass = password(b.password), code = recovery(), u = { id: randomUUID(), username: name, auth_version: 1 };
        const hashed = await hashPassword(pass);
        try { await query('INSERT INTO garage_users(id,owner,username,password_hash,recovery_hash,created_at) VALUES(?,?,?,?,?,?)', u.id, owner, name, hashed, recoveryHash(code), now).run(); }
        catch (e: any) { if (/UNIQUE constraint/.test(String(e))) fail(409, 'Användarnamnet är upptaget. Välj ett annat.'); throw e; }
        await issue(u); return response({ user: cleanUser(u), recoveryCode: code }, 201);
      }
      const u = await query('SELECT * FROM garage_users WHERE owner=? AND username=?', owner, name).first<User>();
      if (action === 'login') {
        const pass = typeof b.password === 'string' && b.password.length <= 128 ? b.password : '';
        if (!await verifyPassword(pass, u?.password_hash) || !u) fail(401, 'Fel användarnamn eller lösenord.');
        await issue(u); return response({ user: cleanUser(u!) });
      }
      if (!u || !equal(recoveryHash(b.recoveryCode), u.recovery_hash)) fail(401, 'Användarnamnet eller återställningskoden stämmer inte.');
      const hashed = await hashPassword(password(b.password)), code = recovery();
      const changed = await query('UPDATE garage_users SET password_hash=?,recovery_hash=?,auth_version=auth_version+1 WHERE id=? AND recovery_hash=? RETURNING *', hashed, recoveryHash(code), u!.id, u!.recovery_hash).first<User>();
      if (!changed) fail(401, 'Koden har redan använts.');
      await query('DELETE FROM garage_sessions WHERE user_id=?', u!.id).run();
      await issue(changed); return response({ user: cleanUser(changed!), recoveryCode: code });
    }
    const token = req.headers.get('cookie')?.split(';').map(s => s.trim()).find(s => s.startsWith(cookieName + '='))?.slice(cookieName.length + 1) || '';
    if (!/^[a-f0-9]{64}$/.test(token)) fail(401, 'Logga in för att öppna ditt konto.');
    const u = await query('SELECT u.* FROM garage_sessions s JOIN garage_users u ON u.id=s.user_id AND u.auth_version=s.auth_version WHERE s.token_hash=? AND s.expires_at>? AND u.owner=?', sha(token), now, owner).first<User>();
    if (!u) fail(401, 'Din inloggning har gått ut. Logga in igen.');
    const user = u!;
    if (req.headers.get('x-garage-user') && req.headers.get('x-garage-user') !== user.id) fail(409, 'Ett annat konto är inloggat i en annan flik. Ladda om sidan.');
    if (action === 'session' && req.method === 'GET') return response({ user: cleanUser(user) });
    if (action === 'logout' && req.method === 'POST') {
      await query('DELETE FROM garage_sessions WHERE token_hash=?', sha(token)).run();
      headers['Set-Cookie'] = cookie('', 0); return response({ ok: true });
    }
    if (action === 'password' && req.method === 'POST') {
      await limit('password:' + user.id, 8, 900); const b = await body(req);
      if (typeof b.currentPassword !== 'string' || b.currentPassword.length > 128 || !await verifyPassword(b.currentPassword, user.password_hash)) fail(401, 'Nuvarande lösenord stämmer inte.');
      const hashed = await hashPassword(password(b.password));
      const changed = await query('UPDATE garage_users SET password_hash=?,auth_version=auth_version+1 WHERE id=? AND auth_version=? RETURNING *', hashed, user.id, user.auth_version).first<User>();
      if (!changed) fail(409, 'Lösenordet ändrades i en annan session. Logga in igen.');
      await query('DELETE FROM garage_sessions WHERE user_id=?', user.id).run();
      await issue(changed); return response({ ok: true });
    }
    if (action === 'data' && req.method === 'GET') {
      const r: any = await query('SELECT revision,manifest,updated_at FROM garage_snapshots WHERE user_id=?', user.id).first();
      return response(r ? { revision: r.revision, manifest: r.manifest ? JSON.parse(r.manifest) : null, updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : null } : { revision: 0, manifest: null, updatedAt: null });
    }
    if (action === 'missing' && req.method === 'POST') {
      const b = await body(req, 131072);
      if (!Array.isArray(b.hashes) || b.hashes.length > 512) fail(400, 'Ogiltig fillista.');
      b.hashes.forEach(validHash);
      const found = new Set<string>();
      // D1 accepts at most 100 bound parameters per statement.
      for (let i = 0; i < b.hashes.length; i += 90) {
        const hs = b.hashes.slice(i, i + 90);
        const r = await query(`SELECT hash FROM garage_chunks WHERE user_id=? AND ready=1 AND hash IN (${hs.map(() => '?').join(',')})`, user.id, ...hs).all<{ hash: string }>();
        r.results.forEach(r => found.add(r.hash));
      }
      return response({ missing: b.hashes.filter((h: string) => !found.has(h)) });
    }
    if (action === 'chunk') {
      const hash = validHash(url.searchParams.get('hash')), key = user.id + '/' + hash;
      if (req.method === 'GET') {
        const saved = await query('SELECT hash FROM garage_chunks WHERE user_id=? AND hash=? AND ready=1', user.id, hash).first();
        if (!saved) fail(404, 'Filen finns inte på kontot.');
        const data = await files.get(key); if (!data) fail(503, 'Filen kunde inte hämtas. Försök igen.');
        return new Response(data!.body, { headers: { ...headers, 'Content-Type': 'application/octet-stream' } });
      }
      if (req.method !== 'PUT') fail(405, 'Ogiltig metod.');
      await limit('upload:' + user.id, 800, 900);
      const data = await bytes(req, MiB);
      if (!data.length || sha(data) !== hash) fail(400, 'Filkontrollen misslyckades.');
      const old: any = await query('SELECT size,ready FROM garage_chunks WHERE user_id=? AND hash=?', user.id, hash).first();
      if (old?.ready) return response({ ok: true });
      if (!old) {
        const r = await query('INSERT INTO garage_chunks(user_id,hash,size,created_at) SELECT ?,?,?,? WHERE (SELECT COALESCE(sum(size),0) FROM garage_chunks WHERE user_id=?) + ? <= ? ON CONFLICT DO NOTHING', user.id, hash, data.length, now, user.id, data.length, 768 * MiB).run();
        if (!r.meta.changes && !await query('SELECT hash FROM garage_chunks WHERE user_id=? AND hash=?', user.id, hash).first()) fail(413, 'Kontots lagring är full. Exportera stora mätningar.');
      }
      await files.put(key, data, { httpMetadata: { contentType: 'application/octet-stream' } });
      await query('UPDATE garage_chunks SET ready=1 WHERE user_id=? AND hash=?', user.id, hash).run();
      return response({ ok: true });
    }
    if (action === 'data' && req.method === 'PUT') {
      const b = await body(req, 131072), m = manifest(b.manifest);
      if (!Number.isInteger(b.revision) || b.revision < 0) fail(400, 'Ogiltig version.');
      const all = [...m.document, ...m.files], found = new Map<string, number>();
      for (let i = 0; i < all.length; i += 90) {
        const hs = all.slice(i, i + 90).map(d => d.hash);
        const r = await query(`SELECT hash,size FROM garage_chunks WHERE user_id=? AND ready=1 AND hash IN (${hs.map(() => '?').join(',')})`, user.id, ...hs).all<{ hash: string; size: number }>();
        r.results.forEach(r => found.set(r.hash, r.size));
      }
      if (all.some(d => found.get(d.hash) !== d.size)) fail(400, 'Alla filer har inte laddats upp. Försök synkronisera igen.');
      const results = await db.batch([
        query('INSERT INTO garage_snapshots(user_id) VALUES(?) ON CONFLICT DO NOTHING', user.id),
        query('UPDATE garage_snapshots SET previous=manifest,manifest=?,revision=revision+1,updated_at=? WHERE user_id=? AND revision=? RETURNING revision', JSON.stringify(m), now, user.id, b.revision),
      ]);
      const r = results[1].results[0] as { revision: number } | undefined;
      if (!r) fail(409, 'Kontot har ändrats på en annan enhet. Välj vilken version du vill använda.');
      return response({ revision: r!.revision, updatedAt: new Date(now).toISOString() });
    }
    return fail(404, 'Åtgärden finns inte.');
  } catch (e: any) {
    if (!e.status) console.error('Account service:', e.name, e.message?.slice(0, 180));
    return response({ error: e.status ? e.message : 'Kontotjänsten är tillfälligt otillgänglig. Försök igen.' }, e.status || 503);
  }
}
