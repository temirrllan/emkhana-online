// ЕмханаOnline — HTTP сервері және REST API
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { db, hashPassword } = require('./db');

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

function send(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

async function readBody(req) {
  let raw = '';
  for await (const chunk of req) { raw += chunk; if (raw.length > 1e5) throw new HttpError(413, 'Сұраныс тым үлкен'); }
  try { return raw ? JSON.parse(raw) : {}; } catch { throw new HttpError(400, 'JSON қате'); }
}

function currentUser(req) {
  const m = /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(req.headers.cookie || '');
  if (!m) return null;
  return db.prepare(`SELECT u.id, u.role, u.full_name, u.phone FROM sessions s JOIN users u ON u.id = s.user_id
                     WHERE s.token = ? AND s.expires_at > datetime('now')`).get(m[1]) || null;
}

function need(user, ...roles) {
  if (!user) throw new HttpError(401, 'Жүйеге кіріңіз');
  if (roles.length && !roles.includes(user.role)) throw new HttpError(403, 'Бұл әрекетке рұқсат жоқ');
}

function doctorIdOf(user) {
  const row = db.prepare('SELECT id FROM doctors WHERE user_id = ?').get(user.id);
  if (!row) throw new HttpError(403, 'Дәрігер профилі табылмады');
  return row.id;
}

// Дәрігердің берілген күнгі бос уақыттарын есептеу
function freeSlots(doctorId, date) {
  const day = new Date(date + 'T00:00:00');
  if (Number.isNaN(day.getTime())) throw new HttpError(400, 'Күн форматы қате');
  const weekday = day.getDay();
  const sch = db.prepare('SELECT * FROM schedules WHERE doctor_id = ? AND weekday = ?').get(doctorId, weekday);
  if (!sch) return [];
  const busy = new Set(db.prepare(`SELECT time FROM appointments WHERE doctor_id = ? AND date = ? AND status <> 'cancelled'`)
    .all(doctorId, date).map((r) => r.time));
  const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  const slots = [];
  const now = new Date();
  for (let m = toMin(sch.start_time); m + sch.slot_min <= toMin(sch.end_time); m += sch.slot_min) {
    const time = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    const at = new Date(`${date}T${time}:00`);
    slots.push({ time, free: !busy.has(time) && at > now });
  }
  return slots;
}

const routes = {
  'POST /api/register': async (req) => {
    const { full_name, phone, iin, password } = await readBody(req);
    if (!full_name || full_name.trim().length < 5) throw new HttpError(400, 'Аты-жөніңізді толық жазыңыз');
    if (!/^\+7\d{10}$/.test(phone || '')) throw new HttpError(400, 'Телефон +7XXXXXXXXXX форматында болуы керек');
    if (iin && !/^\d{12}$/.test(iin)) throw new HttpError(400, 'ЖСН 12 саннан тұрады');
    if (!password || password.length < 6) throw new HttpError(400, 'Құпиясөз кемінде 6 таңба');
    if (db.prepare('SELECT 1 FROM users WHERE phone = ?').get(phone)) throw new HttpError(409, 'Бұл нөмір тіркелген');
    const { hash, salt } = hashPassword(password);
    db.prepare(`INSERT INTO users (role, full_name, phone, iin, pass_hash, salt) VALUES ('patient',?,?,?,?,?)`)
      .run(full_name.trim(), phone, iin || null, hash, salt);
    return { ok: true };
  },
  'POST /api/login': async (req, res) => {
    const { phone, password } = await readBody(req);
    const u = db.prepare('SELECT * FROM users WHERE phone = ?').get(phone || '');
    if (!u || hashPassword(password || '', u.salt).hash !== u.pass_hash) throw new HttpError(401, 'Телефон немесе құпиясөз қате');
    const token = crypto.randomBytes(32).toString('hex');
    db.prepare(`INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, datetime('now','+7 days'))`).run(token, u.id);
    res.setHeader('Set-Cookie', `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800`);
    return { id: u.id, role: u.role, full_name: u.full_name };
  },
  'POST /api/logout': async (req, res) => {
    const m = /sid=([a-f0-9]{64})/.exec(req.headers.cookie || '');
    if (m) db.prepare('DELETE FROM sessions WHERE token = ?').run(m[1]);
    res.setHeader('Set-Cookie', 'sid=; Path=/; Max-Age=0');
    return { ok: true };
  },
  'GET /api/me': async (req, res, user) => user,
  'GET /api/specialties': async () => db.prepare('SELECT * FROM specialties ORDER BY name').all(),
  'GET /api/doctors': async (req, res, user, q) => {
    const spec = q.get('specialty');
    return db.prepare(`SELECT d.id, u.full_name, s.name AS specialty, d.cabinet, d.experience
      FROM doctors d JOIN users u ON u.id = d.user_id JOIN specialties s ON s.id = d.specialty_id
      WHERE (? IS NULL OR d.specialty_id = ?) ORDER BY s.name, u.full_name`).all(spec, spec);
  },
  'GET /api/slots': async (req, res, user, q) => freeSlots(Number(q.get('doctor')), q.get('date') || ''),
  'POST /api/appointments': async (req, res, user) => {
    need(user, 'patient');
    const { doctor_id, date, time, complaint } = await readBody(req);
    const slot = freeSlots(Number(doctor_id), date).find((s) => s.time === time);
    if (!slot || !slot.free) throw new HttpError(409, 'Бұл уақыт бос емес, басқасын таңдаңыз');
    const active = db.prepare(`SELECT COUNT(*) AS n FROM appointments WHERE patient_id = ? AND doctor_id = ? AND status = 'booked' AND date >= date('now')`).get(user.id, doctor_id).n;
    if (active > 0) throw new HttpError(409, 'Сіз бұл дәрігерге жазылып қойғансыз');
    try {
      const r = db.prepare('INSERT INTO appointments (patient_id, doctor_id, date, time, complaint) VALUES (?,?,?,?,?)')
        .run(user.id, doctor_id, date, time, (complaint || '').slice(0, 500));
      return { id: Number(r.lastInsertRowid) };
    } catch { throw new HttpError(409, 'Бұл уақытты басқа науқас алып қойды'); }
  },
  'GET /api/appointments/my': async (req, res, user) => {
    need(user, 'patient');
    return db.prepare(`SELECT a.*, u.full_name AS doctor, s.name AS specialty, d.cabinet FROM appointments a
      JOIN doctors d ON d.id = a.doctor_id JOIN users u ON u.id = d.user_id JOIN specialties s ON s.id = d.specialty_id
      WHERE a.patient_id = ? ORDER BY a.date DESC, a.time DESC`).all(user.id);
  },
  'POST /api/appointments/cancel': async (req, res, user) => {
    need(user, 'patient');
    const { id } = await readBody(req);
    const r = db.prepare(`UPDATE appointments SET status = 'cancelled' WHERE id = ? AND patient_id = ? AND status = 'booked'`).run(id, user.id);
    if (!r.changes) throw new HttpError(404, 'Жазылу табылмады');
    return { ok: true };
  },
  'GET /api/doctor/day': async (req, res, user, q) => {
    need(user, 'doctor');
    return db.prepare(`SELECT a.*, u.full_name AS patient, u.phone, u.iin FROM appointments a JOIN users u ON u.id = a.patient_id
      WHERE a.doctor_id = ? AND a.date = ? AND a.status <> 'cancelled' ORDER BY a.time`).all(doctorIdOf(user), q.get('date'));
  },
  'POST /api/doctor/complete': async (req, res, user) => {
    need(user, 'doctor');
    const { id, conclusion } = await readBody(req);
    if (!conclusion || conclusion.trim().length < 3) throw new HttpError(400, 'Қорытынды жазыңыз');
    const r = db.prepare(`UPDATE appointments SET status = 'done', conclusion = ? WHERE id = ? AND doctor_id = ? AND status = 'booked'`)
      .run(conclusion.trim(), id, doctorIdOf(user));
    if (!r.changes) throw new HttpError(404, 'Қабылдау табылмады');
    return { ok: true };
  },
  'GET /api/admin/stats': async (req, res, user) => {
    need(user, 'admin');
    const one = (sql, ...a) => db.prepare(sql).get(...a).n;
    return {
      patients: one(`SELECT COUNT(*) n FROM users WHERE role='patient'`),
      doctors: one('SELECT COUNT(*) n FROM doctors'),
      today: one(`SELECT COUNT(*) n FROM appointments WHERE date = date('now','localtime') AND status <> 'cancelled'`),
      done: one(`SELECT COUNT(*) n FROM appointments WHERE status = 'done'`),
      bySpecialty: db.prepare(`SELECT s.name, COUNT(a.id) AS n FROM specialties s LEFT JOIN doctors d ON d.specialty_id = s.id
        LEFT JOIN appointments a ON a.doctor_id = d.id AND a.status <> 'cancelled' GROUP BY s.id ORDER BY n DESC`).all(),
    };
  },
  'POST /api/admin/doctors': async (req, res, user) => {
    need(user, 'admin');
    const { full_name, phone, password, specialty_id, cabinet, experience } = await readBody(req);
    if (!full_name || !/^\+7\d{10}$/.test(phone || '') || !specialty_id || !cabinet) throw new HttpError(400, 'Барлық өрістерді толтырыңыз');
    const { hash, salt } = hashPassword(password || 'doctor123');
    db.exec('BEGIN');
    try {
      const uid = Number(db.prepare(`INSERT INTO users (role, full_name, phone, pass_hash, salt) VALUES ('doctor',?,?,?,?)`).run(full_name, phone, hash, salt).lastInsertRowid);
      const did = Number(db.prepare('INSERT INTO doctors (user_id, specialty_id, cabinet, experience) VALUES (?,?,?,?)').run(uid, specialty_id, cabinet, Number(experience) || 0).lastInsertRowid);
      for (let wd = 1; wd <= 5; wd++) db.prepare(`INSERT INTO schedules (doctor_id, weekday, start_time, end_time) VALUES (?, ?, '09:00', '15:00')`).run(did, wd);
      db.exec('COMMIT');
      return { id: did };
    } catch (e) { db.exec('ROLLBACK'); throw new HttpError(409, 'Бұл телефон бұрын тіркелген'); }
  },
};

async function handler(req, res) {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/')) {
    const handler = routes[`${req.method} ${url.pathname}`];
    if (!handler) return send(res, 404, { error: 'Табылмады' });
    try {
      const result = await handler(req, res, currentUser(req), url.searchParams);
      send(res, 200, result);
    } catch (e) {
      send(res, e.status || 500, { error: e.status ? e.message : 'Сервер қатесі' });
      if (!e.status) console.error(e);
    }
    return;
  }
  const file = path.join(PUBLIC, url.pathname === '/' ? 'index.html' : path.normalize(url.pathname));
  if (!file.startsWith(PUBLIC) || !fs.existsSync(file)) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}

module.exports = handler;

// Жергілікті іске қосу: node server.js
if (require.main === module) {
  http.createServer(handler).listen(PORT, () => console.log(`ЕмханаOnline: http://localhost:${PORT}`));
}
