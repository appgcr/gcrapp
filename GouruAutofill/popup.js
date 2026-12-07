import { caseValues } from './values.js';
import { valocity } from './portals/valocity.js';
import { vyom } from './portals/vyom.js';

const PORTALS = [valocity, vyom];
valocity.key = 'valocity';
let tabPortal = null; // the portal open in this tab (labels and which files to list)
const portalLabel = () => (tabPortal ? tabPortal.name : 'Portal');
const $ = (id) => document.getElementById(id);
let state = { server: '', token: '', user: null };
let cases = [];
let selected = null;

function show(text, kind) {
  const m = $('msg');
  m.textContent = text;
  m.className = `msg ${kind || ''}`;
  if (!text) m.classList.add('hidden');
}

async function api(path, options = {}) {
  const res = await fetch(`${state.server}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}), ...(options.headers || {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (res.status === 401 || res.status === 403) {
    if (path !== '/api/auth/login') { await logout(); throw new Error('Your Gouru login expired. Please log in again.'); }
  }
  if (!res.ok) throw new Error(body.error || body.message || `Server error ${res.status}`);
  return body;
}

async function logout() {
  state = { server: state.server, token: '', user: null };
  await chrome.storage.local.remove(['token', 'user']);
  render();
}

function render() {
  const loggedIn = !!state.token;
  $('login').classList.toggle('hidden', loggedIn);
  $('main').classList.toggle('hidden', !loggedIn);
  $('logout').classList.toggle('hidden', !loggedIn);
  if (loggedIn) {
    const name = state.user?.name || state.user?.username || '';
    $('who').textContent = name;
    $('avatar').textContent = (name.trim()[0] || 'G').toUpperCase();
    $('role').textContent = ({ SUPER_ADMIN: 'Super admin', ADMIN: 'Branch admin', ENGINEER: 'Engineer', BANK: 'Bank' })[state.user?.role] || 'Logged in';
    drawTabs();
    loadCases();
  }
}

function caseLine(c) {
  const pd = c.propertyDetails || {};
  return [c.fileNumber || c.id, pd.propertyType, pd.village, c.bankName].filter(Boolean).join(' · ');
}

function drawCases() {
  const q = $('search').value.trim().toLowerCase();
  const filter = $('statusFilter').value;
  const statusOk = (c) => filter === 'all'
    || (filter === 'done' && ['Approved', 'Completed'].includes(c.status))
    || (filter === 'review' && c.status === 'Reviewing');
  const rows = cases.filter((c) => statusOk(c) && (!q || `${c.clientName} ${caseLine(c)} ${c.address}`.toLowerCase().includes(q))).slice(0, 60);
  $('cases').innerHTML = '';
  for (const c of rows) {
    const d = document.createElement('div');
    d.className = `case${selected && selected.id === c.id ? ' sel' : ''}`;
    const av = document.createElement('div');
    av.className = 'avatar';
    av.style.cssText = 'width:30px;height:30px;font-size:12px';
    av.textContent = (String(c.clientName || '?').trim()[0] || '?').toUpperCase();
    const info = document.createElement('div');
    info.className = 'info';
    const name = document.createElement('div');
    name.className = 'name';
    const n = document.createElement('span');
    n.textContent = c.clientName || 'No name';
    const pill = document.createElement('span');
    const kind = ['Approved', 'Completed'].includes(c.status) ? 'done' : c.status === 'Reviewing' ? 'review' : 'other';
    pill.className = `pill ${kind}`;
    pill.textContent = c.status === 'Reviewing' ? 'In review' : c.status;
    name.append(n, pill);
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = caseLine(c);
    meta.title = caseLine(c);
    info.append(name, meta);
    d.append(av, info);
    d.onclick = () => { selected = c; setFillReady(); drawCases(); loadValocityFiles(); };
    $('cases').appendChild(d);
  }
  if (!rows.length) $('cases').innerHTML = `<div class="empty">${cases.length ? 'No cases here. Try “All”.' : 'No cases found.'}</div>`;
}

async function loadCases() {
  try {
    $('cases').innerHTML = '<div class="empty">Loading cases…<br>The server may take up to a minute to wake up.</div>';
    cases = await api('/api/cases?view=list');
    drawCases();
  } catch (e) {
    show(e.message, 'err');
  }
}

$('doLogin').onclick = async () => {
  show('');
  state.server = $('server').value.trim().replace(/\/+$/, '');
  try {
    $('doLogin').disabled = true;
    $('doLogin').innerHTML = '<span class="spin"></span>Logging in…';
    const r = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ username: $('user').value.trim(), password: $('pass').value }) });
    state.token = r.token;
    state.user = { name: r.user?.name, username: r.user?.username, role: r.user?.role };
    $('pass').value = '';
    $('pass').type = 'password';
    await chrome.storage.local.set({ server: state.server, token: state.token, user: state.user });
    render();
  } catch (e) {
    show(e.message, 'err');
  } finally {
    $('doLogin').disabled = false;
    $('doLogin').textContent = 'Log in';
  }
};

$('logout').onclick = logout;
$('eye').onclick = () => {
  const show = $('pass').type === 'password';
  $('pass').type = show ? 'text' : 'password';
  $('eyeOpen').classList.toggle('hidden', show);
  $('eyeShut').classList.toggle('hidden', !show);
  $('eye').title = show ? 'Hide password' : 'Show password';
  $('pass').focus();
};
for (const id of ['user', 'pass']) $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') $('doLogin').click(); });

function setFillReady(busy) {
  $('fill').disabled = !selected || !!busy;
  $('fill').classList.toggle('busy', !!busy);
  $('icoPick').classList.toggle('hidden', !!selected);
  $('icoBusy').classList.toggle('hidden', !busy);
  $('fillText').textContent = busy ? 'Filling the form…' : selected ? `Fill this page · ${selected.clientName}` : 'Select a case above';
}
function drawTabs() {
  for (const b of $('tabs').querySelectorAll('button')) b.classList.toggle('on', b.dataset.v === $('statusFilter').value);
}
for (const b of $('tabs').querySelectorAll('button')) {
  b.onclick = () => { $('statusFilter').value = b.dataset.v; drawTabs(); $('statusFilter').onchange(); };
}
$('search').oninput = drawCases;
$('statusFilter').onchange = async () => {
  selected = null;
  setFillReady();
  loadValocityFiles();
  drawCases();
  await chrome.storage.local.set({ statusFilter: $('statusFilter').value });
};

$('fill').onclick = async () => {
  show('');
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const portal = PORTALS.find((p) => p.match(tab?.url || ''));
  if (!portal) { show('Open the portal form (Valocity or LIC VYOM) in this tab first, then press Fill.', 'err'); return; }
  if (portal.pending) { show(`Filling the ${portal.name} form is not set up yet — attaching the files works (below). Send Gouru screenshots of the ${portal.name} valuation form to set it up.`, 'err'); return; }
  try {
    setFillReady(true);
    show('Filling… Valocity’s address search boxes are slow, so this can take up to a minute. You can close this popup — the result appears on the page.', '');
    const full = await api(`/api/cases/${encodeURIComponent(selected.id)}`);
    const fields = portal.fields(caseValues(full));
    const target = { tabId: tab.id, allFrames: false };
    await chrome.scripting.executeScript({ target, files: ['fill.js'] });
    const [{ result }] = await chrome.scripting.executeScript({
      target,
      func: (f, o) => gouruFill(f, o), // eslint-disable-line no-undef
      args: [fields, { overwrite: $('overwrite').checked }],
    });
    show(`${portal.name}: filled ${result.done}, please check ${result.guessed}, not filled ${result.missing.length}.\nThe list is shown on the page. Press Save there yourself.`, 'ok');
  } catch (e) {
    show(e.message, 'err');
  } finally {
    setFillReady();
  }
};

// ── Valocity files: only the files marked for Valocity in the Gouru app, attached into Valocity's upload box ──
let vFiles = [];
async function loadValocityFiles() {
  vFiles = [];
  $('vf').classList.toggle('hidden', !selected);
  $('vfList').innerHTML = '';
  if (!selected) return;
  const forCase = selected.id;
  $('vfCount').textContent = '';
  $('vfList').innerHTML = '<div class="vf-s">Loading…</div>';
  try {
    const r = await api(`/api/cases/${encodeURIComponent(forCase)}/valocity-files`);
    if (!selected || selected.id !== forCase) return;
    const want = tabPortal ? tabPortal.key : null; // older files have no portal → Valocity
    vFiles = (r.files || []).filter((f) => !want || (f.portal || 'valocity') === want);
  } catch (e) {
    $('vfList').innerHTML = '';
    show(e.message, 'err');
    return;
  }
  drawValocityFiles();
}
function drawValocityFiles() {
  $('vfCount').textContent = vFiles.length ? `(${vFiles.length})` : '';
  $('vfAll').classList.toggle('hidden', vFiles.length < 2);
  $('vfList').innerHTML = '';
  if (!vFiles.length) { $('vfList').innerHTML = '<div class="vf-s">None added yet. In the Gouru app: open the case → portal files → Add, Camera or From this case.</div>'; return; }
  for (const f of vFiles) {
    const row = document.createElement('div');
    row.className = 'vf-r';
    const a = document.createElement('a');
    a.href = `${state.server}${f.url}`;
    a.target = '_blank';
    a.textContent = f.name;
    a.title = 'Open the file';
    const b = document.createElement('button');
    b.className = 'vf-b';
    b.textContent = 'Attach';
    b.onclick = () => attachFiles([f], [b]);
    f.btn = b;
    row.append(a, b);
    $('vfList').appendChild(row);
  }
}
async function asBase64(url) {
  const r = await fetch(`${state.server}${url}`);
  if (!r.ok) throw new Error('Could not download the file from Gouru.');
  const blob = await r.blob();
  const b64 = await new Promise((ok, bad) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1] || ''); fr.onerror = bad; fr.readAsDataURL(blob); });
  return { b64, type: blob.type };
}
async function attachFiles(list, buttons) {
  show('');
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!PORTALS.some((p) => p.match(tab?.url || ''))) { show('Open the job on Valocity or LIC VYOM in this tab first, then press Attach.', 'err'); return; }
  buttons.forEach((b) => { b.disabled = true; b.textContent = '…'; });
  try {
    const payload = [];
    for (const f of list) { const got = await asBase64(f.url); payload.push({ name: f.name, type: got.type || f.type, b64: got.b64 }); }
    const target = { tabId: tab.id, allFrames: false };
    await chrome.scripting.executeScript({ target, files: ['attach.js'] });
    const [{ result }] = await chrome.scripting.executeScript({ target, func: (l) => gouruAttach(l), args: [payload] }); // eslint-disable-line no-undef
    if (!result || !result.ok) throw new Error(`No upload box found on this page. In ${portalLabel()}, open the place where you add photos / documents, then press Attach again.`);
    const done = list.slice(0, result.count);
    for (const f of done) if (f.btn) { f.btn.textContent = 'Attached'; f.btn.classList.add('done'); }
    let text = `Attached ${result.count} file${result.count === 1 ? '' : 's'} to ${portalLabel()}'s upload box. Check they appear there, then save in ${portalLabel()}.`;
    if (result.count < list.length) text += `\nThis upload box takes one file at a time — press Attach on the next file.`;
    show(text, 'ok');
  } catch (e) {
    show(e.message, 'err');
  } finally {
    buttons.forEach((b) => { if (!b.classList.contains('done')) { b.disabled = false; b.textContent = b.id === 'vfAll' ? 'Attach all' : 'Attach'; } else b.disabled = false; });
  }
}
$('vfAll').onclick = () => attachFiles(vFiles, [$('vfAll')]);

(async () => {
  try { const [t] = await chrome.tabs.query({ active: true, currentWindow: true }); tabPortal = PORTALS.find((p) => p.match((t && t.url) || '')) || null; } catch { tabPortal = null; }
  $('vfName').textContent = `${portalLabel()} files`;
  $('vfHint').textContent = `Only these files go to ${portalLabel()}. Open its upload box first, then press Attach.`;
  const saved = await chrome.storage.local.get(['server', 'token', 'user', 'statusFilter']);
  if (saved.statusFilter) $('statusFilter').value = saved.statusFilter;
  state.server = 'https://gcrapp-api.onrender.com';
  $('server').value = state.server;
  state.token = saved.token || '';
  state.user = saved.user || null;
  render();
})();
