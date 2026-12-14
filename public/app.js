const API = 'api.php?path=api';

// ==========================================
// SESSÃO: envia o token em toda chamada à API e trata sessão expirada
// ==========================================
const _origFetch = window.fetch.bind(window);

// A hospedagem (InfinityFree) responde com uma página de desafio (aes.js) quando falta o cookie __test.
// Resolvemos isso em segundo plano, num iframe invisível, e repetimos a chamada: o usuário não vê nada.
let challengePromise = null;
function solveHostChallenge() {
  if (challengePromise) return challengePromise;
  challengePromise = new Promise(resolve => {
    const f = document.createElement('iframe');
    f.setAttribute('aria-hidden', 'true');
    f.tabIndex = -1;
    f.style.cssText = 'position:absolute;width:0;height:0;border:0;visibility:hidden;pointer-events:none';
    let loads = 0, finished = false;
    const done = () => { if (finished) return; finished = true; f.remove(); challengePromise = null; resolve(); };
    f.onload = () => { if (++loads >= 2) setTimeout(done, 100); };   // 1ª carga = desafio, 2ª = redirecionamento já liberado
    setTimeout(done, 6000);                                             // segurança
    f.src = 'api.php?path=api/auth/ping';
    document.body.appendChild(f);
  });
  return challengePromise;
}

async function isHostChallenge(res) {
  const ct = res.headers.get('content-type') || '';
  if (ct.indexOf('text/html') === -1) return false;
  try { return (await res.clone().text()).indexOf('aes.js') !== -1; } catch (_) { return false; }
}

window.fetch = async function (input, init) {
  const url = typeof input === 'string' ? input : (input && input.url) || '';
  const isApi = url.indexOf('api.php') !== -1;
  if (isApi) {
    const token = localStorage.getItem('authToken');
    if (token) {
      init = Object.assign({}, init, { headers: Object.assign({}, (init && init.headers) || {}, { 'X-Auth-Token': token }) });
    }
  }
  let res = await _origFetch(input, init);
  if (isApi && await isHostChallenge(res)) {
    await solveHostChallenge();
    res = await _origFetch(input, init);
  }
  if (isApi && res.status === 401 && url.indexOf('/auth/') === -1 && localStorage.getItem('authToken')) {
    handleSessionExpired();
  }
  return res;
};

// Apaga TUDO que pertence ao usuário anterior (memória, localStorage e tela)
function resetUserState() {
  ['userId', 'authToken', 'userName', 'email', 'geocheck_pfp', 'geocheck_profile'].forEach(k => localStorage.removeItem(k));
  anchors = [];
  currentAnchorId = null;
  editingAnchorId = null;
  settings = { notify: true, sound: true, defaultRadius: 100 };
  temporaryChecklist = [];
  updatePfpDisplay(null);
  const nameEl = document.getElementById('profile-name');
  const emailEl = document.getElementById('profile-email');
  if (nameEl) nameEl.value = '';
  if (emailEl) emailEl.value = '';
  const list = document.getElementById('anchor-list');
  if (list) list.innerHTML = '';
  const hist = document.getElementById('history-list');
  if (hist) hist.innerHTML = '';
  renderAnchorList();
  updateSettingsUI();
}

function handleSessionExpired() {
  resetUserState();
  const navBar = document.querySelector('.nav-bar');
  if (navBar) navBar.style.display = 'none';
  showScreen('auth');
  showNotification('Sessão expirada. Faça login novamente.', true);
}

// Carrega do servidor tudo que é da conta logada
async function loadAccountData() {
  await loadUserProfile();
  loadCustomAudioFromStorage();
  await loadSettings();
  await loadAnchors();
  await loadHistory();
}

let map = null, marker = null, circle = null;
let anchors = [];
let settings = { notify: true, sound: true, defaultRadius: 100 };
let watchId = null;
let searchDebounce = null;
let currentAnchorId = null;
let editingAnchorId = null;
let selectedColor = '#4ade80';
let audioCtx = null;
let mapInitialized = false;
let isMapFullscreen = false;
let currentLayerType = 'satellite';
let customAudioUrl = null;

const tileLayers = {
  satellite: L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    attribution: 'Esri', maxZoom: 18, minZoom: 2
  }),
  street: L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: 'OpenStreetMap', maxZoom: 18, minZoom: 2
  })
};

document.addEventListener('DOMContentLoaded', async () => {
    if (localStorage.getItem('userId') && !localStorage.getItem('authToken')) resetUserState();
    const loggedInUser = localStorage.getItem('userId');
    const navBar = document.querySelector('.nav-bar');

    if (loggedInUser) {
        showScreen('home'); 
        if (navBar) navBar.style.display = 'flex';
        
    } else {
        console.log("Nenhuma sessão ativa. Exibindo login...");
        showScreen('auth'); 
        if (navBar) navBar.style.display = 'none';
    }

    // Evento de Logout
    const logoutBtn = document.getElementById('btn-logout') || document.querySelector('.btn-logout');
    if (logoutBtn) {
        logoutBtn.addEventListener('click', (e) => {
            e.preventDefault();
            confirmLogout();
        });
    }
});


  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
  startTracking();
  initResizeHandle();
;
function getAudioCtx() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}

function playAlarmBeep(ctx, now, freq, duration) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.connect(g); g.connect(ctx.destination);
  o.type = 'square';
  o.frequency.setValueAtTime(freq, now);
  g.gain.setValueAtTime(0.4, now);
  g.gain.exponentialRampToValueAtTime(0.001, now + duration);
  o.start(now); o.stop(now + duration);
}

function playSound(type) {
  if (type === 'custom' && customAudioUrl) {
    const a = new Audio(customAudioUrl);
    a.play().catch(() => {});
    return;
  }
  const ctx = getAudioCtx();
  const now = ctx.currentTime;
  for (let rep = 0; rep < 3; rep++) {
    const t = now + rep * 0.6;
    playAlarmBeep(ctx, t, 880, 0.15);
    playAlarmBeep(ctx, t + 0.2, 880, 0.15);
  }
}

function previewSound() {
  playSound('beep');
}

function previewCustomSound() {
  if (!customAudioUrl) { showToast('Nenhum áudio carregado'); return; }
  const a = new Audio(customAudioUrl);
  a.play().catch(() => {});
}

function onSoundChange() {
  const val = document.getElementById('anchor-sound').value;
  const customBox = document.getElementById('custom-audio-box');
  const beepBox = document.getElementById('beep-preview-box');
  if (val === 'custom') {
    customBox.classList.remove('hidden');
    beepBox.classList.add('hidden');
  } else {
    customBox.classList.add('hidden');
    beepBox.classList.remove('hidden');
  }
}

function handleAudioUpload(input) {
  const file = input.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = e => {
    customAudioUrl = e.target.result;
    localStorage.setItem('geocheck_custom_sound', customAudioUrl);
    document.getElementById('audio-status').textContent = 'Áudio carregado: ' + file.name;
    showToast('Áudio salvo');
  };
  reader.readAsDataURL(file);
}

function loadCustomAudioFromStorage() {
  const stored = localStorage.getItem('geocheck_custom_sound');
  if (stored) customAudioUrl = stored;
}

function getMarkerIcon(color) {
  return L.divIcon({
    className: 'custom-marker',
    html: '<div style="width:28px;height:28px;background:' + color + ';border-radius:50%;border:3px solid #fff;box-shadow:0 2px 12px rgba(0,0,0,0.6);"></div>',
    iconSize: [28, 28], iconAnchor: [14, 14]
  });
}

function initMap() {
  if (map) { map.remove(); map = null; }
  const mapEl = document.getElementById('map');
  if (!mapEl) return;
  map = L.map('map', { zoomControl: false, maxZoom: 18, minZoom: 2 }).setView([-23.55, -46.63], 12);
  tileLayers[currentLayerType].addTo(map);
  marker = L.marker([-23.55, -46.63], { draggable: true, icon: getMarkerIcon(selectedColor) }).addTo(map);
  circle = L.circle([-23.55, -46.63], { radius: parseInt(document.getElementById('anchor-radius')?.value) || 100, color: selectedColor, weight: 3, fillOpacity: 0.2 }).addTo(map);
  marker.on('dragend', e => {
    circle.setLatLng(e.target.getLatLng());
    reverseGeocode(e.target.getLatLng().lat, e.target.getLatLng().lng);
  });
  mapInitialized = true;
}

function ensureMapSize() {
  if (map) setTimeout(() => map.invalidateSize(), 200);
}

function updateMap(lat, lng, radius) {
  if (!map) return;
  const r = radius || parseInt(document.getElementById('anchor-radius')?.value) || 100;
  map.setView([lat, lng], 16);
  marker.setLatLng([lat, lng]);
  circle.setLatLng([lat, lng]);
  circle.setRadius(r);
  circle.setStyle({ color: selectedColor });
}

// Raio em tempo real: atualiza o círculo enquanto digita/muda o valor
function syncRadiusToMap() {
  const r = parseInt(document.getElementById('anchor-radius').value);
  if (circle && r > 0) circle.setRadius(r);
}
const anchorRadiusInput = document.getElementById('anchor-radius');
if (anchorRadiusInput) {
  ['input', 'change', 'keyup'].forEach(ev => anchorRadiusInput.addEventListener(ev, syncRadiusToMap));
}

function toggleMapType() {
  if (!map) return;
  currentLayerType = currentLayerType === 'satellite' ? 'street' : 'satellite';
  map.eachLayer(l => { if (l instanceof L.TileLayer) map.removeLayer(l); });
  tileLayers[currentLayerType].addTo(map);
}

function toggleMapFullscreen() {
  const outer = document.getElementById('map-outer');
  const icon = document.getElementById('fs-icon');
  isMapFullscreen = !isMapFullscreen;
  if (isMapFullscreen) {
    outer.style.position = 'fixed';
    outer.style.top = '0'; outer.style.left = '0'; outer.style.right = '0'; outer.style.bottom = '0';
    outer.style.zIndex = '999';
    outer.style.borderRadius = '0';
    document.getElementById('map').style.height = '100vh';
    icon.innerHTML = '<path d="M8 3v3H5m14 0h-3V3m0 18v-3h3M5 16h3v3"/>';
  } else {
    outer.style.position = '';
    outer.style.top = ''; outer.style.left = ''; outer.style.right = ''; outer.style.bottom = '';
    outer.style.zIndex = '';
    outer.style.borderRadius = '';
    document.getElementById('map').style.height = '';
    icon.innerHTML = '<path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/>';
  }
  ensureMapSize();
}

function initResizeHandle() {
  const handle = document.getElementById('resize-handle');
  const mapEl = document.getElementById('map');
  if (!handle || !mapEl) return;
  let isDragging = false, startY, startH;
  handle.addEventListener('mousedown', e => { isDragging = true; startY = e.clientY; startH = mapEl.offsetHeight; document.body.style.cursor = 'ns-resize'; e.preventDefault(); });
  handle.addEventListener('touchstart', e => { isDragging = true; startY = e.touches[0].clientY; startH = mapEl.offsetHeight; e.preventDefault(); }, { passive: false });
  const onMove = (clientY) => {
    if (!isDragging) return;
    const delta = clientY - startY;
    let newH = startH + delta;
    if (newH < 200) newH = 200;
    if (newH > window.innerHeight - 100) newH = window.innerHeight - 100;
    mapEl.style.height = newH + 'px';
    if (map) map.invalidateSize();
  };
  window.addEventListener('mousemove', e => onMove(e.clientY));
  window.addEventListener('touchmove', e => onMove(e.touches[0].clientY), { passive: false });
  const endDrag = () => { isDragging = false; document.body.style.cursor = ''; };
  window.addEventListener('mouseup', endDrag);
  window.addEventListener('touchend', endDrag);
}

function useCurrentPos() {
  const btn = document.getElementById('btn-gps');
  if (!navigator.geolocation) { showToast('Seu navegador não suporta GPS'); return; }
  const host = window.location.hostname; const isLocal = host === 'localhost' || host === '127.0.0.1' || host.startsWith('192.168.') || host.startsWith('10.');
  const isHttps = window.location.protocol === 'https:';
  if (!isLocal && !isHttps) {
    showToast('GPS precisa de HTTPS fora do localhost. Use a busca por endereço.');
    return;
  }
  btn.disabled = true;
  const origText = btn.textContent;
  btn.textContent = 'Buscando GPS…';
  navigator.geolocation.getCurrentPosition(
    pos => {
      const r = parseInt(document.getElementById('anchor-radius').value) || 100;
      if (!mapInitialized) initMap();
      updateMap(pos.coords.latitude, pos.coords.longitude, r);
      reverseGeocode(pos.coords.latitude, pos.coords.longitude);
      showToast('Localizado. Precisão: ±' + Math.round(pos.coords.accuracy) + 'm');
      btn.disabled = false; btn.textContent = origText;
    },
    err => {
      let msg = 'Erro no GPS';
      if (err.code === 1) msg = 'Permissão negada. Ative a localização no navegador.';
      else if (err.code === 2) msg = 'GPS indisponível. Tente em um local aberto.';
      else if (err.code === 3) msg = 'O GPS demorou demais. Tente de novo.';
      showToast(msg);
      btn.disabled = false; btn.textContent = origText;
    },
    { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 }
  );
}

function openSearchScreen() {
  showScreen('search');
  setTimeout(() => document.getElementById('search-input').focus(), 100);
}

function backFromSearch() {
  if (document.getElementById('screen-anchor').classList.contains('active')) {
    showScreen('anchor');
    setTimeout(ensureMapSize, 100);
  } else {
    showScreen('home');
  }
}

function onSearchInput() {
  clearTimeout(searchDebounce);
  const q = document.getElementById('search-input').value.trim();
  if (q.length < 3) return;
  searchDebounce = setTimeout(() => doSearch(), 600);
}

// Lê a resposta como texto e converte em JSON; se vier HTML (erro do servidor/proteção da hospedagem), explica o motivo
async function readJsonSafe(response) {
  const raw = await response.text();
  try {
    return JSON.parse(raw);
  } catch (_) {
    console.error('Resposta não-JSON do servidor (' + response.status + '):', raw.slice(0, 500));
    // Proteção anti-bot da InfinityFree (aes.js): recarregar a página gera o cookie e libera a API
    if (raw.indexOf('aes.js') !== -1 || raw.indexOf('__test') !== -1) {
      let tried = false;
      try { tried = sessionStorage.getItem('aes_reload') === '1'; sessionStorage.setItem('aes_reload', '1'); } catch (_) {}
      if (!tried) { location.reload(); return { success: false, error: 'Reconectando ao servidor...' }; }
      return { success: false, error: 'O servidor bloqueou a requisição (proteção da hospedagem). Recarregue a página e tente de novo.' };
    }
    const text = raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
    return { success: false, error: 'Servidor respondeu HTTP ' + response.status + (text ? ': ' + text : '') };
  }
}

// ==========================================
// CADASTRO DE NOVO USUÁRIO
// ==========================================
async function submitRegisterFromForm() {
    const nameInput = document.getElementById('reg-name');
    const emailInput = document.getElementById('reg-email');
    const passwordInput = document.getElementById('reg-password');

    if (!nameInput || !emailInput || !passwordInput) {
        showNotification("Erro no formulário. Verifique se os campos existem no HTML.");
        return;
    }

    const name = nameInput.value.trim();
    const email = emailInput.value.trim();
    const password = passwordInput.value;

    if (!name || !email || !password) {
        showNotification("Por favor, preencha todos os campos!");
        return;
    }

    try {
        const response = await fetch((API || '') + '/auth/register', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ name, email, password })
        });

        const data = await readJsonSafe(response);

        if (response.ok && data.success) {
            showNotification("Conta criada com sucesso! Faça login para entrar.");
            
            nameInput.value = '';
            emailInput.value = '';
            passwordInput.value = '';

            if (typeof showScreen === 'function') {
                showScreen('auth');
            }
        } else {
            showNotification(data.error || "Erro ao criar conta.");
        }
    } catch (error) {
        console.error("Erro no registro:", error);
        showNotification("Erro ao conectar com o servidor.");
    }
}

async function doSearch() {
  const q = document.getElementById('search-input').value.trim();
  if (!q || q.length < 2) { showToast('Digite pelo menos 2 caracteres'); return; }
  const resultsDiv = document.getElementById('search-results');
  resultsDiv.innerHTML = '<div class="search-loading">Buscando…</div>';
  try {
    const url = 'https://nominatim.openstreetmap.org/search?format=json&q=' + encodeURIComponent(q) + '&limit=8&addressdetails=1';
    const res = await fetch(url, { headers: { 'Accept-Language': 'pt-BR' } });
    const data = await res.json();
    if (!data || data.length === 0) { resultsDiv.innerHTML = '<div class="search-loading">Nenhum resultado </div>'; return; }
    resultsDiv.innerHTML = data.map(place => {
      const name = place.display_name.split(',')[0];
      const detail = place.display_name.split(',').slice(1).join(',').trim();
      return '<div class="search-result-item" onclick="selectPlace(' + place.lat + ', ' + place.lon + ', ' + "'" + escapeHtml(place.display_name.replace(/'/g, "\\'")) + "'" + ')">' +
        '<div class="name">' + escapeHtml(name) + '</div>' +
        '<div class="detail">' + escapeHtml(detail) + '</div></div>';
    }).join('');
  } catch (e) { resultsDiv.innerHTML = '<div class="search-loading">Erro na busca</div>'; }
}

function selectPlace(lat, lng, address) {
  const r = parseInt(document.getElementById('anchor-radius').value) || 100;
  if (!mapInitialized) initMap();
  updateMap(parseFloat(lat), parseFloat(lng), r);
  document.getElementById('anchor-address').textContent = address;
  showToast('' + address.split(',')[0]);
  showScreen('anchor');
  setTimeout(ensureMapSize, 200);
}

function clearSearch() {
  document.getElementById('search-input').value = '';
  document.getElementById('search-results').innerHTML = '';
}

async function reverseGeocode(lat, lng) {
  try {
    const url = 'https://nominatim.openstreetmap.org/reverse?format=json&lat=' + lat + '&lon=' + lng + '&addressdetails=1';
    const res = await fetch(url, { headers: { 'Accept-Language': 'pt-BR' } });
    const data = await res.json();
    if (data && data.display_name) document.getElementById('anchor-address').textContent = data.display_name;
  } catch (e) {}
}

function selectColor(el) {
  document.querySelectorAll('.color-option').forEach(c => c.classList.remove('selected'));
  el.classList.add('selected');
  selectedColor = el.dataset.color;
  if (circle) circle.setStyle({ color: selectedColor });
  if (marker) marker.setIcon(getMarkerIcon(selectedColor));
}

async function loadAnchors() {
  try {
    const res = await fetch(API + '/anchors');
    anchors = await res.json();
    renderAnchorList();
  } catch (e) { console.error('loadAnchors error', e); }
}

function renderAnchorList() {
  const list = document.getElementById('anchor-list');
  const empty = document.getElementById('home-empty');
  if (!list || !empty) return;
  if (anchors.length === 0) { list.innerHTML = ''; empty.style.display = 'block'; return; }
  empty.style.display = 'none';
  list.innerHTML = anchors.map(a => {
    const pending = a.checklist ? a.checklist.filter(i => !i.completed).length : 0;
    const sched = scheduleLabel(a);
    const schedChip = sched ? '<span class="sched-chip' + (a.activeNow === false ? ' off' : '') + '">' + escapeHtml(sched) + '</span>' : '';
    return '<div class="anchor-card" onclick="openAnchorDetail(' + a.id + ')">' +
      '<div class="color-bar" style="background:' + (a.color || '#4ade80') + '"></div>' +
      '<div class="name">' + escapeHtml(a.name) + '</div>' +
      '<div class="meta">' +
        '<span class="status-dot" id="status-' + a.id + '"></span>' +
        '<span>' + a.radius + 'm</span><span>·</span><span>' + pending + ' pendente' + (pending !== 1 ? 's' : '') + '</span>' +
      '</div>' +
      (schedChip ? '<div class="meta" style="margin-top:6px">' + schedChip + '</div>' : '') +
      '<div class="actions">' +
        '<button class="btn-small ghost" onclick="event.stopPropagation(); editAnchor(' + a.id + ')">Editar</button>' +
      '</div></div>';
  }).join('');
}

function openAddAnchor() {
  editingAnchorId = null;
  currentAnchorId = null;
  temporaryChecklist = [];
  renderTemporaryChecklist();
  const trig = document.getElementById('anchor-trigger');
  if (trig) trig.value = 'exit';
  fillScheduleForm(null);
  document.getElementById('anchor-name').value = '';
  document.getElementById('anchor-radius').value = settings.defaultRadius || 100;
  document.getElementById('anchor-sound').value = 'beep';
  onSoundChange();
  document.getElementById('anchor-address').textContent = '';
  document.getElementById('audio-status').textContent = customAudioUrl ? 'Áudio já carregado' : '';
  selectedColor = '#4ade80';
  document.querySelectorAll('.color-option').forEach(c => c.classList.remove('selected'));
  const defColor = document.querySelector('[data-color="#4ade80"]');
  if (defColor) defColor.classList.add('selected');
  showScreen('anchor');
  setTimeout(() => {
    initMap();
    ensureMapSize();
    if (navigator.geolocation) useCurrentPos();
  }, 100);
}

function editAnchor(id) {
  const a = anchors.find(x => x.id == id);
  if (!a) return;
  editingAnchorId = id;
  temporaryChecklist = Array.isArray(a.checklist) ? a.checklist.map(i => ({ ...i })) : [];
  renderTemporaryChecklist();
  const trigEl = document.getElementById('anchor-trigger');
  if (trigEl) trigEl.value = a.triggerMode || a.trigger_mode || 'exit';
  fillScheduleForm(a);
  document.getElementById('anchor-name').value = a.name;
  document.getElementById('anchor-radius').value = a.radius;
  const soundVal = a.sound || 'beep';
  document.getElementById('anchor-sound').value = soundVal;
  onSoundChange();
  document.getElementById('anchor-address').textContent = a.address || '';
  selectedColor = a.color || '#4ade80';
  document.querySelectorAll('.color-option').forEach(c => c.classList.remove('selected'));
  const colorEl = document.querySelector('[data-color="' + selectedColor + '"]');
  if (colorEl) colorEl.classList.add('selected');
  showScreen('anchor');
  setTimeout(() => {
    initMap();
    updateMap(a.lat, a.lng, a.radius);
    ensureMapSize();
  }, 100);
}

let savingAnchor = false;
async function saveAnchor() {
  if (savingAnchor) return;
  const name = document.getElementById('anchor-name').value.trim();
  const radius = parseInt(document.getElementById('anchor-radius').value) || 100;
  const sound = document.getElementById('anchor-sound').value;
  const address = document.getElementById('anchor-address').textContent || null;
  
  if (!name) { showToast('Informe um nome'); return; }
  if (!marker) { showToast('Toque no mapa para escolher o local (ou aguarde o GPS)'); return; }
  
  const pos = marker.getLatLng();
  
  // 1. Criamos um objeto com os dados para evitar repetição no PUT e POST
  // 2. Adicionamos a propriedade "checklist" recebendo o array global
  let schedule;
  try { schedule = getScheduleFromForm(); } catch (e) { showToast(e.message); return; }

  const triggerEl = document.getElementById('anchor-trigger');
  const anchorData = {
      ...schedule,
      name,
      lat: pos.lat,
      lng: pos.lng,
      radius,
      sound,
      address,
      color: selectedColor,
      triggerMode: triggerEl ? triggerEl.value : 'exit',
      checklist: temporaryChecklist
  };

  savingAnchor = true;
  try {
    const isEditing = editingAnchorId !== null && editingAnchorId !== undefined;
    const res = await fetch(isEditing ? API + '/anchors/' + editingAnchorId : API + '/anchors', {
      method: isEditing ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(anchorData)
    });
    let result = null;
    try { result = await res.json(); } catch (_) {}
    if (!res.ok || (result && result.status === 'error')) {
      throw new Error((result && (result.message || result.error)) || ('HTTP ' + res.status));
    }
    showToast(isEditing ? 'Âncora atualizada' : 'Âncora criada');

    temporaryChecklist = [];
    renderTemporaryChecklist();
    editingAnchorId = null;
    if (isMapFullscreen) toggleMapFullscreen();

    await loadAnchors();
    showScreen('home');
  } catch (e) {
      showToast('Erro ao salvar: ' + e.message);
      console.error(e);
  } finally {
    savingAnchor = false;
  }
}
function cancelAnchor() {
  editingAnchorId = null;
  temporaryChecklist = [];
  renderTemporaryChecklist();
  if (isMapFullscreen) toggleMapFullscreen();
  showScreen('home');
}

async function deleteCurrentAnchor() {
  if (!currentAnchorId) return;
  if (!confirm('Excluir esta âncora e o checklist dela?')) return;
  try {
    await fetch(API + '/anchors/' + currentAnchorId, {method:'DELETE'})
    showToast('Âncora removida');
    currentAnchorId = null;
    await loadAnchors();
    showScreen('home');
  } catch (e) { showToast('Erro'); }
}

async function openAnchorDetail(id) {
  currentAnchorId = id;
  const a = anchors.find(x => x.id == id);
  if (!a) return;
  const pending = a.checklist ? a.checklist.filter(i => !i.completed).length : 0;
  document.getElementById('detail-header').innerHTML =
    '<h2 style="color:' + (a.color || '#4ade80') + '">' + escapeHtml(a.name) + '</h2>' +
    '<p class="muted">' + (a.address || '') + '</p>' +
    '<div style="display:flex;gap:12px;margin-top:8px;font-size:13px;color:#666">' +
      '<span>Raio: ' + a.radius + 'm</span><span>' + soundLabel(a.sound) + '</span></div>';
  await loadDetailChecklist();
  showScreen('detail');
}

function soundLabel(s) {
  const map = { beep: 'Beep', custom: 'Meu Audio' };
  return map[s] || s;
}

async function testAnchorExit() {
  const a = anchors.find(x => x.id == currentAnchorId);
  if (!a) return;
  // Grava a saída simulada no histórico (antes só tocava o alerta e nada era salvo)
  try {
    await fetch(API + '/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ anchorId: a.id, type: 'departure' })
    });
  } catch (e) { console.error(e); }
  fireReminder({ anchorId: a.id, sound: a.sound });
  showToast('Teste: ' + a.name);
}

async function loadDetailChecklist() {
  if (!currentAnchorId) return;
  try {
    const res = await fetch(API + '/anchors/' + currentAnchorId + '/checklist');
    renderDetailChecklist(await res.json());
  } catch (e) {}
}

function renderDetailChecklist(items) {
  const box = document.getElementById('detail-checklist');
  const active = items.filter(i => !i.completed).length;
  document.getElementById('detail-count').textContent = active + ' pendente' + (active !== 1 ? 's' : '');
  if (items.length === 0) {
    box.innerHTML = '<div class="empty-state"><p>Nenhum item ainda.<br>Adicione abaixo!</p></div>';
    return;
  }
  box.innerHTML = items.map(item =>
    '<div class="checklist-item ' + (item.completed ? 'completed' : '') + '">' +
      '<input type="checkbox" ' + (item.completed ? 'checked' : '') + ' onchange="toggleDetailItem(' + item.id + ', this.checked)">' +
      itemIconHtml(item) +
      '<span>' + escapeHtml(item.text) + '</span>' +
      '<button class="delete-btn" onclick="deleteDetailItem(' + item.id + ')">×</button>' +
    '</div>'
  ).join('');
}

async function addDetailItem() {
  const input = document.getElementById('detail-new-item');
  const text = input.value.trim();
  if (!text || !currentAnchorId) return;
  try {
    await fetch(API + '/anchors/' + currentAnchorId + '/checklist', {method:'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text })
    });
    input.value = '';
    await loadDetailChecklist();
    await loadAnchors();
  } catch (e) { showToast('Erro'); }
}

async function toggleDetailItem(itemId, completed) {
  try {
    await fetch(API + '/anchors/' + currentAnchorId + '/checklist/' + itemId, {method:'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ completed })
    });
    await loadDetailChecklist();
    await loadAnchors();
  } catch (e) { showToast('Erro'); }
}

async function deleteDetailItem(itemId) {
  try {
    await fetch(API + '/anchors/' + currentAnchorId + '/checklist/' + itemId, {method:'DELETE'})
    await loadDetailChecklist();
    await loadAnchors();
  } catch (e) { showToast('Erro'); }
}

async function uncheckAllDetail() {
  try {
    const res = await fetch(API + '/anchors/' + currentAnchorId + '/checklist');
    const items = await res.json();
    for (const item of items.filter(i => i.completed)) {
      await fetch(API + '/anchors/' + currentAnchorId + '/checklist/' + item.id, {method:'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ completed: false })
      });
    }
    await loadDetailChecklist();
    await loadAnchors();
    showToast('Itens desmarcados');
  } catch (e) { showToast('Erro'); }
}

function startTracking() {
  if (!navigator.geolocation) return;
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  watchId = navigator.geolocation.watchPosition(
    pos => checkLocation(pos.coords.latitude, pos.coords.longitude),
    err => {},
    { enableHighAccuracy: true, maximumAge: 10000, timeout: 15000 }
  );
}

async function checkLocation(lat, lng) {
  if (!localStorage.getItem('authToken')) return;
  try {
    const res = await fetch(API + '/check', {method:'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lat, lng })
    });
    if (!res.ok) return;
    const data = await res.json();
    if (data.results) {
      data.results.forEach(r => {
        const dot = document.getElementById('status-' + r.anchorId);
        if (dot) dot.className = 'status-dot ' + (r.isInside ? 'inside' : 'outside');
        if (r.trigger) fireReminder(r);
      });
    }
  } catch (e) {}
}

// Textos do alerta: "Você está chegando/saindo de: <nome>" + "Não se esqueça de:" com os itens pendentes
function alertTexts(name, mode, pendingTexts) {
  const kicker = mode === 'enter' ? 'Você está chegando em' : 'Você está saindo de';
  const list = pendingTexts.slice(0, 6).join(', ') + (pendingTexts.length > 6 ? '…' : '');
  return {
    kicker: kicker,
    title: name,
    sub: pendingTexts.length ? 'Não se esqueça de:' : '',
    notifTitle: kicker + ': ' + name,
    body: pendingTexts.length ? 'Não se esqueça de: ' + list : 'Checklist vazio.'
  };
}

function itemIconHtml(item) {
  return (item.iconUrl && item.iconUrl !== FALLBACK_ICON)
    ? '<img class="item-photo" alt="" src="' + escapeHtml(item.iconUrl) + '">' : '';
}

// O aviso lista TODOS os itens, sempre desmarcados; as marcações valem só enquanto o aviso está aberto
function showAlertOverlay(name, color, mode, checklist) {
  const items = checklist || [];
  const t = alertTexts(name, mode, items.map(i => i.text));
  document.getElementById('overlay-kicker').textContent = t.kicker;
  const titleEl = document.getElementById('overlay-title');
  titleEl.textContent = t.title;
  titleEl.style.color = color || '';
  const sub = document.getElementById('overlay-sub');
  sub.textContent = t.sub;
  sub.style.display = t.sub ? '' : 'none';
  const container = document.getElementById('overlay-items');
  container.innerHTML = '';
  items.forEach(item => {
    const label = document.createElement('label');
    label.className = 'item-card';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.addEventListener('change', () => label.classList.toggle('done', cb.checked));
    const span = document.createElement('span');
    span.textContent = item.text;
    label.appendChild(cb);
    label.insertAdjacentHTML('beforeend', itemIconHtml(item));
    label.appendChild(span);
    container.appendChild(label);
  });
  document.getElementById('overlay').classList.remove('hidden');
  return t;
}

function fireReminder(result) {
  const a = anchors.find(x => x.id == result.anchorId);
  if (!a) return;
  if (settings.sound && navigator.vibrate) navigator.vibrate([200, 100, 200, 100, 400]);
  playSound(a.sound || 'beep');
  const t = showAlertOverlay(a.name, a.color, a.triggerMode || 'exit', a.checklist);
  notifyUser(t.notifTitle, t.body, { anchorId: a.id });
  loadHistory();
}

function dismissOverlay() {
  document.getElementById('overlay').classList.add('hidden');
}

async function loadHistory() {
  try {
    const res = await fetch(API + '/history');
    if (!res.ok) return;
    renderHistory(await res.json());
  } catch (e) {}
}

function renderHistory(history) {
  const list = document.getElementById('history-list');
  if (!history || history.length === 0) {
    list.innerHTML = '<div class="empty-state"><p>Nenhum evento registrado.</p></div>';
    return;
  }
  list.innerHTML = history.map(h => {
    const date = new Date(h.timestamp);
    const timeStr = date.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    const isDeparture = h.type === 'departure';
    // A distância é em METROS: quão longe do centro da âncora você estava quando o alerta disparou
    const dist = h.distance ? ' · a ' + h.distance + ' m do ponto' : '';
    return '<div class="history-item">' +
      '<div><div style="font-size:14px;font-weight:600">' + escapeHtml(h.anchorName || 'Desconhecido') + '</div>' +
      '<div class="time">' + timeStr + dist + '</div></div>' +
      '<span class="badge ' + (isDeparture ? 'departure' : 'return') + '">' + (isDeparture ? 'Saída' : 'Chegada') + '</span>' +
    '</div>';
  }).join('');
}

async function loadSettings() {
  try {
    const res = await fetch(API + '/settings');
    settings = await res.json();
    updateSettingsUI();
  } catch (e) {}
}

function updateSettingsUI() {
  const notifyEl = document.getElementById('toggle-notify');
  const soundEl = document.getElementById('toggle-sound');
  if (notifyEl) notifyEl.className = 'toggle ' + (settings.notify ? 'on' : '');
  if (soundEl) soundEl.className = 'toggle ' + (settings.sound ? 'on' : '');
  const radiusEl = document.getElementById('default-radius');
  if (radiusEl) radiusEl.value = settings.defaultRadius || 100;
}

async function toggleSetting(key) {
  settings[key] = !settings[key];
  updateSettingsUI();
  try {
    await fetch(API + '/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(settings) });
  } catch (e) {}
}

const defaultRadiusInput = document.getElementById('default-radius');
if (defaultRadiusInput) {
  defaultRadiusInput.addEventListener('change', async function() {
    const val = parseInt(this.value);
    if (val < 10 || val > 5000) return;
    settings.defaultRadius = val;
    try {
      await fetch(API + '/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(settings) });
      showToast('Raio padrão atualizado');
    } catch (e) {}
  });
}

async function clearAllData() {
  if (!confirm('TODOS os seus dados (âncoras, histórico e configurações) serão apagados permanentemente. Tem certeza?')) return;
  
  const userId = localStorage.getItem('userId');

  try {
    // 1. Tenta deletar as âncoras do servidor se houver usuário logado
    if (anchors && anchors.length > 0) {
      for (const a of anchors) {
        await fetch(API + '/anchors/' + a.id, { method: 'DELETE' });
      }
    }

    // 2. Limpa completamente todo o armazenamento local e sessão
    localStorage.clear();
    sessionStorage.clear();

    showToast('Dados apagados');

    // 3. Aguarda um instante e recarrega a página já na tela de login limpa
    setTimeout(() => {
      location.reload();
    }, 1000);

  } catch (e) {
    console.error(e);
    // Mesmo se der erro no servidor, limpa o navegador localmente para não deixar preso
    localStorage.clear();
    sessionStorage.clear();
    showToast('Dados locais limpos.');
    setTimeout(() => location.reload(), 1000);
  }
}

// PROFILE / PFP (foto e nome ficam no servidor, por usuário)
function handlePfpUpload(input) {
  const file = input.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = e => {
    const img = new Image();
    img.onload = async () => {
      const SIZE = 256;
      const canvas = document.createElement('canvas');
      canvas.width = SIZE; canvas.height = SIZE;
      const side = Math.min(img.width, img.height);
      canvas.getContext('2d').drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, SIZE, SIZE);
      const data = canvas.toDataURL('image/jpeg', 0.85);
      try {
        const res = await fetch('api.php?path=api/users/me', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ photoUrl: data })
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        updatePfpDisplay(data);
        showToast('Foto atualizada');
      } catch (err) {
        showToast('Não foi possível salvar a foto');
      }
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
  input.value = '';
}

function updatePfpDisplay(dataUrl) {
  const headerImg = document.getElementById('header-pfp');
  const headerIcon = document.getElementById('header-pfp-icon');
  const profileImg = document.getElementById('profile-pfp-img');
  const profileIcon = document.getElementById('profile-pfp-icon');
  const has = !!dataUrl;
  if (headerImg) { if (has) headerImg.src = dataUrl; else headerImg.removeAttribute('src'); headerImg.style.display = has ? 'block' : 'none'; }
  if (headerIcon) headerIcon.style.display = has ? 'none' : '';
  if (profileImg) { if (has) profileImg.src = dataUrl; else profileImg.removeAttribute('src'); profileImg.style.display = has ? 'block' : 'none'; }
  if (profileIcon) profileIcon.style.display = has ? 'none' : '';
}

async function saveProfile() {
  const name = document.getElementById('profile-name').value.trim();
  if (!name) { showToast('Informe um nome'); return; }
  try {
    const res = await fetch('api.php?path=api/users/me', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name })
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    localStorage.setItem('userName', name);
    showToast('Perfil salvo');
  } catch (e) {
    showToast('Erro ao salvar perfil');
  }
}

function showScreen(name, pushHistory = true) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  
  // Padronização para buscar a tela pelo ID correto
  const screen = document.getElementById('screen-' + name) || document.getElementById(name + '-screen');
  if (screen) screen.classList.add('active');

  const navBar = document.querySelector('.nav-bar');
  if (navBar) {
    if (name === 'login' || name === 'auth' || name === 'register') {
      navBar.style.display = 'none';
    } else {
      // Só mostra a nav-bar se o usuário estiver logado
      const userId = localStorage.getItem('userId');
      navBar.style.display = userId ? 'flex' : 'none';
    }
  }

  updateNavActive(name);
  if (name === 'history') loadHistory();
  if (name === 'anchor') setTimeout(ensureMapSize, 200);

  // Gerencia o histórico do navegador para o botão "voltar" funcionar
  if (pushHistory) {
    history.pushState({ screen: name }, '', `#${name}`);
  }
}

// Ouve o evento de voltar do navegador/celular
window.addEventListener('popstate', (event) => {
  if (event.state && event.state.screen) {
    showScreen(event.state.screen, false);
  } else {
    showScreen('home', false);
  }
});


function updateNavActive(name) {
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  const btn = document.querySelector('.nav-item[data-screen="' + name + '"]');
  if (btn) btn.classList.add('active');
}

function escapeHtml(str) {
  if (!str) return '';
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function showToast(message) {
  const existing = document.getElementById('toast-msg');
  if (existing) existing.remove();
  const toast = document.createElement('div');
  toast.id = 'toast-msg';
  toast.textContent = message;
  document.body.appendChild(toast);
  setTimeout(() => { toast.style.opacity = '0'; toast.style.transition = 'opacity 0.5s'; setTimeout(() => toast.remove(), 500); }, 5000);
}

document.addEventListener('DOMContentLoaded', async () => {
  const userId = localStorage.getItem('userId');
  const navBar = document.querySelector('.nav-bar');

  if (userId) {
    if (navBar) navBar.style.display = 'flex';
    showScreen('home');
    await loadAccountData();
  } else {
    if (navBar) navBar.style.display = 'none';
    // Força a exibição da tela de autenticação padrão se não houver ID
    showScreen('auth');
  }

  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
  startTracking();
  initResizeHandle();
});
async function carregarAncoras() {
    try {
        const response = await fetch(`api.php?path=api/anchors&userId=${CURRENT_USER_ID}`);
        if (!response.ok) throw new Error("Erro ao buscar âncoras no servidor.");
        
        const anchors = await response.json();
        
        if (typeof limparCamadasMapa === 'function') {
            limparCamadasMapa();
        }

        anchors.forEach(anchor => {
            const lat = parseFloat(anchor.lat);
            const lng = parseFloat(anchor.lng);
            const radius = parseInt(anchor.radius) || 100;
            const color = anchor.color || '#4ade80';

            if (typeof L !== 'undefined' && map) {
                const marker = L.marker([lat, lng]).addTo(map);
                marker.bindPopup(`<b>${anchor.name}</b><br>${anchor.address || ''}`);

                const circle = L.circle([lat, lng], {
                    radius: radius,
                    color: color,
                    fillColor: color,
                    fillOpacity: 0.2
                }).addTo(map);

                if (typeof anchorsLayer !== 'undefined') {
                    anchorsLayer.push(marker, circle);
                }
            }

            if (anchor.checklist && anchor.checklist.length > 0) {
                console.log(`Âncora "${anchor.name}" possui ${anchor.checklist.length} itens no checklist.`);
            }
        });

        console.log("Todas as âncoras do usuário foram carregadas com sucesso.");
        
    } catch (error) {
        console.error("Erro ao carregar âncoras:", error);
    }
}

function previewReminder() {
  const name = document.getElementById('anchor-name').value.trim() || 'Esta Ancora';
  const sound = document.getElementById('anchor-sound').value;
  const mode = document.getElementById('anchor-trigger').value;
  playSound(sound);
  showAlertOverlay(name, selectedColor, mode, temporaryChecklist);
}

// ==========================================
// FAZER LOGIN DO USUÁRIO
// ==========================================
async function submitLoginFromForm() {
    const emailInput = document.getElementById('login-email');
    const passwordInput = document.getElementById('login-password');

    if (!emailInput || !passwordInput) {
        showNotification("Erro no formulário de login. Verifique os campos HTML.");
        return;
    }

    const email = emailInput.value.trim();
    const password = passwordInput.value;

    if (!email || !password) {
        showNotification("Por favor, preencha o e-mail e a senha!");
        return;
    }

    try {
        const response = await fetch((API|| '') + '/auth/login', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ email, password })
        });

        const data = await readJsonSafe(response);

        if (response.ok && data.success) {
            // Salva os dados vindos do banco de dados no localStorage
            resetUserState(); // limpa qualquer resíduo do usuário anterior
            localStorage.setItem('userId', data.userId);
            localStorage.setItem('authToken', data.token);
            localStorage.setItem('userName', data.name);
            localStorage.setItem('email', data.email);

            showNotification("Login realizado com sucesso!");

            emailInput.value = '';
            passwordInput.value = '';

            if (typeof showScreen === 'function') {
                showScreen('home');
            } else {
                const loginScreen = document.getElementById('login-screen');
                const homeScreen = document.getElementById('home-screen');
                
                if (loginScreen) loginScreen.classList.remove('active');
                if (homeScreen) homeScreen.classList.add('active');
            }
            
            // Corrige a chamada para carregar os dados salvos nos campos de perfil da tela de Ajustes
            updateInstallUI();
            showInstallBannerOnce();
            // Carrega os dados da conta logo após o login (antes só apareciam após criar uma âncora)
            await loadAccountData();
        } else {
            showNotification(data.error || "E-mail ou senha incorretos.", true);
        }
    } catch (error) {
        console.error("Erro no login:", error);
        showNotification("Erro ao conectar com o servidor.", true);
    }
}
window.submitLoginFromForm = submitLoginFromForm;

// ==========================================
// FUNÇÕES DE LOGOUT COM MODAL
// ==========================================
function logoutUser() {
    const modal = document.getElementById('logout-modal');
    if (modal) {
        modal.classList.remove('hidden');
    } else {
        // Se por acaso não usar modal e o botão chamar direto o logout, executa direto:
        confirmLogout();
    }
}

function closeLogoutModal() {
    const modal = document.getElementById('logout-modal');
    if (modal) {
        modal.classList.add('hidden');
    }
}

async function confirmLogout() {
    // Encerra a sessão no servidor (sem travar o logout se falhar)
    try { await fetch(API + '/auth/logout', { method: 'POST' }); } catch (_) {}

    resetUserState();
    closeLogoutModal();
    updateInstallUI();

    const navBar = document.querySelector('.nav-bar');
    if (navBar) navBar.style.display = 'none';

    showScreen('auth');
}
// Garante que o escopo global reconheça as funções independente de como o script é carregado
window.logoutUser = logoutUser;
window.closeLogoutModal = closeLogoutModal;
window.confirmLogout = confirmLogout;

function showNotification(message, isError = false) {
    const existing = document.getElementById('custom-notification');
    if (existing) existing.remove();

    const notif = document.createElement('div');
    notif.id = 'custom-notification';
    notif.textContent = message;
    
    notif.style.position = 'fixed';
    notif.style.top = '20px';
    notif.style.right = '20px';
    notif.style.zIndex = '99999';
    notif.style.padding = '12px 24px';
    notif.style.borderRadius = '8px';
    notif.style.color = '#fff';
    notif.style.fontWeight = '500';
    notif.style.fontSize = '14px';
    notif.style.boxShadow = '0 4px 12px rgba(0,0,0,0.15)';
    notif.style.transition = 'all 0.3s ease';
    notif.style.backgroundColor = isError ? '#ef4444' : '#10b981';

    document.body.appendChild(notif);

    setTimeout(() => {
        notif.style.opacity = '0';
        setTimeout(() => notif.remove(), 300);
    }, 3000);
}
async function loadUserProfile() {
    try {
        const response = await fetch('api.php?path=api/users/me');
        if (!response.ok) return;
        const user = await response.json();

        updatePfpDisplay(user.photoUrl || null);

        const nameEl = document.getElementById('profile-name');
        const emailEl = document.getElementById('profile-email');
        if (nameEl) nameEl.value = user.name || '';
        if (emailEl) { emailEl.value = user.email || ''; emailEl.readOnly = true; }
        if (user.name) localStorage.setItem('userName', user.name);
        if (user.email) localStorage.setItem('email', user.email);
    } catch (error) {
        console.error("Erro ao carregar o perfil do banco de dados:", error);
    }
}
// Array para guardar os itens da checklist enquanto a âncora não for salva no Banco de Dados
let temporaryChecklist = [];

// Ícone padrão (data URI com SVG codificado: aspas cruas dentro de src="..." quebravam o HTML)
const FALLBACK_ICON = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#888" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><path d="M9 12l2 2 4-4"/></svg>'
);

function toggleChecklistMenu() {
    const content = document.getElementById('checklist-content');
    const icon = document.getElementById('collapsible-icon');
    
    if (content.classList.contains('hidden')) {
        content.classList.remove('hidden');
        icon.textContent = '▲';
    } else {
        content.classList.add('hidden');
        icon.textContent = '▼';
    }
}

function previewItemIcon(event) {
    const file = event.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    
    reader.onload = function(e) {
        // 1. Cria um objeto de imagem na memória
        const imgObj = new Image();
        imgObj.src = e.target.result;
        
        // 2. Quando a imagem carregar na memória, fazemos o corte e redimensionamento
        imgObj.onload = function() {
            // Cria uma "tela de pintura" invisível (canvas)
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');
            
            // Define o tamanho exato e inquebrável que queremos: 48x48
            const TARGET_SIZE = 48;
            canvas.width = TARGET_SIZE;
            canvas.height = TARGET_SIZE;
            
            // Lógica para cortar o centro da imagem (igual ao object-fit: cover)
            let size = Math.min(imgObj.width, imgObj.height);
            let x = (imgObj.width - size) / 2;
            let y = (imgObj.height - size) / 2;
            
            // Desenha a imagem no canvas 48x48
            ctx.drawImage(imgObj, x, y, size, size, 0, 0, TARGET_SIZE, TARGET_SIZE);
            
            // 3. Pega a imagem já minúscula em Base64 (Qualidade 80% em JPEG)
            const resizedBase64 = canvas.toDataURL('image/jpeg', 0.8);
            
            // 4. Joga a imagem pequenininha na tela
            const imgElement = document.getElementById('item-icon-preview');
            const placeholder = document.getElementById('photo-placeholder');
            
            imgElement.src = resizedBase64;
            imgElement.classList.remove('hidden');
            if (placeholder) placeholder.style.display = 'none';
        };
    };
    
    reader.readAsDataURL(file);
}
function addChecklistItem() {
    const textInput = document.getElementById('new-item-text');
    const text = textInput.value.trim();
    const imgElement = document.getElementById('item-icon-preview');
    
    // SVG gerado via código (substitui o arquivo de imagem caso o usuário não tire foto)
    const fallbackSvgIcon = FALLBACK_ICON;
    
    // Sem foto: não envia ícone nenhum (evita payload com SVG, que alguns servidores bloqueiam)
    const iconSrc = imgElement.classList.contains('hidden') ? null : imgElement.src;

    if (!text) {
        alert("Informe um nome para o item!");
        return;
    }

    temporaryChecklist.push({
        text: text,
        iconUrl: iconSrc,
        completed: false
    });

    renderTemporaryChecklist();

    // Limpa o formulário
    textInput.value = '';
    imgElement.src = '';
    imgElement.classList.add('hidden');
    
    const placeholder = document.getElementById('photo-placeholder');
    if (placeholder) placeholder.style.display = 'flex';
    
    document.getElementById('item-icon-upload').value = '';
}

function renderTemporaryChecklist() {
    const list = document.getElementById('new-checklist-items');
    if (!list) return;
    list.innerHTML = '';
    
    temporaryChecklist.forEach((item, index) => {
        const li = document.createElement('li');

        const img = document.createElement('img');
        img.src = item.iconUrl || FALLBACK_ICON;
        img.alt = '';
        img.className = 'item-list-icon';

        const span = document.createElement('span');
        span.textContent = item.text;

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn-remove-item';
        btn.textContent = '×';
        btn.addEventListener('click', () => removeTempItem(index));

        li.append(img, span, btn);
        list.appendChild(li);
    });
}

function removeTempItem(index) {
    temporaryChecklist.splice(index, 1);
    renderTemporaryChecklist();
}
async function clearLogsOnly() {
  if (!confirm('Deseja apagar todo o histórico de alertas do banco de dados?')) return;

  try {
    // 1. Apaga APENAS os logs/histórico no backend
    const response = await fetch(API + '/history', { 
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json'
        // Mantenha o token aqui se sua API exige autenticação:
        // 'Authorization': 'Bearer ' + localStorage.getItem('token')
      }
    });

    if (response.ok) {
      showToast('Histórico apagado');
      
      // 2. Limpa apenas a lista visual de histórico na tela
      const historyContainer = document.getElementById('history-list');
      if (historyContainer) {
        historyContainer.innerHTML = '<p class="empty-msg">Nenhum histórico registrado.</p>';
      }
    } else {
      showToast('Erro ao apagar histórico no servidor.');
    }
  } catch (e) {
    console.error('Erro ao apagar histórico:', e);
    showToast('Erro de conexão com o servidor.');
  }
  // IMPORTANTE: Nenhum localStorage.clear() ou remoção de token é executado aqui.
}


// ==========================================
// NOTIFICAÇÕES via Service Worker (sw-notify.js)
// ==========================================
async function notifyUser(title, body, data) {
  if (!settings.notify || !('Notification' in window) || Notification.permission !== 'granted') return false;
  const options = {
    body,
    icon: new URL('public/icon-192.png', location.href).href,
    badge: new URL('public/icon-192.png', location.href).href,
    vibrate: settings.sound ? [200, 100, 200, 100, 400] : [],
    tag: 'trace-' + ((data && data.anchorId) || 'alert'),
    renotify: true,
    requireInteraction: true,
    data: data || {}
  };
  try {
    // Pelo service worker: funciona no Android, com a tela apagada ou o app em segundo plano
    const reg = await navigator.serviceWorker.ready;
    await reg.showNotification(title, options);
    return true;
  } catch (e) {
    try { new Notification(title, options); return true; } catch (_) { return false; }
  }
}

function updateNotifStatus() {
  const el = document.getElementById('notif-status');
  if (!el) return;
  if (!('Notification' in window)) { el.textContent = 'Este navegador não suporta notificações.'; return; }
  const p = Notification.permission;
  el.textContent = p === 'granted' ? 'Permitidas' : p === 'denied' ? 'Bloqueadas — libere nas configurações do navegador/app' : 'Ainda não permitidas — toque em Testar';
}

async function testNotification() {
  if (!('Notification' in window)) { showToast('Notificações não suportadas'); return; }
  if (Notification.permission === 'default') await Notification.requestPermission();
  updateNotifStatus();
  if (Notification.permission !== 'granted') { showToast('Permissão de notificação negada'); return; }
  if (!settings.notify) { settings.notify = true; updateSettingsUI(); }
  const ok = await notifyUser('Trace', 'Notificação de teste funcionando!', { anchorId: 'teste' });
  showToast(ok ? 'Notificação enviada' : 'Não foi possível notificar');
}

// Toggle de notificações pede a permissão (precisa de um toque do usuário)
const _toggleSettingBase = toggleSetting;
toggleSetting = async function (key) {
  if (key === 'notify' && !settings.notify && 'Notification' in window && Notification.permission === 'default') {
    await Notification.requestPermission();
    updateNotifStatus();
  }
  return _toggleSettingBase(key);
};

// ==========================================
// MANTER O APP ACORDADO (Wake Lock) + RETOMADA
// ==========================================
let wakeLock = null;
async function acquireWakeLock() {
  try {
    if ('wakeLock' in navigator && document.visibilityState === 'visible') {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    }
  } catch (_) { wakeLock = null; }
}
function updateWakeUI() {
  const el = document.getElementById('toggle-wake');
  if (el) el.className = 'toggle ' + (localStorage.getItem('keepAwake') === '1' ? 'on' : '');
}
async function toggleWakeLock() {
  if (!('wakeLock' in navigator)) { showToast('Este aparelho não permite manter a tela ligada'); return; }
  const on = localStorage.getItem('keepAwake') !== '1';
  localStorage.setItem('keepAwake', on ? '1' : '0');
  if (on) await acquireWakeLock(); else if (wakeLock) { try { await wakeLock.release(); } catch (_) {} wakeLock = null; }
  updateWakeUI();
}

// Ao voltar do "sono": reabre o wake lock, reinicia o GPS e checa na hora
// (como o estado fica salvo no servidor, uma saída ocorrida durante o sono é detectada agora)
function resumeTracking() {
  if (document.visibilityState !== 'visible' || !localStorage.getItem('authToken')) return;
  if (localStorage.getItem('keepAwake') === '1') acquireWakeLock();
  startTracking();
  if (navigator.geolocation) {
    navigator.geolocation.getCurrentPosition(
      pos => checkLocation(pos.coords.latitude, pos.coords.longitude),
      () => {}, { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 });
  }
}
document.addEventListener('visibilitychange', resumeTracking);
window.addEventListener('pageshow', resumeTracking);
window.addEventListener('focus', resumeTracking);

document.addEventListener('DOMContentLoaded', () => {
  updateNotifStatus();
  updateWakeUI();
  if (localStorage.getItem('keepAwake') === '1') acquireWakeLock();
});
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', e => {
    if (e.data && e.data.type === 'NOTIFICATION_CLICK') { try { showScreen('home'); loadHistory(); } catch (_) {} }
  });
}


// ==========================================
// AGENDAMENTO E RECORRÊNCIA (horário de Brasília)
// ==========================================
const DAY_NAMES = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

function todayBR(offsetDays) {
  const d = new Date(Date.now() + (offsetDays || 0) * 86400000);
  return d.toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }); // YYYY-MM-DD
}
function fmtDateBR(iso) { return iso ? iso.split('-').reverse().slice(0, 2).join('/') : ''; }

function onScheduleChange() {
  const mode = document.getElementById('anchor-schedule').value;
  document.getElementById('sched-once').classList.toggle('hidden', mode !== 'once');
  document.getElementById('sched-weekly').classList.toggle('hidden', mode !== 'weekly');
}
function setSchedDate(offset) { document.getElementById('sched-date').value = todayBR(offset); }
function toggleDay(btn) { btn.classList.toggle('on'); }
function presetDays(days) {
  document.querySelectorAll('#day-chips .day-chip').forEach(c => c.classList.toggle('on', days.includes(parseInt(c.dataset.day))));
}

function fillScheduleForm(a) {
  const mode = (a && a.scheduleMode) || 'always';
  document.getElementById('anchor-schedule').value = mode;
  document.getElementById('sched-date').value = (a && a.scheduleDate) || '';
  document.getElementById('sched-from').value = (a && a.validFrom) || '';
  document.getElementById('sched-until').value = (a && a.validUntil) || '';
  document.getElementById('sched-time-start').value = (a && a.timeStart) || '';
  document.getElementById('sched-time-end').value = (a && a.timeEnd) || '';
  presetDays((a && a.recurDays && a.recurDays.length) ? a.recurDays : [1, 2, 3, 4, 5]);
  onScheduleChange();
}

function getScheduleFromForm() {
  const mode = document.getElementById('anchor-schedule').value;
  const out = {
    scheduleMode: mode,
    timeStart: document.getElementById('sched-time-start').value || null,
    timeEnd: document.getElementById('sched-time-end').value || null
  };
  if (mode === 'once') {
    out.scheduleDate = document.getElementById('sched-date').value;
    if (!out.scheduleDate) throw new Error('Escolha a data do alarme');
    // data que já passou só é aceita ao editar uma âncora antiga
    if (out.scheduleDate < todayBR(0) && editingAnchorId === null) throw new Error('Essa data já passou');
  } else if (mode === 'weekly') {
    out.recurDays = [...document.querySelectorAll('#day-chips .day-chip.on')].map(c => parseInt(c.dataset.day));
    if (!out.recurDays.length) throw new Error('Escolha ao menos um dia da semana');
    out.validFrom = document.getElementById('sched-from').value || null;
    out.validUntil = document.getElementById('sched-until').value || null;
    if (out.validFrom && out.validUntil && out.validUntil < out.validFrom) throw new Error('A data final é anterior à inicial');
  }
  return out;
}

// Texto curto exibido no cartão da âncora
function scheduleLabel(a) {
  const parts = [];
  if (a.scheduleMode === 'once' && a.scheduleDate) {
    const t = todayBR(0);
    parts.push(a.scheduleDate === t ? 'Hoje' : a.scheduleDate === todayBR(1) ? 'Amanhã' :
      (a.scheduleDate < t ? 'Encerrado em ' : 'Dia ') + fmtDateBR(a.scheduleDate));
  } else if (a.scheduleMode === 'weekly') {
    const d = (a.recurDays || []).slice().sort();
    const key = d.join(',');
    parts.push(key === '0,1,2,3,4,5,6' ? 'Todos os dias' : key === '1,2,3,4,5' ? 'Seg a Sex' : key === '0,6' ? 'Fim de semana' :
      d.map(x => DAY_NAMES[x]).join(', '));
    if (a.validFrom && a.validFrom > todayBR(0)) parts.push('a partir de ' + fmtDateBR(a.validFrom));
    if (a.validUntil) parts.push('até ' + fmtDateBR(a.validUntil));
  }
  if (a.timeStart || a.timeEnd) parts.push((a.timeStart || '00:00') + '–' + (a.timeEnd || '23:59'));
  return parts.join(' · ');
}
