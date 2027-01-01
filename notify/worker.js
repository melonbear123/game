/* 偷閒桌遊間：手機通知。只做兩件事：輪到你了、好友邀請你。
   金鑰第一次執行時自己產生，存在這裡，不會出現在 GitHub。 */
import { DurableObject } from 'cloudflare:workers';

const TG = { ship: '戰艦', xiang: '象棋', banqi: '暗棋', five: '五子棋', rev: '黑白棋', yat: '快艇骰子', tiao: '跳棋', mem: '記憶卡牌' };
const ALL = { ...TG, ab: '1A2B', hen: '誰是雞頭王', petb: '電子雞對戰' };
const WAIT = 10e3, MAXDEV = 6;
const enc = new TextEncoder();
const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const un64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length } return o };
const txt = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').slice(0, n);
const HOST = /(^|\.)(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;

/* 輪到誰：和遊戲裡的規則相同 */
const turns = s => {
  const g = s?.g; if (s?.phase !== 'play' || !TG[s.game] || !g || g.over) return [];
  if (s.game === 'ship') { const w = []; for (let i = 0; i < g.n; i++) if (!g.fl?.[i]) w.push(i); if (w.length) return w }
  return [g.cur];
};

/* RFC 8291 加密＋RFC 8292 身分 */
const hkdf = async (salt, ikm, info, n) => new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), n * 8));
const seal = async (p256dh, auth, text) => {
  const ua = un64(p256dh), pub = await crypto.subtle.importKey('raw', ua, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const me = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const mine = new Uint8Array(await crypto.subtle.exportKey('raw', me.publicKey));
  const sec = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: pub }, me.privateKey, 256));
  const ikm = await hkdf(un64(auth), sec, cat(enc.encode('WebPush: info\0'), ua, mine), 32), salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16), iv = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt']), cat(enc.encode(text), new Uint8Array([2]))));
  return cat(salt, new Uint8Array([0, 0, 16, 0, 65]), mine, body);
};

export class Hub extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env); this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT);
      CREATE TABLE IF NOT EXISTS sub(e TEXT PRIMARY KEY, id TEXT, uid TEXT, p TEXT, a TEXT, wt INT, wi INT, fo INT, at INT);
      CREATE INDEX IF NOT EXISTS sid ON sub(id); CREATE INDEX IF NOT EXISTS suid ON sub(uid);
      CREATE TABLE IF NOT EXISTS seen(c TEXT, id TEXT, v INT, h TEXT, at INT, PRIMARY KEY(c,id));
      CREATE TABLE IF NOT EXISTS q(c TEXT, id TEXT, at INT, PRIMARY KEY(c,id));
      CREATE TABLE IF NOT EXISTS rl(k TEXT PRIMARY KEY, n INT, at INT);`);
  }
  one(q, ...a) { return this.sql.exec(q, ...a).toArray()[0] }
  /* 同一把鑰匙在時限內最多幾次 */
  limit(k, n, ms) { const t = Date.now(), r = this.one('SELECT n,at FROM rl WHERE k=?', k); if (r && t - r.at < ms) { if (r.n >= n) return false; this.sql.exec('UPDATE rl SET n=n+1 WHERE k=?', k) } else this.sql.exec('INSERT OR REPLACE INTO rl VALUES(?,1,?)', k, t); return true }
  async keys() {
    if (this.K) return this.K;
    let r = this.one("SELECT v FROM kv WHERE k='vapid'");
    if (!r) {
      const p = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
      const v = JSON.stringify({ pub: b64(await crypto.subtle.exportKey('raw', p.publicKey)), jwk: await crypto.subtle.exportKey('jwk', p.privateKey) });
      this.sql.exec("INSERT OR IGNORE INTO kv VALUES('vapid',?)", v); r = this.one("SELECT v FROM kv WHERE k='vapid'");
    }
    const o = JSON.parse(r.v); return this.K = { pub: o.pub, key: await crypto.subtle.importKey('jwk', o.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']) };
  }
  async pub() { return (await this.keys()).pub }

  /* 登入憑證：確認是這個網站的帳號，回傳帳號代號 */
  async who(tok) {
    try {
      const [h, p, s] = String(tok).split('.'), H = JSON.parse(new TextDecoder().decode(un64(h))), P = JSON.parse(new TextDecoder().decode(un64(p))), now = Date.now() / 1e3, pj = this.env.PROJECT;
      if (H.alg !== 'RS256' || P.aud !== pj || P.iss !== 'https://securetoken.google.com/' + pj || !(P.exp > now) || !P.sub) return '';
      const old = Date.now() - (this.jt || 0); if (!this.jw || old > 36e5 || old > 6e4 && !this.jw.some(k => k.kid === H.kid)) { const r = await fetch(this.env.JWKS || 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'); this.jw = (await r.json()).keys; this.jt = Date.now() }
      const k = this.jw.find(k => k.kid === H.kid); if (!k) return '';
      const key = await crypto.subtle.importKey('jwk', k, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
      return await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, un64(s), enc.encode(h + '.' + p)) ? P.sub : '';
    } catch { return '' }
  }
  async room(c) {
    const r = await fetch(`${this.env.DB}/rooms/${c}.json`); if (!r.ok) throw Error('db'); const d = await r.json(); if (!d) return null;
    const s = JSON.parse(d.s); if (!Array.isArray(s.players)) return null; s.players = s.players.slice(0, 10).map(p => ({ id: String(p?.id), name: p?.name, bot: p?.bot })); return { v: d.v, s };
  }

  async sub(b) {
    const s = b.s, h = new URL(s.endpoint);
    if (h.protocol !== 'https:' && !this.env.TEST || !HOST.test(h.hostname) && !this.env.TEST || s.endpoint.length > 1000 || un64(s.keys.p256dh).length !== 65 || un64(s.keys.auth).length !== 16 || !/^[a-z0-9]{12}$/.test(b.id)) return { e: 'bad' };
    const uid = b.tok ? await this.who(b.tok) : ''; if (b.tok && !uid) return { e: 'auth' };
    this.sql.exec('INSERT OR REPLACE INTO sub VALUES(?,?,?,?,?,?,?,?,?)', s.endpoint, b.id, uid, s.keys.p256dh, s.keys.auth, b.wt ? 1 : 0, b.wi ? 1 : 0, 1, Date.now());
    /* 只擠掉同一個帳號自己的舊裝置，別人冒用代號也擠不掉你的手機 */
    this.sql.exec('DELETE FROM sub WHERE id=? AND uid=? AND e NOT IN (SELECT e FROM sub WHERE id=? AND uid=? ORDER BY at DESC LIMIT ?)', b.id, uid, b.id, uid, MAXDEV);
    if (uid) this.sql.exec('DELETE FROM sub WHERE uid=? AND e NOT IN (SELECT e FROM sub WHERE uid=? ORDER BY at DESC LIMIT ?)', uid, uid, MAXDEV);
    if (b.hi) return { ok: await this.send(this.one('SELECT * FROM sub WHERE e=?', s.endpoint), { t: '通知開好了', b: '輪到你或有人找你玩，會在這裡提醒。', k: 'hi' }, 600) };
    return { ok: 1 };
  }
  off(b) { this.sql.exec('DELETE FROM sub WHERE e=?', String(b.e)); return { ok: 1 } }

  /* 有人剛下完：看房間現在輪到誰，等十秒，對方沒在看才通知 */
  async turn(b) {
    const d = await this.room(b.c); if (!d) return { ok: 0 }; const { v, s } = d, T = turns(s), t = Date.now();
    if (!s.players.some(p => p.id === b.id)) return { ok: 0 };
    const h = s.gid + '.' + await this.hash(s.g); let n = 0;
    for (const [i, p] of s.players.entries()) {
      if (!T.includes(i)) { this.sql.exec('DELETE FROM q WHERE c=? AND id=?', b.c, p.id); continue }
      if (p.id === b.id || p.bot || !this.one('SELECT 1 x FROM sub WHERE id=? AND wt=1 LIMIT 1', p.id)) continue;
      const o = this.one('SELECT v,h FROM seen WHERE c=? AND id=?', b.c, p.id); if (o && (o.v >= v || o.h === h)) continue;
      this.sql.exec('INSERT OR IGNORE INTO q VALUES(?,?,?)', b.c, p.id, t + (+this.env.WAIT || WAIT)); n++;
    }
    if (n) await this.arm(); return { ok: 1, n };
  }
  async hash(g) { return b64(await crypto.subtle.digest('SHA-256', enc.encode(JSON.stringify(g ?? 0)))).slice(0, 12) }
  /* 只有這個房間真的有設通知的人才記，避免被亂灌 */
  see(b) { if (!this.one('SELECT 1 x FROM sub WHERE id=? LIMIT 1', b.id)) return { ok: 1 }; const v = Math.min(1e6, Math.trunc(+b.v) || 0); this.sql.exec("INSERT INTO seen VALUES(?,?,?,'',?) ON CONFLICT(c,id) DO UPDATE SET v=max(v,excluded.v),at=excluded.at", b.c, b.id, v, Date.now()); this.sql.exec('DELETE FROM q WHERE c=? AND id=?', b.c, b.id); return { ok: 1 } }
  async arm() { const r = this.one('SELECT min(at) t FROM q'); if (r?.t) await this.ctx.storage.setAlarm(Math.max(r.t, Date.now() + 50)) }
  async alarm() {
    const L = this.sql.exec('SELECT * FROM q WHERE at<=? ORDER BY at LIMIT 20', Date.now() + 100).toArray();
    for (const x of L) this.sql.exec('DELETE FROM q WHERE c=? AND id=?', x.c, x.id);
    await Promise.all(L.map(async x => {
      try {
        const d = await this.room(x.c); if (!d) return; const { v, s } = d, i = s.players.findIndex(p => p.id === x.id), o = this.one('SELECT v,h FROM seen WHERE c=? AND id=?', x.c, x.id), h = s.gid + '.' + await this.hash(s.g);
        if (i < 0 || !turns(s).includes(i) || o && (o.v >= v || o.h === h)) return;
        if (!this.limit('r' + x.id, 60, 36e5)) return;
        this.sql.exec("INSERT INTO seen VALUES(?,?,0,?,?) ON CONFLICT(c,id) DO UPDATE SET h=excluded.h,at=excluded.at", x.c, x.id, h, Date.now());
        const w = txt(s.players.filter((_, j) => j !== i).map(p => txt(p.name, 10)).join('、'), 40);
        await this.all(this.sql.exec('SELECT * FROM sub WHERE id=? AND wt=1', x.id).toArray(), { t: '輪到你了', b: `和${w}的${TG[s.game]}`, c: x.c, k: 'r' + x.c }, 86400);
      } catch (e) { console.log('turn', e.message) }
    }));
    if (this.limit('clean', 1, 864e5)) { const t = Date.now(); this.sql.exec('DELETE FROM seen WHERE at<?', t - 14 * 864e5); this.sql.exec('DELETE FROM rl WHERE at<?', t - 2 * 864e5); this.sql.exec('DELETE FROM sub WHERE at<?', t - 120 * 864e5) }
    await this.arm();
  }

  async inv(b) {
    const u = await this.who(b.tok); if (!u) return { e: 'auth' }; const to = String(b.to); if (u === to || !/^[A-Za-z0-9]{6,128}$/.test(to)) return { e: 'bad' };
    const L = this.sql.exec('SELECT * FROM sub WHERE uid=? AND wi=1', to).toArray(); if (!L.length) return { ok: 0 };
    /* 只送給好友：用寄件人的登入憑證去讀對方資料，資料庫只讓好友讀 */
    const A = `auth=${encodeURIComponent(b.tok)}`, r = await fetch(`${this.env.DB}/users/${to}/c.json?${A}`); if (!r.ok) return { ok: 0 };
    /* 名字從資料庫拿，不信網頁傳來的 */
    const nr = await fetch(`${this.env.DB}/users/${u}/n.json?${A}`), nm = nr.ok ? await nr.json() : '';
    const d = await this.room(b.c); if (!d || !ALL[d.s.game]) return { ok: 0 };
    if (!this.limit(`i${u}>${to}`, 1, 6e4) || !this.limit('o' + u, 20, 36e5) || !this.limit('t' + to, 12, 36e5)) return { ok: 0 };
    return { ok: await this.all(L, { t: `${txt(nm, 10) || '好友'}找你玩${ALL[d.s.game]}`, b: '點一下加入', c: b.c, k: 'i' + u }, 1800) };
  }

  async all(L, m, ttl) { return (await Promise.all(L.map(x => this.send(x, m, ttl)))).reduce((a, x) => a + x, 0) }
  async send(x, m, ttl) {
    try {
      const { pub, key } = await this.keys(), aud = new URL(x.e).origin, j = o => b64(enc.encode(JSON.stringify(o))), t = j({ typ: 'JWT', alg: 'ES256' }) + '.' + j({ aud, exp: Math.floor(Date.now() / 1e3) + 43200, sub: this.env.SITE });
      const sig = b64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(t)));
      const r = await fetch(x.e, { method: 'POST', headers: { Authorization: `vapid t=${t}.${sig}, k=${pub}`, 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(ttl), Urgency: 'high', Topic: b64(enc.encode(m.k)).slice(0, 32) }, body: await seal(x.p, x.a, JSON.stringify(m)) });
      if (r.status === 404 || r.status === 410) this.sql.exec('DELETE FROM sub WHERE e=?', x.e);
      else if (!r.ok) console.log('push', r.status, (await r.text()).slice(0, 200));
      return r.ok ? 1 : 0;
    } catch (e) { console.log('push', e.message); return 0 }
  }
}

/* 同一個網路位址每分鐘最多 90 次，擋掉亂灌的人 */
const ipn = new Map(); let ipt = 0;
const flood = ip => { const m = Math.floor(Date.now() / 6e4); if (m !== ipt) { ipt = m; ipn.clear() } const n = (ipn.get(ip) || 0) + 1; ipn.set(ip, n); return n > 90 };

export default {
  async fetch(q, env) {
    const O = new URL(env.SITE).origin, H = { 'Access-Control-Allow-Origin': env.TEST ? '*' : O, 'Access-Control-Allow-Headers': 'Content-Type', 'Cache-Control': 'no-store', Vary: 'Origin' }, J = (o, s = 200) => Response.json(o, { status: s, headers: H });
    if (q.method === 'OPTIONS') return new Response(null, { headers: H });
    const p = new URL(q.url).pathname, hub = env.HUB.get(env.HUB.idFromName('hub'), { locationHint: 'apac' });
    if (flood(q.headers.get('CF-Connecting-IP') || '')) return J({ e: 'slow' }, 429);
    try {
      if (q.method === 'GET') return p === '/key' ? J({ k: await hub.pub() }) : p === '/' ? new Response('偷閒桌遊間的通知程式運作中', { headers: { ...H, 'Content-Type': 'text/plain;charset=utf-8' } }) : J({ e: 'none' }, 404);
      if (!env.TEST && q.headers.get('Origin') !== O) return J({ e: 'origin' }, 403);
      const s = await q.text(); if (s.length > 6000) return J({ e: 'big' }, 413); const b = JSON.parse(s);
      if (['/turn', '/seen', '/inv'].includes(p) && !/^[a-z0-9]{10}$/.test(b.c) || ['/turn', '/seen'].includes(p) && !/^[a-z0-9]{12}$/.test(b.id)) return J({ e: 'bad' }, 400);
      const f = { '/sub': 'sub', '/off': 'off', '/turn': 'turn', '/seen': 'see', '/inv': 'inv' }[p]; if (!f) return J({ e: 'none' }, 404);
      const r = await hub[f](b); return J(r, r.e ? 400 : 200);
    } catch (e) { console.log(p, e.message); return J({ e: 'err' }, 500) }
  }
};
