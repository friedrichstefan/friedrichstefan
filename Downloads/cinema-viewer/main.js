import * as THREE from 'three';
import { GLTFLoader }    from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// ── Config ────────────────────────────────────────────────────────────────────
const MODEL_FILE  = 'cinema_hall.glb';
const SEATS_FILE  = 'seats.json';
let SCREEN_CENTER = new THREE.Vector3(0, 3.7, -0.05);
const EYE_HEIGHT  = 1.15;
const ANIM_SEC    = 1.6;
const MAX_LOOK    = 0.6;

// ── API integration (icinema-seat-mgmt backend) ───────────────────────────────
// Set API_BASE and SHOWTIME_ID to load live seat data from the backend.
// When null, falls back to local seats.json.
// Example: const API_BASE = 'http://localhost:8000'; const SHOWTIME_ID = '<uuid>';
let API_BASE    = null;
let SHOWTIME_ID = null;

// Map API SeatWithStatus → internal seat format used by this viewer.
// API:   { id, row, number, seat_type: 'standard'|'vip'|'accessible', status: 'available'|'reserved'|'sold' }
// Local: { id, row, number, type: 'standard'|'wheelchair', view: 'free'|'partial'|'blocked', position }
function normalizeSeat(apiSeat) {
  const typeMap   = { standard: 'standard', vip: 'standard', accessible: 'wheelchair' };
  const viewMap   = { available: 'free', reserved: 'partial', sold: 'blocked' };
  return {
    id:       apiSeat.id,
    row:      apiSeat.row,
    number:   apiSeat.number,
    type:     typeMap[apiSeat.seat_type]  ?? 'standard',
    view:     viewMap[apiSeat.status]     ?? 'free',
    // 3D position not provided by the API — the viewer falls back to seat-node matching by id
    position: apiSeat.position ?? { x: 0, y: 0, z: 0 },
  };
}

async function loadSeats() {
  if (API_BASE && SHOWTIME_ID) {
    const r = await fetch(`${API_BASE}/api/showtimes/${SHOWTIME_ID}/seats`);
    if (!r.ok) throw new Error(`API ${r.status}`);
    const data = await r.json();
    return (data.seats ?? data).map(normalizeSeat);
  }
  return fetchJSON(SEATS_FILE);
}

// ── Video state ───────────────────────────────────────────────────────────────
let videoEl         = null;
let videoTexture    = null;
let screenVideoMesh = null;
const VIDEOS = [
  'Avengers_ Doomsday Final Trailer (2026).mp4',
  'Dune_ Part Three _ Final Trailer.mp4',
  "Harry Potter and the Philosopher's Stone _ Official Teaser Trailer _ HBO Max.mp4",
  'Ice Age_ Boiling Point _ Official Trailer _ In Theaters February 5, 2027.mp4',
];
let currentVideoIdx = 0;
let currentVideo    = VIDEOS[0];
let dimTimer        = null;

// ── 3D state ──────────────────────────────────────────────────────────────────
let renderer = null, scene = null, camera = null, controls = null, clock = null;
let glbLoaded   = false;
let glbLoading  = false;
let startCamPos = null;   // position extracted from Camera_Seat in GLB
let startCamQuat = null;  // rotation extracted from Camera_Seat in GLB
let seatNodes   = new Map();
let selectedId  = null;
let dimmed      = false;
let lookYaw = 0, lookPitch = 0;
let ptrDown = false, ptrX = 0, ptrY = 0;
let eyePos  = new THREE.Vector3();

// Camera animation
let animT = 1;
const aFrom = { pos: new THREE.Vector3(), tgt: new THREE.Vector3(), fov: 70 };
const aTo   = { pos: new THREE.Vector3(), tgt: new THREE.Vector3(), fov: 70 };

// ── Gamepad state ─────────────────────────────────────────────────────────────
let gamepadIndex    = -1;
let gpPrevButtons   = [];
const GP_DEADZONE   = 0.12;
const GP_LOOK_SPEED = 0.018;

// ── Touch joystick state ──────────────────────────────────────────────────────
let joystickActive  = false;
let joystickTouchId = null;
let joystickOriginX = 0, joystickOriginY = 0;
const JOYSTICK_RADIUS = 50;
const JOYSTICK_LOOK_SPEED = 0.004;

// ── Seat data ─────────────────────────────────────────────────────────────────
let seatsData = [];

// ── DOM ───────────────────────────────────────────────────────────────────────
const $loading        = document.getElementById('loading');
const $loadText       = document.getElementById('load-text');
const $errorBox       = document.getElementById('error-box');
const $seatMap        = document.getElementById('seat-map');
const $seatPanel      = document.getElementById('seat-panel');
const $selectionBar   = document.getElementById('selection-bar');
const $selId          = document.getElementById('sel-id');
const $selMeta        = document.getElementById('sel-meta');
const $viewerPanel    = document.getElementById('viewer-panel');
const $viewerLabel    = document.getElementById('viewer-seat-label');
const $canvasWrap     = document.getElementById('canvas-wrap');
const $canvasLoad     = document.getElementById('canvas-loading');
const $btnDim         = document.getElementById('btn-dim');
const $btnPrev        = document.getElementById('btn-prev');
const $btnNext        = document.getElementById('btn-next');
const $btnClose       = document.getElementById('btn-close');
const $fov            = document.getElementById('fov');
const $fovVal         = document.getElementById('fov-val');
const $minimap        = document.getElementById('minimap');
const $minimapSeats   = document.getElementById('minimap-seats');
const $btnMinimap     = document.getElementById('btn-minimap');
const $minimapClose   = document.getElementById('minimap-close');
const $lookJoystick   = document.getElementById('look-joystick');
const $joystickThumb  = document.getElementById('look-joystick-thumb');
const $gamepadIndicator = document.getElementById('gamepad-indicator');

// ── Boot ──────────────────────────────────────────────────────────────────────
init();

async function init() {
  // Apply film selection from lobby (film-select.html)
  applySelectedFilm();

  // Start loading 3D in background immediately
  setup3DRenderer();
  setupLights();
  setup3DEvents();
  setupJoystick();
  setupGamepad();
  load3D(); // fire-and-forget, don't await

  try {
    seatsData = await loadSeats();
  } catch (e) {
    return showError(`Seats konnten nicht geladen werden: ${e.message}`);
  }
  buildSeatMap(seatsData);
  buildMinimap(seatsData);
  $btnMinimap.addEventListener('click', showMinimap);
  $minimapClose.addEventListener('click', hideMinimap);
  $loading.classList.add('hidden');
}

function applySelectedFilm() {
  try {
    const raw = sessionStorage.getItem('selectedFilm');
    if (!raw) return;
    const film = JSON.parse(raw);
    // Update seat panel header
    const $hallFilm = document.getElementById('hall-film');
    if ($hallFilm && film.title) $hallFilm.textContent = film.title;
    // Set the initial video to the selected film
    if (film.video && VIDEOS.includes(film.video)) {
      currentVideoIdx = VIDEOS.indexOf(film.video);
      currentVideo    = film.video;
      const $sel = document.getElementById('video-select');
      if ($sel) $sel.value = currentVideo;
    }
    // Wire up real API if a showtime ID was passed from the lobby
    if (film.showtimeId) {
      SHOWTIME_ID = film.showtimeId;
      // API base can be injected via a meta tag: <meta name="api-base" content="http://...">
      const metaApi = document.querySelector('meta[name="api-base"]');
      if (metaApi) API_BASE = metaApi.getAttribute('content');
    }
  } catch (_) {}
}

// ── Seat SVG icon ─────────────────────────────────────────────────────────────
function seatSVG(cls) {
  // Colours per state
  const C = {
    free:       { body: '#3d6fa0', top: '#5285bb', shadow: '#1f4870', person: null },
    partial:    { body: '#686868', top: '#888',    shadow: '#3a3a3a', person: '#aaa' },
    blocked:    { body: '#2e2e2e', top: '#3a3a3a', shadow: '#1a1a1a', person: '#555' },
    wheelchair: { body: '#2a5aaa', top: '#3a7acc', shadow: '#133060', person: null },
    sel:        { body: '#c8982a', top: '#e8b84b', shadow: '#7a5810', person: null },
  };
  const c = C[cls] || C.free;
  const isBlocked  = cls === 'blocked';
  const isWheelchair = cls === 'wheelchair';

  // Person silhouette path (simple head+torso)
  const personPath = `M14,10 a3,3 0 1,1 0.001,0 Z M10,19 Q10,14 14,14 Q18,14 18,19 Z`;
  // Wheelchair icon path
  const wcPath = `M14,8 a2.5,2.5 0 1,1 0.001,0 Z M11,13 L13,13 L14,17 L18,17 M13,13 L11,19 a4,4 0 1,0 7,0`;
  // X mark for blocked
  const xPath = `M10,10 L18,18 M18,10 L10,18`;

  return `<svg viewBox="0 0 28 28" xmlns="http://www.w3.org/2000/svg">
    <!-- seat back -->
    <rect x="3" y="2" width="22" height="16" rx="3" fill="${c.top}"/>
    <!-- seat back shadow -->
    <rect x="3" y="14" width="22" height="4" rx="0" fill="${c.shadow}"/>
    <!-- seat base -->
    <rect x="3" y="17" width="22" height="8" rx="2" fill="${c.body}"/>
    <!-- legs -->
    <rect x="5" y="24" width="3" height="3" rx="1" fill="${c.shadow}"/>
    <rect x="20" y="24" width="3" height="3" rx="1" fill="${c.shadow}"/>
    <!-- icon overlay -->
    ${isBlocked    ? `<path d="${xPath}" stroke="#666" stroke-width="2.2" stroke-linecap="round" fill="none"/>` : ''}
    ${isWheelchair ? `<path d="${wcPath}" stroke="rgba(255,255,255,.85)" stroke-width="1.6" stroke-linecap="round" fill="none"/>` : ''}
  </svg>`;
}

// ── Seat map ──────────────────────────────────────────────────────────────────
function buildSeatMap(seats) {
  $seatMap.innerHTML = '';

  const rowMap = new Map();
  seats.forEach(s => {
    if (!rowMap.has(s.row)) rowMap.set(s.row, []);
    rowMap.get(s.row).push(s);
  });

  // Rows: A → J (front to back, screen at top)
  const rowOrder = [...rowMap.keys()].sort((a, b) => a.localeCompare(b));

  rowOrder.forEach(letter => {
    const sorted = [...rowMap.get(letter)].sort((a, b) => a.number - b.number);

    // Detect aisle gap
    let aisleAfter = -1, maxGap = 0;
    for (let i = 1; i < sorted.length; i++) {
      const gap = Math.abs(sorted[i].position.x - sorted[i-1].position.x);
      if (gap > maxGap) { maxGap = gap; aisleAfter = i - 1; }
    }
    if (maxGap < 0.75 * 1.8) aisleAfter = -1;

    const wrap = document.createElement('div');
    wrap.className = 'row-wrap';

    const lbl = document.createElement('div');
    lbl.className = 'row-label';
    lbl.textContent = letter;
    wrap.appendChild(lbl);

    const row = document.createElement('div');
    row.className = 'seat-row';

    sorted.forEach((s, idx) => {
      const btn = document.createElement('button');
      const cls = s.type === 'wheelchair' ? 'wheelchair' : (s.view === 'blocked' ? 'blocked' : s.view);
      btn.className = `sb ${cls}`;
      btn.innerHTML = seatSVG(cls);
      btn.title = `Reihe ${s.row}, Platz ${s.number}`;
      btn.dataset.id = s.id;
      if (s.view !== 'blocked') {
        btn.addEventListener('click', () => onSeatClick(s.id));
      }
      row.appendChild(btn);
      if (idx === aisleAfter) {
        const gap = document.createElement('div');
        gap.className = 'aisle-gap';
        row.appendChild(gap);
      }
    });

    wrap.appendChild(row);
    $seatMap.appendChild(wrap);
  });
}

// ── Seat click → open/update viewer immediately ───────────────────────────────
function onSeatClick(id) {
  const seat = seatsData.find(s => s.id === id);
  if (!seat) return;

  // Deselect previous in map
  if (selectedId) {
    const prevBtn = document.querySelector(`.sb[data-id="${selectedId}"]`);
    if (prevBtn) {
      const prevSeat = seatsData.find(s => s.id === selectedId);
      const prevCls = prevSeat?.type === 'wheelchair' ? 'wheelchair' : (prevSeat?.view === 'blocked' ? 'blocked' : prevSeat?.view || 'free');
      prevBtn.classList.remove('sel');
      prevBtn.innerHTML = seatSVG(prevCls);
    }
    if (glbLoaded) {
      const prev = seatNodes.get(selectedId);
      if (prev) prev.visible = true;
    }
  }
  selectedId = id;
  const selBtn = document.querySelector(`.sb[data-id="${id}"]`);
  if (selBtn) {
    selBtn.classList.add('sel');
    selBtn.innerHTML = seatSVG('sel');
    selBtn.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  // Update selection bar + viewer info
  $selId.textContent = `Reihe ${seat.row}, Platz ${seat.number}`;
  const viewLabel = { free: 'Freie Sicht', partial: 'Eingeschränkt', blocked: 'Belegt' };
  $selMeta.textContent = `${seat.type === 'wheelchair' ? 'Rollstuhl · ' : ''}${viewLabel[seat.view] || seat.view}`;
  $selectionBar.classList.remove('hidden');
  updateViewerInfo(seat);

  // ── Cinematic transition: seat plan zooms in → folds away → 3D fades in → camera flies in from behind ──

  // Phase 1 (0ms): place camera behind the hall immediately (even if GLB still loading)
  placeCameraBehind(seat);

  // Phase 2 (0ms): zoom seat map toward clicked seat via CSS transform
  if (selBtn) {
    const mapRect  = $seatMap.getBoundingClientRect();
    const btnRect  = selBtn.getBoundingClientRect();
    const btnCx    = btnRect.left + btnRect.width  / 2;
    const btnCy    = btnRect.top  + btnRect.height / 2;
    const mapCx    = mapRect.left + mapRect.width  / 2;
    const mapCy    = mapRect.top  + mapRect.height / 2;
    const dx = (mapCx - btnCx) * 0.4;
    const dy = (mapCy - btnCy) * 0.4;
    $seatPanel.style.transition = 'transform 0.45s cubic-bezier(.4,0,.2,1), opacity 0.6s ease';
    $seatPanel.style.transform  = `perspective(1200px) scale(1.35) translate(${dx}px, ${dy}px)`;
  }

  // Phase 3 (380ms): seat panel tilts/zooms away
  setTimeout(() => {
    $seatPanel.style.transition = '';
    $seatPanel.classList.add('fly-away');
  }, 380);

  // Phase 4 (680ms): 3D viewer fades in, minimap button appears
  setTimeout(() => {
    $viewerPanel.classList.add('visible');
    $btnMinimap.classList.remove('hidden');
    // Show joystick on touch-primary devices
    if (window.matchMedia('(hover: none)').matches) {
      $lookJoystick.classList.remove('hidden');
    }
    syncMinimapSelection();
    onResize();
  }, 680);

  // Phase 5 (950ms): camera flies from behind through hall to seat
  setTimeout(() => {
    if (glbLoaded) {
      if (dimTimer) { clearTimeout(dimTimer); dimTimer = null; }
      if (dimmed) { fadeT = 1; startDimFade(false); } else { fadeT = 0; }
      goToSeat(id);
      dimTimer = setTimeout(() => {
        dimTimer = null;
        currentVideoIdx = (currentVideoIdx + 1) % VIDEOS.length;
        currentVideo = VIDEOS[currentVideoIdx];
        document.getElementById('video-select').value = currentVideo;
        loadVideo(currentVideo);               // load still first
        setTimeout(() => {
          if (!dimmed) startDimFade(true);     // dim + play after brief preload
        }, 800);
      }, 6000);
    }
  }, 700);
}

// ── Update viewer header/footer info ─────────────────────────────────────────
function updateViewerInfo(seat) {
  $viewerLabel.textContent = `Ansicht von Reihe ${seat.row}, Platz ${seat.number}`;
  document.getElementById('i-row').textContent  = seat.row;
  document.getElementById('i-num').textContent  = seat.number;
  document.getElementById('i-type').textContent = seat.type;
  const badge = document.getElementById('i-view');
  badge.textContent = seat.view;
  badge.className = `vbadge ${seat.view}`;
  const eye = new THREE.Vector3(seat.position.x, seat.position.y + EYE_HEIGHT, seat.position.z);
  document.getElementById('i-dist').textContent = eye.distanceTo(SCREEN_CENTER).toFixed(1) + ' m';
}

// ── Switch seat from within 3D view (minimap / prev / next) ──────────────────
function switchSeat(id) {
  const seat = seatsData.find(s => s.id === id);
  if (!seat) return;

  // Update 2D map selection
  if (selectedId) {
    const prevBtn = document.querySelector(`.sb[data-id="${selectedId}"]`);
    if (prevBtn) {
      const prevSeat = seatsData.find(s => s.id === selectedId);
      const prevCls = prevSeat?.type === 'wheelchair' ? 'wheelchair' : (prevSeat?.view === 'blocked' ? 'blocked' : prevSeat?.view || 'free');
      prevBtn.classList.remove('sel');
      prevBtn.innerHTML = seatSVG(prevCls);
    }
    if (glbLoaded) {
      const prev = seatNodes.get(selectedId);
      if (prev) prev.visible = true;
    }
  }
  selectedId = id;
  const selBtn = document.querySelector(`.sb[data-id="${id}"]`);
  if (selBtn) { selBtn.classList.add('sel'); selBtn.innerHTML = seatSVG('sel'); }

  updateViewerInfo(seat);
  syncMinimapSelection();

  // Always start from behind, then fly to new seat
  placeCameraBehind(seat);
  if (glbLoaded) {
    if (dimTimer) { clearTimeout(dimTimer); dimTimer = null; }
    if (dimmed) { fadeT = 1; startDimFade(false); } else { fadeT = 0; }
    goToSeat(id);
  }
}


async function load3D() {
  if (glbLoading || glbLoaded) return;
  glbLoading = true;

  try {
    const model = await loadGLB(MODEL_FILE);
    scene.add(model);
    matchSeatNodes(model);
    addScreenPlaceholder(model);

    // Extract Camera_Seat position/rotation from GLB
    model.traverse(obj => {
      if (obj.name === 'Camera_Seat') {
        startCamPos  = new THREE.Vector3();
        startCamQuat = new THREE.Quaternion();
        obj.getWorldPosition(startCamPos);
        obj.getWorldQuaternion(startCamQuat);
      }
    });
    glbLoaded = true;
    renderer.setAnimationLoop(tick);
  } catch (e) {
    $canvasLoad.innerHTML = `<span style="color:#e05555">3D-Modell konnte nicht geladen werden: ${e.message}</span>`;
    glbLoading = false;
    return;
  }

  $canvasLoad.classList.add('hidden');
  glbLoading = false;

  // If a seat was already selected while loading, fly in from behind
  if (selectedId) {
    const seat = seatsData.find(s => s.id === selectedId);
    if (seat) placeCameraBehind(seat);
    if (dimTimer) { clearTimeout(dimTimer); dimTimer = null; }
    if (dimmed) toggleDim();
    goToSeat(selectedId);
    dimTimer = setTimeout(() => {
      dimTimer = null;
      currentVideoIdx = (currentVideoIdx + 1) % VIDEOS.length;
      currentVideo = VIDEOS[currentVideoIdx];
      document.getElementById('video-select').value = currentVideo;
      loadVideo(currentVideo);
      setTimeout(() => {
        if (!dimmed) startDimFade(true);
      }, 800);
    }, 6000);
  }
}

// ── 3D Renderer setup ─────────────────────────────────────────────────────────
function setup3DRenderer() {
  clock  = new THREE.Clock();
  scene  = new THREE.Scene();
  scene.background = new THREE.Color(0x0a0a0f);
  scene.fog = new THREE.FogExp2(0x0a0a0f, 0.012);

  camera = new THREE.PerspectiveCamera(70, 1, 0.1, 500);

  renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 3));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  $canvasWrap.appendChild(renderer.domElement);

  onResize();
  window.addEventListener('resize', onResize);

  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.enabled = false;
  // Show loading spinner in canvas area until GLB is ready
  $canvasLoad.classList.remove('hidden');
}

// ── Lights ────────────────────────────────────────────────────────────────────
function setupLights() {
  const add = (l, name) => { l.name = name; scene.add(l); };
  add(new THREE.AmbientLight(0xfff4e0, 0.7), 'amb');
  const key = new THREE.DirectionalLight(0xfff4e0, 1.2);
  key.position.set(0, 10, 10);
  add(key, 'key');
  const fill = new THREE.PointLight(0xff9955, 0.8, 30);
  fill.position.set(0, 5, -10);
  add(fill, 'fill');
  const sl = new THREE.PointLight(0xaaccff, 0.4, 25);
  sl.position.set(-8, 4, -5);
  add(sl, 'sideL');
  const sr = sl.clone(); sr.position.set(8, 4, -5);
  add(sr, 'sideR');
}

// ── Load helpers ──────────────────────────────────────────────────────────────
function fetchJSON(url) {
  return fetch(url).then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); });
}

function loadGLB(url) {
  return new Promise((res, rej) => {
    new GLTFLoader().load(url, g => res(g.scene), undefined, rej);
  });
}

function matchSeatNodes(root) {
  const ids = new Set(seatsData.map(s => s.id));
  root.traverse(obj => {
    if (ids.has(obj.name) && !seatNodes.has(obj.name)) seatNodes.set(obj.name, obj);
  });
  console.log(`Seat nodes matched: ${seatNodes.size}/${seatsData.length}`);
}

// ── Screen placeholder ────────────────────────────────────────────────────────
function addScreenPlaceholder(root) {
  let screenMesh = null;
  root.traverse(o => { if (o.name === 'screen' && o.isMesh) screenMesh = o; });

  // Seats at z=-2.5..-11.5, screen front at z=-0.035
  // Video plane between seats and screen → z slightly more negative than screen
  const videoZ = -0.07;
  SCREEN_CENTER.set(0, 3.7, -0.05);

  const makeMat = c => new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide });

  const placeholder = new THREE.Mesh(new THREE.PlaneGeometry(12, 5), makeMat(0x1a2a4a));
  placeholder.name = 'screenPlaceholder';
  placeholder.rotation.y = Math.PI;
  placeholder.position.set(0, 3.7, videoZ);
  placeholder.visible = false;
  scene.add(placeholder);

  screenVideoMesh = new THREE.Mesh(new THREE.PlaneGeometry(12, 5), makeMat(0x111111));
  screenVideoMesh.name = 'screenVideo';
  screenVideoMesh.rotation.y = Math.PI;
  screenVideoMesh.position.set(0, 3.7, videoZ - 0.005);
  screenVideoMesh.visible = false;
  scene.add(screenVideoMesh);

  scene.userData.screenMesh        = screenMesh;
  scene.userData.screenPlaceholder = placeholder;
}

// ── Go to seat (3D only) ──────────────────────────────────────────────────────
function goToSeat(id) {
  const seat = seatsData.find(s => s.id === id);
  if (!seat || !glbLoaded) return;

  // Hide seat mesh under camera, show previous
  seatNodes.forEach((node, nid) => { node.visible = nid !== id; });

  eyePos.set(seat.position.x, seat.position.y + EYE_HEIGHT, seat.position.z);
  moveCameraTo(eyePos, SCREEN_CENTER, parseFloat($fov.value));
  lookYaw = 0; lookPitch = 0;
  controls.enabled = false;
}

// ── Camera animation ──────────────────────────────────────────────────────────
function moveCameraTo(pos, tgt, fov) {
  aFrom.pos.copy(camera.position);
  aFrom.tgt.copy(controls.target);
  aFrom.fov = camera.fov;
  aTo.pos.copy(pos);
  aTo.tgt.copy(tgt);
  aTo.fov = fov;
  animT = 0;
}

function tickAnim(dt) {
  if (animT >= 1) return;
  animT = Math.min(animT + dt / ANIM_SEC, 1);
  const t = smoothstep(animT);
  camera.position.lerpVectors(aFrom.pos, aTo.pos, t);
  controls.target.lerpVectors(aFrom.tgt, aTo.tgt, t);
  camera.fov = THREE.MathUtils.lerp(aFrom.fov, aTo.fov, t);
  camera.updateProjectionMatrix();
  camera.lookAt(controls.target);
}

function smoothstep(t) { return t * t * (3 - 2 * t); }

// ── Look-around ───────────────────────────────────────────────────────────────
function applyLookAround() {
  const base    = new THREE.Vector3().subVectors(SCREEN_CENTER, eyePos).normalize();
  const baseYaw = Math.atan2(base.x, base.z);
  const basePitch = Math.asin(THREE.MathUtils.clamp(base.y, -1, 1));
  const yaw   = baseYaw   + lookYaw;
  const pitch = basePitch + lookPitch;
  const cosp  = Math.cos(pitch);
  const dir   = new THREE.Vector3(Math.sin(yaw) * cosp, Math.sin(pitch), Math.cos(yaw) * cosp);
  camera.position.copy(eyePos);
  camera.lookAt(eyePos.clone().add(dir));
}

// ── Dim lights (smooth fade) ──────────────────────────────────────────────────
const LIGHTS_BRIGHT = { amb: 0.7,  key: 1.2,  fill: 0.8, sideL: 0.4, sideR: 0.4 };
const LIGHTS_DIM    = { amb: 0.06, key: 0.08, fill: 0.04, sideL: 0,   sideR: 0   };
const BG_BRIGHT = new THREE.Color(0x0a0a0f);
const BG_DIM    = new THREE.Color(0x000000);

// ── Place camera behind the hall, looking toward screen ──────────────────────
function placeCameraBehind(seat) {
  if (!camera) return;
  if (startCamPos && startCamQuat) {
    // Use the Camera_Seat position/rotation exported from Blender
    camera.position.copy(startCamPos);
    camera.quaternion.copy(startCamQuat);
    // Blender cameras look down -Z; Three.js expects the camera to look toward +Z internally,
    // so apply a 180° Y-rotation to flip from Blender convention to Three.js convention.
    camera.rotateY(Math.PI);
    if (controls) {
      // Point OrbitControls target along the camera's new look direction
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
      controls.target.copy(camera.position.clone().add(fwd.multiplyScalar(10)));
    }
  } else {
    // Fallback: position behind the hall looking toward the screen
    camera.position.set(seat.position.x * 0.3, EYE_HEIGHT + 1.5, -22);
    camera.lookAt(SCREEN_CENTER);
    if (controls) controls.target.copy(SCREEN_CENTER);
  }
}

let fadeT    = 0;      // 0 = bright, 1 = dim
let fadeDir  = 0;      // +1 dimming, -1 brightening, 0 idle
const FADE_SEC = 2.0;

function startDimFade(toDim) {
  dimmed = toDim;
  $btnDim.classList.toggle('on', dimmed);
  fadeDir = toDim ? 1 : -1;
  if (toDim && fadeT >= 1) return;
  if (!toDim && fadeT <= 0) return;

  if (toDim && videoEl && videoEl.dataset.readyToPlay === 'true') {
    // Start video when lights begin to dim
    videoEl.dataset.readyToPlay = 'false';
    videoEl.play().catch(() => {
      videoEl.muted = true;
      videoEl.play().catch(e => console.error('Video play failed:', e));
    });
    videoEl.addEventListener('playing', () => {
      if (screenVideoMesh) {
        screenVideoMesh.material.color.set(0xffffff);
        screenVideoMesh.material.needsUpdate = true;
      }
    }, { once: true });
  }
  if (!toDim && videoEl) {
    videoEl.pause();
  }
}

function toggleDim() { startDimFade(!dimmed); }

function tickFade(dt) {
  if (fadeDir === 0) return;
  fadeT = THREE.MathUtils.clamp(fadeT + fadeDir * dt / FADE_SEC, 0, 1);
  const t = smoothstep(fadeT);

  const lerp = (a, b) => a + (b - a) * t;
  for (const name of ['amb', 'key', 'fill', 'sideL', 'sideR']) {
    const obj = scene.getObjectByName(name);
    if (obj) obj.intensity = lerp(LIGHTS_BRIGHT[name], LIGHTS_DIM[name]);
  }
  scene.background.lerpColors(BG_BRIGHT, BG_DIM, t);
  scene.fog.color.lerpColors(BG_BRIGHT, BG_DIM, t);

  if (fadeT === 1 || fadeT === 0) fadeDir = 0;
  updateScreenVisibility();
}

function updateScreenVisibility() {
  const videoActive = screenVideoMesh?.visible;
  const ph = scene.userData.screenPlaceholder;
  const sm = scene.userData.screenMesh;
  if (ph) ph.visible = dimmed && !videoActive;
  if (sm) sm.visible = !dimmed && !videoActive;
}

// ── Video ─────────────────────────────────────────────────────────────────────
function loadVideo(filename) {
  if (!filename) {
    if (screenVideoMesh) screenVideoMesh.visible = false;
    if (videoEl) { videoEl.pause(); videoEl.src = ''; }
    updateScreenVisibility();
    return;
  }

  if (!videoEl) {
    videoEl = document.createElement('video');
    videoEl.loop = true;
    videoEl.muted = true;
    videoEl.playsInline = true;
    videoEl.style.display = 'none';
    document.body.appendChild(videoEl);
  }

  videoEl.pause();
  videoEl.removeAttribute('src');
  videoEl.load();

  if (videoTexture) { videoTexture.dispose(); videoTexture = null; }
  if (screenVideoMesh.material.map) {
    screenVideoMesh.material.map = null;
    screenVideoMesh.material.needsUpdate = true;
  }

  screenVideoMesh.visible = true;
  screenVideoMesh.material.color.set(0x111111);
  updateScreenVisibility();

  // Seek to first frame and show as still — do NOT play yet
  videoEl.src = filename;
  videoEl.load();

  videoEl.addEventListener('loadeddata', () => {
    // Show first frame as still image via VideoTexture (paused)
    if (videoTexture) videoTexture.dispose();
    videoTexture = new THREE.VideoTexture(videoEl);
    videoTexture.colorSpace = THREE.SRGBColorSpace;
    screenVideoMesh.material.map = videoTexture;
    screenVideoMesh.material.color.set(0x888888); // slightly dim until playing
    screenVideoMesh.material.needsUpdate = true;
    // mark as ready to play when dimming starts
    videoEl.dataset.readyToPlay = 'true';
  }, { once: true });

  document.addEventListener('click', () => {
    if (videoEl && !videoEl.paused) videoEl.muted = false;
  }, { once: true });
}

// ── Navigate prev/next ────────────────────────────────────────────────────────
function navigate(dir) {
  if (!selectedId) return;
  const available = seatsData.filter(s => s.view !== 'blocked');
  const idx  = available.findIndex(s => s.id === selectedId);
  const next = available[idx + dir];
  if (!next) return;
  // If viewer is open, switch seat from 3D; otherwise normal click
  if ($viewerPanel.classList.contains('visible')) {
    switchSeat(next.id);
  } else {
    onSeatClick(next.id);
  }
}

// ── 3D Events ────────────────────────────────────────────────────────────────
function setup3DEvents() {
  $btnDim.addEventListener('click', toggleDim);
  $btnPrev.addEventListener('click', () => navigate(-1));
  $btnNext.addEventListener('click', () => navigate(1));
  $btnClose.addEventListener('click', closeViewer);
  document.getElementById('video-select').addEventListener('change', e => {
    const idx = VIDEOS.indexOf(e.target.value);
    if (idx !== -1) currentVideoIdx = idx;
    currentVideo = e.target.value || VIDEOS[0];
    loadVideo(currentVideo);
  });

  $fov.addEventListener('input', () => {
    const v = +$fov.value;
    $fovVal.textContent = v + '°';
    camera.fov = v;
    camera.updateProjectionMatrix();
  });

  window.addEventListener('keydown', e => {
    if ($viewerPanel.classList.contains('visible')) {
      if (e.key === 'ArrowLeft')  navigate(-1);
      if (e.key === 'ArrowRight') navigate(1);
      if (e.key === 'Escape')     closeViewer();
      if (e.key === 'd' || e.key === 'D') toggleDim();
      if (e.key === 'm' || e.key === 'M') {
        $minimap.classList.contains('hidden') ? showMinimap() : hideMinimap();
      }
    }
  });

  const el = renderer.domElement;
  // Prevent default touch actions (scroll, zoom) on the 3D canvas
  el.addEventListener('touchstart', e => { e.preventDefault(); }, { passive: false });
  el.addEventListener('touchmove',  e => { e.preventDefault(); }, { passive: false });

  el.addEventListener('pointerdown', e => {
    // Ignore touches that land on the joystick element
    if (e.target === $lookJoystick || $lookJoystick.contains(e.target)) return;
    ptrDown = true; ptrX = e.clientX; ptrY = e.clientY;
    el.setPointerCapture(e.pointerId);
  });
  el.addEventListener('pointerup', () => { ptrDown = false; });
  el.addEventListener('pointermove', e => {
    if (!ptrDown) return;
    lookYaw   = THREE.MathUtils.clamp(lookYaw   - (e.clientX - ptrX) * 0.004, -MAX_LOOK, MAX_LOOK);
    lookPitch = THREE.MathUtils.clamp(lookPitch + (e.clientY - ptrY) * 0.003, -MAX_LOOK, MAX_LOOK);
    ptrX = e.clientX; ptrY = e.clientY;
  });
}

function closeViewer() {
  // Fade out 3D, fly seat panel back in
  $viewerPanel.classList.remove('visible');
  hideMinimap();
  $btnMinimap.classList.add('hidden');
  $lookJoystick.classList.add('hidden');
  setTimeout(() => {
    $seatPanel.style.transform = '';
    $seatPanel.classList.remove('fly-away');
  }, 150);
  if (videoEl) { videoEl.pause(); }
  if (screenVideoMesh) screenVideoMesh.visible = false;
  if (scene) updateScreenVisibility();
}

// ── Minimap ───────────────────────────────────────────────────────────────────
function buildMinimap(seats) {
  $minimapSeats.innerHTML = '';
  const rowMap = new Map();
  seats.forEach(s => {
    if (!rowMap.has(s.row)) rowMap.set(s.row, []);
    rowMap.get(s.row).push(s);
  });
  const rowOrder = [...rowMap.keys()].sort((a, b) => a.localeCompare(b));
  rowOrder.forEach(letter => {
    const sorted = [...rowMap.get(letter)].sort((a, b) => a.number - b.number);
    let aisleAfter = -1, maxGap = 0;
    for (let i = 1; i < sorted.length; i++) {
      const gap = Math.abs(sorted[i].position.x - sorted[i-1].position.x);
      if (gap > maxGap) { maxGap = gap; aisleAfter = i - 1; }
    }
    if (maxGap < 0.75 * 1.8) aisleAfter = -1;

    const wrap = document.createElement('div');
    wrap.className = 'mm-row';
    const lbl = document.createElement('div');
    lbl.className = 'mm-label';
    lbl.textContent = letter;
    wrap.appendChild(lbl);
    const rowEl = document.createElement('div');
    rowEl.className = 'mm-row-seats';
    sorted.forEach((s, idx) => {
      const btn = document.createElement('button');
      const cls = s.type === 'wheelchair' ? 'wheelchair' : (s.view === 'blocked' ? 'blocked' : s.view);
      btn.className = `msb ${cls}`;
      btn.dataset.id = s.id;
      btn.title = `Reihe ${s.row}, Platz ${s.number}`;
      if (s.view !== 'blocked') {
        btn.addEventListener('click', () => { hideMinimap(); switchSeat(s.id); });
      }
      rowEl.appendChild(btn);
      if (idx === aisleAfter) {
        const gap = document.createElement('div');
        gap.className = 'mm-aisle';
        rowEl.appendChild(gap);
      }
    });
    wrap.appendChild(rowEl);
    $minimapSeats.appendChild(wrap);
  });
}

function syncMinimapSelection() {
  $minimapSeats.querySelectorAll('.msb').forEach(b => {
    b.classList.toggle('sel', b.dataset.id === selectedId);
  });
}

function showMinimap() {
  $minimap.classList.remove('hidden');
  $btnMinimap.classList.add('hidden');
  syncMinimapSelection();
}

function hideMinimap() {
  $minimap.classList.add('hidden');
  $btnMinimap.classList.remove('hidden');
}

// ── Resize ────────────────────────────────────────────────────────────────────
function onResize() {
  if (!renderer) return;
  const w = $canvasWrap.clientWidth, h = $canvasWrap.clientHeight;
  if (w === 0 || h === 0) return;
  const dpr = Math.min(devicePixelRatio, 3);
  // setSize with updateStyle=true: three.js sets canvas CSS size AND internal buffer
  renderer.setPixelRatio(dpr);
  renderer.setSize(w, h, true);
  if (camera) { camera.aspect = w / h; camera.updateProjectionMatrix(); }
}

// ── Render loop ───────────────────────────────────────────────────────────────
function tick() {
  const dt = clock.getDelta();
  tickAnim(dt);
  tickFade(dt);
  tickGamepad(dt);
  if (animT >= 1) applyLookAround();
  if (videoTexture) videoTexture.needsUpdate = true;
  renderer.render(scene, camera);
}

// ── UI helpers ────────────────────────────────────────────────────────────────
function showError(msg) {
  $loading.classList.add('hidden');
  $errorBox.textContent = msg;
  $errorBox.classList.remove('hidden');
}

// ── Touch joystick ────────────────────────────────────────────────────────────
function setupJoystick() {
  $lookJoystick.addEventListener('touchstart', e => {
    e.preventDefault();
    const t = e.changedTouches[0];
    joystickActive  = true;
    joystickTouchId = t.identifier;
    const r = $lookJoystick.getBoundingClientRect();
    joystickOriginX = r.left + r.width  / 2;
    joystickOriginY = r.top  + r.height / 2;
    updateJoystickThumb(t.clientX, t.clientY);
  }, { passive: false });

  $lookJoystick.addEventListener('touchmove', e => {
    e.preventDefault();
    if (!joystickActive) return;
    for (const t of e.changedTouches) {
      if (t.identifier !== joystickTouchId) continue;
      const dx = t.clientX - joystickOriginX;
      const dy = t.clientY - joystickOriginY;
      const dist = Math.min(Math.hypot(dx, dy), JOYSTICK_RADIUS);
      const angle = Math.atan2(dy, dx);
      const nx = Math.cos(angle) * dist / JOYSTICK_RADIUS;
      const ny = Math.sin(angle) * dist / JOYSTICK_RADIUS;

      lookYaw   = THREE.MathUtils.clamp(lookYaw   - nx * JOYSTICK_LOOK_SPEED * dist, -MAX_LOOK, MAX_LOOK);
      lookPitch = THREE.MathUtils.clamp(lookPitch + ny * JOYSTICK_LOOK_SPEED * dist, -MAX_LOOK, MAX_LOOK);

      updateJoystickThumb(t.clientX, t.clientY);
    }
  }, { passive: false });

  const endJoystick = e => {
    for (const t of e.changedTouches) {
      if (t.identifier === joystickTouchId) {
        joystickActive = false;
        joystickTouchId = null;
        $joystickThumb.style.transform = 'translate(-50%, -50%)';
      }
    }
  };
  $lookJoystick.addEventListener('touchend',    endJoystick, { passive: false });
  $lookJoystick.addEventListener('touchcancel', endJoystick, { passive: false });
}

function updateJoystickThumb(cx, cy) {
  const r   = $lookJoystick.getBoundingClientRect();
  const ox  = r.left + r.width  / 2;
  const oy  = r.top  + r.height / 2;
  const dx  = cx - ox;
  const dy  = cy - oy;
  const dist = Math.min(Math.hypot(dx, dy), JOYSTICK_RADIUS);
  const angle = Math.atan2(dy, dx);
  const tx  = Math.cos(angle) * dist;
  const ty  = Math.sin(angle) * dist;
  $joystickThumb.style.transform = `translate(calc(-50% + ${tx}px), calc(-50% + ${ty}px))`;
}

// ── Gamepad ───────────────────────────────────────────────────────────────────
function setupGamepad() {
  window.addEventListener('gamepadconnected', e => {
    gamepadIndex = e.gamepad.index;
    gpPrevButtons = new Array(e.gamepad.buttons.length).fill(false);
    $gamepadIndicator.classList.remove('hidden');
    console.log('Gamepad verbunden:', e.gamepad.id);
  });
  window.addEventListener('gamepaddisconnected', e => {
    if (e.gamepad.index === gamepadIndex) {
      gamepadIndex = -1;
      $gamepadIndicator.classList.add('hidden');
      console.log('Gamepad getrennt');
    }
  });
}

function tickGamepad(dt) {
  if (gamepadIndex < 0) return;

  const gamepads = navigator.getGamepads ? navigator.getGamepads() : [];
  const gp = gamepads[gamepadIndex];
  if (!gp) return;

  const inViewer = $viewerPanel.classList.contains('visible');

  // ── Sticks (look-around in 3D viewer) ──
  if (inViewer && animT >= 1) {
    const lx = applyDeadzone(gp.axes[2] ?? 0);  // right stick X
    const ly = applyDeadzone(gp.axes[3] ?? 0);  // right stick Y
    if (lx !== 0 || ly !== 0) {
      lookYaw   = THREE.MathUtils.clamp(lookYaw   - lx * GP_LOOK_SPEED, -MAX_LOOK, MAX_LOOK);
      lookPitch = THREE.MathUtils.clamp(lookPitch + ly * GP_LOOK_SPEED, -MAX_LOOK, MAX_LOOK);
    }
  }

  // ── Buttons (edge-triggered) ──
  gp.buttons.forEach((btn, i) => {
    const pressed = btn.pressed || btn.value > 0.5;
    const wasPressed = gpPrevButtons[i] || false;
    if (pressed && !wasPressed) onGamepadButton(i, inViewer);
    gpPrevButtons[i] = pressed;
  });
}

function applyDeadzone(v) {
  return Math.abs(v) < GP_DEADZONE ? 0 : v;
}

function onGamepadButton(index, inViewer) {
  // Standard gamepad mapping (Xbox / PS layout)
  // https://w3c.github.io/gamepad/#remapping
  switch (index) {
    case 0:  // A / Cross — select highlighted seat or dim toggle in viewer
      if (inViewer) toggleDim();
      break;
    case 1:  // B / Circle — close viewer / back
      if (inViewer) closeViewer();
      break;
    case 4:  // LB / L1 — previous seat
      navigate(-1);
      break;
    case 5:  // RB / R1 — next seat
      navigate(1);
      break;
    case 8:  // Select / Share — toggle minimap
      if (inViewer) {
        $minimap.classList.contains('hidden') ? showMinimap() : hideMinimap();
      }
      break;
    case 12: // D-pad up — navigate prev row (prev seat)
      navigate(-1);
      break;
    case 13: // D-pad down — navigate next row (next seat)
      navigate(1);
      break;
    case 14: // D-pad left — previous seat
      navigate(-1);
      break;
    case 15: // D-pad right — next seat
      navigate(1);
      break;
  }
}
