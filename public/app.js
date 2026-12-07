// ЕмханаOnline — клиенттік бөлік (бір беттік қосымша)
const app = document.getElementById('app');
const nav = document.getElementById('nav');
let me = null;

const ROLE = { patient: 'Науқас', doctor: 'Дәрігер', admin: 'Әкімші' };
const STATUS = { booked: 'Жазылған', done: 'Қабылданды', cancelled: 'Бас тартылды' };
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const DAYS = ['Жс', 'Дс', 'Сс', 'Ср', 'Бс', 'Жм', 'Сб'];

async function api(method, url, body) {
  const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || 'Қате');
  return data;
}

function renderNav() {
  const links = [];
  if (!me) links.push('<a href="#/">Дәрігерлер</a>', '<a href="#/login">Кіру</a>', '<a class="btn" href="#/register">Тіркелу</a>');
  else {
    if (me.role === 'patient') links.push('<a href="#/">Дәрігерлер</a>', '<a href="#/my">Менің жазылуларым</a>');
    if (me.role === 'doctor') links.push('<a href="#/doctor">Қабылдау кестесі</a>');
    if (me.role === 'admin') links.push('<a href="#/admin">Басқару панелі</a>', '<a href="#/">Дәрігерлер</a>');
    links.push(`<span class="who">${esc(me.full_name)} · ${ROLE[me.role]}</span>`, '<a href="#" id="out">Шығу</a>');
  }
  nav.innerHTML = links.join('');
  const out = document.getElementById('out');
  if (out) out.onclick = async (e) => { e.preventDefault(); await api('POST', '/api/logout'); me = null; location.hash = '#/'; renderNav(); };
}

// Басты бет: мамандықтар мен дәрігерлер тізімі
async function pageHome() {
  const specs = await api('GET', '/api/specialties');
  const sel = new URLSearchParams(location.hash.split('?')[1]).get('s');
  const doctors = await api('GET', '/api/doctors' + (sel ? `?specialty=${sel}` : ''));
  app.innerHTML = `
    <section class="hero"><h1>Дәрігерге кезексіз жазылыңыз</h1>
      <p>Мамандықты таңдаңыз, дәрігердің бос уақытын көріңіз және қабылдауға бір минутта жазылыңыз. Тіркеу орнына қоңырау шалудың қажеті жоқ.</p></section>
    <h2>Мамандықтар</h2>
    <div><a class="chip ${sel ? '' : 'on'}" href="#/">Барлығы</a>${specs.map((s) => `<a class="chip ${sel == s.id ? 'on' : ''}" href="#/?s=${s.id}">${esc(s.name)}</a>`).join('')}</div>
    <h2>Дәрігерлер</h2>
    <div class="grid">${doctors.map((d) => `<div class="card"><p class="muted">${esc(d.specialty)}</p><h3>${esc(d.full_name)}</h3>
      <p class="muted">Кабинет ${esc(d.cabinet)} · өтілі ${d.experience} жыл</p><br><a class="btn" href="#/book/${d.id}">Жазылу</a></div>`).join('')}</div>`;
}

function formPage(title, fields, submitText, onSubmit, extra = '') {
  app.innerHTML = `<h1>${title}</h1><br><form class="box" id="f">${fields}<div class="err" id="err"></div><button class="btn">${submitText}</button>${extra}</form>`;
  document.getElementById('f').onsubmit = async (e) => {
    e.preventDefault();
    try { await onSubmit(Object.fromEntries(new FormData(e.target))); } catch (x) { document.getElementById('err').textContent = x.message; }
  };
}

function pageLogin() {
  formPage('Жүйеге кіру', `<label>Телефон<input name="phone" placeholder="+77020000001" required></label>
    <label>Құпиясөз<input name="password" type="password" required></label>`, 'Кіру', async (v) => {
    me = await api('POST', '/api/login', v); renderNav();
    location.hash = me.role === 'doctor' ? '#/doctor' : me.role === 'admin' ? '#/admin' : '#/my';
  }, '<p class="muted">Аккаунтыңыз жоқ па? <a href="#/register">Тіркеліңіз</a></p>');
}

function pageRegister() {
  formPage('Науқас ретінде тіркелу', `<label>Аты-жөні<input name="full_name" required></label>
    <label>Телефон<input name="phone" placeholder="+7XXXXXXXXXX" required></label>
    <label>ЖСН (міндетті емес)<input name="iin" maxlength="12"></label>
    <label>Құпиясөз<input name="password" type="password" minlength="6" required></label>`, 'Тіркелу', async (v) => {
    await api('POST', '/api/register', v);
    me = await api('POST', '/api/login', { phone: v.phone, password: v.password }); renderNav(); location.hash = '#/';
  });
}

// Жазылу беті: күн мен бос уақытты таңдау
async function pageBook(id) {
  if (!me) { location.hash = '#/login'; return; }
  const doc = (await api('GET', '/api/doctors')).find((d) => d.id == id);
  const days = []; const d = new Date();
  while (days.length < 7) { if (d.getDay() !== 0) days.push(new Date(d)); d.setDate(d.getDate() + 1); }
  let date = iso(days[0]); let time = null;
  app.innerHTML = `<p class="muted">${esc(doc.specialty)} · кабинет ${esc(doc.cabinet)}</p><h1>${esc(doc.full_name)}</h1>
    <h2>Күнді таңдаңыз</h2><div id="days"></div><h2>Бос уақыт</h2><div class="slots" id="slots"></div>
    <label style="max-width:520px">Шағымыңыз (міндетті емес)<textarea id="complaint" rows="3" placeholder="Мысалы: үш күннен бері басым ауырады"></textarea></label>
    <br><div class="err" id="err"></div><button class="btn" id="go">Қабылдауға жазылу</button>`;
  const drawDays = () => { document.getElementById('days').innerHTML = days.map((x) => `<span class="chip ${iso(x) === date ? 'on' : ''}" data-d="${iso(x)}">${DAYS[x.getDay()]}, ${x.getDate()}.${String(x.getMonth() + 1).padStart(2, '0')}</span>`).join(''); };
  const drawSlots = async () => {
    const slots = await api('GET', `/api/slots?doctor=${id}&date=${date}`);
    document.getElementById('slots').innerHTML = slots.length ? slots.map((s) => `<div class="slot ${s.free ? '' : 'busy'} ${s.time === time ? 'sel' : ''}" data-t="${s.free ? s.time : ''}">${s.time}</div>`).join('') : '<p class="muted">Бұл күні дәрігер қабылдамайды</p>';
  };
  document.getElementById('days').onclick = (e) => { if (e.target.dataset.d) { date = e.target.dataset.d; time = null; drawDays(); drawSlots(); } };
  document.getElementById('slots').onclick = (e) => { if (e.target.dataset.t) { time = e.target.dataset.t; drawSlots(); } };
  document.getElementById('go').onclick = async () => {
    try {
      if (!time) throw new Error('Уақытты таңдаңыз');
      await api('POST', '/api/appointments', { doctor_id: Number(id), date, time, complaint: document.getElementById('complaint').value });
      location.hash = '#/my?new=1';
    } catch (x) { document.getElementById('err').textContent = x.message; drawSlots(); }
  };
  drawDays(); drawSlots();
}

// Науқастың жеке кабинеті
async function pageMy() {
  if (!me) { location.hash = '#/login'; return; }
  const list = await api('GET', '/api/appointments/my');
  const fresh = location.hash.includes('new=1');
  app.innerHTML = `<h1>Менің жазылуларым</h1>${fresh ? '<p class="ok">Сіз қабылдауға сәтті жазылдыңыз!</p>' : ''}<br>
    <table><tr><th>Күні, уақыты</th><th>Дәрігер</th><th>Кабинет</th><th>Мәртебе</th><th>Қорытынды</th><th></th></tr>
    ${list.map((a) => `<tr><td>${a.date.split('-').reverse().join('.')}<br><b>${a.time}</b></td><td>${esc(a.doctor)}<br><span class="muted">${esc(a.specialty)}</span></td>
      <td>${esc(a.cabinet)}</td><td><span class="st ${a.status}">${STATUS[a.status]}</span></td><td>${esc(a.conclusion || '—')}</td>
      <td>${a.status === 'booked' ? `<button class="btn red" data-c="${a.id}">Бас тарту</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6">Әзірге жазылу жоқ</td></tr>'}</table>`;
  app.onclick = async (e) => { if (e.target.dataset.c && confirm('Жазылудан бас тартасыз ба?')) { await api('POST', '/api/appointments/cancel', { id: Number(e.target.dataset.c) }); pageMy(); } };
}

// Дәрігердің күнделікті қабылдау кестесі
async function pageDoctor() {
  if (!me) { location.hash = '#/login'; return; }
  const date = new URLSearchParams(location.hash.split('?')[1]).get('d') || iso(new Date());
  const list = await api('GET', `/api/doctor/day?date=${date}`);
  app.innerHTML = `<h1>Қабылдау кестесі</h1><br><label style="max-width:220px">Күні<input type="date" id="d" value="${date}"></label><br>
    <table><tr><th>Уақыты</th><th>Науқас</th><th>Шағымы</th><th>Мәртебе</th><th>Қорытынды</th></tr>
    ${list.map((a) => `<tr><td><b>${a.time}</b></td><td>${esc(a.patient)}<br><span class="muted">${esc(a.phone)}${a.iin ? ' · ЖСН ' + esc(a.iin) : ''}</span></td>
      <td>${esc(a.complaint || '—')}</td><td><span class="st ${a.status}">${STATUS[a.status]}</span></td>
      <td>${a.status === 'booked' ? `<textarea rows="2" id="c${a.id}" placeholder="Диагноз, ұсыныстар"></textarea><br><button class="btn" data-id="${a.id}">Қабылдау аяқталды</button>` : esc(a.conclusion)}</td></tr>`).join('') || '<tr><td colspan="5">Бұл күні жазылу жоқ</td></tr>'}</table>`;
  document.getElementById('d').onchange = (e) => { location.hash = `#/doctor?d=${e.target.value}`; };
  app.onclick = async (e) => {
    const id = e.target.dataset.id; if (!id) return;
    try { await api('POST', '/api/doctor/complete', { id: Number(id), conclusion: document.getElementById('c' + id).value }); pageDoctor(); } catch (x) { alert(x.message); }
  };
}

// Әкімшінің басқару панелі
async function pageAdmin() {
  if (!me) { location.hash = '#/login'; return; }
  const [s, specs] = await Promise.all([api('GET', '/api/admin/stats'), api('GET', '/api/specialties')]);
  const max = Math.max(1, ...s.bySpecialty.map((x) => x.n));
  app.innerHTML = `<h1>Басқару панелі</h1><br>
    <div class="stats"><div class="card stat"><b>${s.patients}</b>Науқастар</div><div class="card stat"><b>${s.doctors}</b>Дәрігерлер</div>
    <div class="card stat"><b>${s.today}</b>Бүгінгі жазылу</div><div class="card stat"><b>${s.done}</b>Өткен қабылдау</div></div>
    <div class="row"><div style="flex:1;min-width:320px"><h2>Мамандықтар бойынша жазылу</h2><div class="card">
      ${s.bySpecialty.map((x) => `<p>${esc(x.name)} — ${x.n}</p><div class="bar" style="width:${(x.n / max) * 100}%;min-width:4px"></div><br>`).join('')}</div></div>
    <div><h2>Жаңа дәрігер қосу</h2><form class="box" id="f">
      <label>Аты-жөні<input name="full_name" required></label><label>Телефон<input name="phone" placeholder="+7XXXXXXXXXX" required></label>
      <label>Мамандығы<select name="specialty_id">${specs.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select></label>
      <label>Кабинет<input name="cabinet" required></label><label>Өтілі (жыл)<input name="experience" type="number" min="0" value="1"></label>
      <div class="err" id="err"></div><button class="btn">Қосу</button></form></div></div>`;
  document.getElementById('f').onsubmit = async (e) => {
    e.preventDefault();
    try { await api('POST', '/api/admin/doctors', Object.fromEntries(new FormData(e.target))); pageAdmin(); } catch (x) { document.getElementById('err').textContent = x.message; }
  };
}

async function route() {
  app.onclick = null;
  const h = location.hash.slice(1).split('?')[0] || '/';
  try {
    if (h === '/login') return pageLogin();
    if (h === '/register') return pageRegister();
    if (h.startsWith('/book/')) return await pageBook(h.split('/')[2]);
    if (h === '/my') return await pageMy();
    if (h === '/doctor') return await pageDoctor();
    if (h === '/admin') return await pageAdmin();
    return await pageHome();
  } catch (e) { app.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
}

window.onhashchange = route;
(async () => { me = await api('GET', '/api/me'); renderNav(); route(); })();
