// Деректер қорын құру және бастапқы деректермен толтыру
const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');

// Vercel-де тек /tmp каталогына жазуға болады
const db = new DatabaseSync(process.env.DB_FILE || (process.env.VERCEL ? '/tmp/emkhana.db' : __dirname + '/emkhana.db'));
db.exec('PRAGMA foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  role TEXT NOT NULL CHECK (role IN ('patient','doctor','admin')),
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  iin TEXT,
  pass_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS specialties (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS doctors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  specialty_id INTEGER NOT NULL REFERENCES specialties(id),
  cabinet TEXT NOT NULL,
  experience INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS schedules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doctor_id INTEGER NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 6),
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  slot_min INTEGER NOT NULL DEFAULT 20
);
CREATE TABLE IF NOT EXISTS appointments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id INTEGER NOT NULL REFERENCES users(id),
  doctor_id INTEGER NOT NULL REFERENCES doctors(id),
  date TEXT NOT NULL,
  time TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked','done','cancelled')),
  complaint TEXT,
  conclusion TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_slot ON appointments(doctor_id, date, time) WHERE status <> 'cancelled';
`);

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.pbkdf2Sync(password, salt, 100000, 32, 'sha256').toString('hex');
  return { hash, salt };
}

function seed() {
  if (db.prepare('SELECT COUNT(*) AS n FROM users').get().n > 0) return;
  const addUser = db.prepare('INSERT INTO users (role, full_name, phone, iin, pass_hash, salt) VALUES (?,?,?,?,?,?)');
  const user = (role, name, phone, iin, pass) => {
    const { hash, salt } = hashPassword(pass);
    return Number(addUser.run(role, name, phone, iin, hash, salt).lastInsertRowid);
  };
  user('admin', 'Емхана әкімшісі', '+77000000001', null, 'admin123');
  const specs = ['Терапевт', 'Педиатр', 'Кардиолог', 'Невропатолог', 'Офтальмолог', 'Стоматолог'];
  const addSpec = db.prepare('INSERT INTO specialties (name) VALUES (?)');
  specs.forEach((s) => addSpec.run(s));
  const docs = [
    ['Ахметова Гүлнар Сериковна', '+77010000001', 1, '105', 12],
    ['Жұмабеков Ерлан Маратұлы', '+77010000002', 1, '107', 6],
    ['Сейітова Айгерім Болатқызы', '+77010000003', 2, '210', 9],
    ['Құдайбергенов Нұрлан Асқарұлы', '+77010000004', 3, '304', 15],
    ['Омарова Динара Ержанқызы', '+77010000005', 4, '306', 8],
    ['Тоқтаров Самат Әділұлы', '+77010000006', 5, '112', 11],
    ['Байжанова Әсем Қайратқызы', '+77010000007', 6, '015', 5],
  ];
  const addDoc = db.prepare('INSERT INTO doctors (user_id, specialty_id, cabinet, experience) VALUES (?,?,?,?)');
  const addSch = db.prepare('INSERT INTO schedules (doctor_id, weekday, start_time, end_time, slot_min) VALUES (?,?,?,?,?)');
  docs.forEach(([name, phone, spec, cab, exp], i) => {
    const uid = user('doctor', name, phone, null, 'doctor123');
    const did = Number(addDoc.run(uid, spec, cab, exp).lastInsertRowid);
    for (let wd = 1; wd <= 5; wd++) {
      const morning = (i + wd) % 2 === 0;
      addSch.run(did, wd, morning ? '08:00' : '14:00', morning ? '13:00' : '19:00', 20);
    }
  });
  const p1 = user('patient', 'Сагатова Инкар Есеновна', '+77020000001', '040512600123', 'patient123');
  const p2 = user('patient', 'Нұрланов Арман Серікұлы', '+77020000002', '990301300456', 'patient123');
  const p3 = user('patient', 'Ержанова Мадина Талғатқызы', '+77020000003', '980101000003', 'patient123');
  // Көрсетуге арналған жазылулар (бүгін және алдағы күндер)
  const day = (n) => { const x = new Date(); x.setDate(x.getDate() + n); if (x.getDay() === 0) x.setDate(x.getDate() + 1);
    return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
  const ap = db.prepare('INSERT INTO appointments (patient_id, doctor_id, date, time, status, complaint, conclusion) VALUES (?,?,?,?,?,?,?)');
  ap.run(p1, 4, day(-10), '09:00', 'done', 'Жүрек тұсы шаншиды', 'ЭКГ қалыпты. Холтерлік мониторинг тағайындалды');
  ap.run(p1, 3, day(2), '10:20', 'booked', 'Баланың тұмауы', null);
  ap.run(p2, 1, day(0), '18:00', 'booked', 'Қан қысымы көтеріледі', null);
  ap.run(p3, 1, day(0), '18:20', 'booked', 'Жөтел, дене қызуы 37.5', null);
  ap.run(p3, 1, day(1), '14:00', 'booked', 'Профилактикалық тексеру', null);
}
seed();

module.exports = { db, hashPassword };
