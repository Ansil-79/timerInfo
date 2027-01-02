const $ = id => document.getElementById(id);
const root = document.documentElement;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const css = name => getComputedStyle(root).getPropertyValue(name).trim();

// solve: {t: ms, p: 0 | 2000 | -1 (DNF), d: unix ms (0 = unknown), sc: scramble, s: session, f: imported file}
let solves = [];
let loaded = false, queue = Promise.resolve();
let metric = 'solves', period = 'daily';
let filter = null, penFilter = 'all', selected = null;
const charts = {};
const EDGES = [0, 10, 15, 20, 30, 60, Infinity];
const BUCKETS = ['<10s', '10-15s', '15-20s', '20-30s', '30-60s', '60s+'];

// ---------- Theme ----------
function setTheme(t, redraw = true) {
  root.dataset.theme = t;
  $('theme').textContent = t === 'dark' ? 'Light mode' : 'Dark mode';
  try { localStorage.setItem('cube-theme', t) } catch { }
  if (redraw) render();
}
$('theme').onclick = () => setTheme(root.dataset.theme === 'dark' ? 'light' : 'dark');

// ---------- Feedback ----------
let toastTimer;
function toast(text, kind = '') {
  const t = $('toast');
  t.textContent = text;
  t.className = 'toast show ' + kind;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 4000);
}
const SYNC = { loading: 'Loading…', saving: 'Saving…', saved: 'Saved', error: 'Not saved' };
function setSync(state) {
  const el = $('sync');
  el.className = 'sync ' + state;
  el.textContent = SYNC[state];
}

// ---------- Database ----------
// saves run one at a time, in order; never save before the database has loaded
const save = () => {
  if (!loaded) return toast('Not saved: database not loaded. Refresh the page.', 'bad');
  const body = JSON.stringify(solves);
  setSync('saving');
  queue = queue.then(() => fetch('/solves', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body }))
    .then(async r => {
      if (!r.ok) throw new Error(`HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
      setSync('saved');
    })
    .catch(err => {
      console.error('Save failed:', err);
      setSync('error');
      toast('Could not save: ' + err.message, 'bad');
    });
};

// ---------- Math and formatting ----------
const val = x => x.p < 0 ? Infinity : x.t + x.p;
const fmt = ms => {
  if (!isFinite(ms)) return 'DNF';
  const c = Math.floor(ms / 10), m = Math.floor(c / 6000), s = ((c % 6000) / 100).toFixed(2);
  return m ? m + ':' + s.padStart(5, '0') : s;
};
const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN;
const sec = ms => isFinite(ms) ? +(ms / 1000).toFixed(2) : null;
const aoOf = arr => mean(arr.map(val).sort((a, b) => a - b).slice(1, -1));
const fmtDate = d => d ? new Date(d).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—';
const timeText = x => x.p < 0 ? `DNF <small>(${fmt(x.t)})</small>` : fmt(val(x)) + (x.p === 2000 ? '+' : '');

function scramble(mode = '3x3') {
  const out = [], last = [-1, -1];
  let lastAxis = -1;
  const length = mode === '2x2' ? 11 : mode === '4x4' ? 40 : 20;
  while (out.length < length) {
    const f = mode === '2x2' ? Math.random() * 3 | 0 : Math.random() * 6 | 0;
    const axis = mode === '2x2' ? f : f >> 1;
    if (mode === '2x2'
      ? axis === lastAxis
      : mode === '4x4'
        ? axis === lastAxis
        : f === last[0] || (axis === last[0] >> 1 && axis === last[1] >> 1)) continue;
    last[1] = last[0]; last[0] = f;
    lastAxis = axis;
    const wide = mode === '4x4' && Math.random() < 0.5;
    const faces = mode === '2x2' ? 'RUF' : 'UDRLFB';
    out.push(faces[f] + (wide ? 'w' : '') + ['', "'", '2'][Math.random() * 3 | 0]);
  }
  return out.join(' ');
}
const faceColors = { U: '#f5f5f5', D: '#ffd500', F: '#009b48', B: '#0051ba', R: '#c41e3a', L: '#ff5800' };
let cubeMode = '3x3';
const faceletPosition = (face, row, col, size) => {
  const edge = size - 1, r = row * 2 - edge, c = col * 2 - edge;
  if (face === 'U') return [c, edge, r];
  if (face === 'D') return [c, -edge, -r];
  if (face === 'F') return [c, -r, edge];
  if (face === 'B') return [-c, -r, -edge];
  if (face === 'R') return [edge, -r, -c];
  return [-edge, -r, c];
};
const faceNormals = { U: [0, 1, 0], D: [0, -1, 0], F: [0, 0, 1], B: [0, 0, -1], R: [1, 0, 0], L: [-1, 0, 0] };
const dot = (a, b) => a.reduce((sum, n, i) => sum + n * b[i], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const normalizeQuaternion = q => {
  const length = Math.hypot(...q);
  return length ? q.map(n => n / length) : [0, 0, 0, 1];
};
const multiplyQuaternions = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const quaternionForAxis = (axis, degrees) => {
  const halfAngle = degrees * Math.PI / 360;
  const sine = Math.sin(halfAngle);
  return [axis[0] * sine, axis[1] * sine, axis[2] * sine, Math.cos(halfAngle)];
};
let cubeOrientation = normalizeQuaternion(multiplyQuaternions(
  quaternionForAxis([1, 0, 0], -24),
  quaternionForAxis([0, 1, 0], -35),
));
const trackballPoint = (rect, x, y) => {
  const radius = Math.min(rect.width, rect.height) / 2;
  let nx = (x - (rect.left + rect.width / 2)) / radius;
  let ny = (y - (rect.top + rect.height / 2)) / radius;
  const distance = nx * nx + ny * ny;
  if (distance > 1) {
    const inverse = 1 / Math.sqrt(distance);
    nx *= inverse;
    ny *= inverse;
    return [nx, ny, 0];
  }
  return [nx, ny, Math.sqrt(1 - distance)];
};
const quaternionBetween = (from, to) => {
  const axis = cross(from, to), alignment = dot(from, to);
  if (alignment < -0.999999) {
    const perpendicular = cross(from, Math.abs(from[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]);
    const length = Math.hypot(...perpendicular);
    return [...perpendicular.map(n => n / length), 0];
  }
  return normalizeQuaternion([...axis, 1 + alignment]);
};
const stickerKey = (pos, normal) => `${pos.join(',')}:${normal.join(',')}`;
const turnVector = (vector, axis, direction) => {
  const perpendicular = direction > 0 ? cross(axis, vector) : cross(vector, axis);
  return perpendicular.map((n, i) => n + axis[i] * dot(axis, vector));
};

function scrambleStickerState(scr, size = 3) {
  const stickers = Object.keys(faceNormals).flatMap(face =>
    Array.from({ length: size * size }, (_, i) => {
      const row = Math.floor(i / size), col = i % size;
      const pos = faceletPosition(face, row, col, size), normal = [...faceNormals[face]];
      return { id: stickerKey(pos, normal), pos, normal, color: faceColors[face] };
    })
  );
  for (const move of scr.split(' ').filter(Boolean)) {
    const axis = faceNormals[move[0]];
    if (!axis) continue;
    const count = move.endsWith('2') ? 2 : 1;
    const direction = move.endsWith("'") ? 1 : -1;
    const layer = move[1] === 'w' ? size - 3 : size - 1;
    for (let i = 0; i < count; i++) {
      for (const sticker of stickers) if (dot(sticker.pos, axis) >= layer) {
        sticker.pos = turnVector(sticker.pos, axis, direction);
        sticker.normal = turnVector(sticker.normal, axis, direction);
      }
    }
  }
  return stickers;
}

function renderCubePreview(scr, mode) {
  const size = mode === '2x2' ? 2 : mode === '4x4' ? 4 : 3;
  const cell = size === 2 ? 20 : size === 3 ? 16 : 12, gap = 2;
  const faceSize = size * cell + (size - 1) * gap, step = faceSize + gap;
  const faceNet = { U: [step, 0], L: [0, step], F: [step, step], R: [step * 2, step], B: [step * 3, step], D: [step, step * 2] };
  const stickers = scrambleStickerState(scr, size), normals = faceNormals;

  const byPosition = new Map(stickers.map(s => [stickerKey(s.pos, s.normal), s.color]));
  const cubeMarkup = Object.keys(normals).map(face =>
    `<div class="cube-face face-${face}">${Array.from({ length: size * size }, (_, i) => {
      const row = Math.floor(i / size), col = i % size;
      const pos = faceletPosition(face, row, col, size);
      return `<span class="cube-sticker" style="--sticker:${byPosition.get(stickerKey(pos, normals[face]))}"></span>`;
    }).join('')}</div>`
  ).join('');
  const svg = $('scramble-figure');
  svg.setAttribute('viewBox', `0 0 ${faceNet.B[0] + faceSize} ${faceNet.D[1] + faceSize}`);
  svg.innerHTML = Object.entries(faceNet).map(([face, [x, y]]) =>
    Array.from({ length: size * size }, (_, i) => {
      const row = Math.floor(i / size), col = i % size;
      const pos = faceletPosition(face, row, col, size);
      const color = byPosition.get(stickerKey(pos, normals[face]));
      return `<rect x="${x + col * (cell + gap)}" y="${y + row * (cell + gap)}" width="${cell}" height="${cell}" rx="2" fill="${color}" stroke="rgba(0,0,0,.55)" stroke-width="1"/>`;
    }).join('')
  ).join('');
  const label = `${size}×${size} scramble preview`;
  $('scramble-preview-label').textContent = '2D preview · click to enlarge';
  $('scramble-preview').setAttribute('aria-label', `Enlarge ${label}`);
  svg.setAttribute('aria-label', `${label}: ${scr}`);
  $('cube-3d-stage').setAttribute('aria-label', `Interactive ${label}. Drag to rotate, or focus and use the arrow keys.`);
  for (const [id, cubeSize] of [['cube-3d-object', 92], ['solve-cube-object', 96], ['cube-3d-large-object', 208]]) {
    const cube = $(id);
    cube.innerHTML = cubeMarkup;
    cube.style.setProperty('--cube-size', `${cubeSize}px`);
    cube.style.setProperty('--cube-half', `${cubeSize / 2}px`);
    cube.style.setProperty('--cube-order', size);
  }
  $('cube-3d-stage').setAttribute('aria-label', `Open interactive ${label}. Drag to rotate freely; use arrow keys, Shift and left or right, or Q and E to rotate by keyboard.`);
  updateCubeRotation();
}

const cubeStage = $('cube-3d-stage');
const largeCubeStage = $('cube-3d-large-stage');
const bldCubeStage = $('bld-cube-stage');
let cubeDrag = null, suppressCubeClickUntil = 0;
let suppressBldClickUntil = 0;
let lastBldStickerClick = null, bldMoveGhost = null, bldHoverSticker = null;
function activeBldEditKind() {
  if (bldSettings.scheme !== 'custom') return null;
  if (activeBldSetting === 'editEdge') return 'edge';
  if (activeBldSetting === 'editCorner') return 'corner';
  return null;
}
function clearBldMoveFeedback() {
  if (bldMoveGhost) bldMoveGhost.remove();
  if (bldHoverSticker) bldHoverSticker.classList.remove('bld-swap-target');
  bldMoveGhost = null;
  bldHoverSticker = null;
}
function updateBldMoveFeedback(ref, kind, x, y) {
  if (!bldMoveGhost) {
    bldMoveGhost = document.createElement('div');
    bldMoveGhost.className = 'bld-cube-move-ghost';
    bldMoveGhost.textContent = bldEditorLabels(kind).get(refKey(ref)) || '';
    document.body.appendChild(bldMoveGhost);
  }
  bldMoveGhost.style.left = `${x}px`;
  bldMoveGhost.style.top = `${y}px`;
  const hit = document.elementFromPoint(x, y);
  const candidate = hit && hit.closest('.bld-cube-sticker');
  const nextTarget = candidate && stickerKind(stickerRef(candidate.dataset.face, +candidate.dataset.row, +candidate.dataset.col)) === kind
    ? candidate
    : null;
  if (bldHoverSticker !== nextTarget) {
    if (bldHoverSticker) bldHoverSticker.classList.remove('bld-swap-target');
    bldHoverSticker = nextTarget;
    if (bldHoverSticker) bldHoverSticker.classList.add('bld-swap-target');
  }
}
function updateBldLetterRotation() {
  const cube = $('bld-cube-object');
  if (!cube) return;
  const axis = ['x', 'y', 'z'].map(value => cube.style.getPropertyValue(`--cube-axis-${value}`) || '0');
  const angle = cube.style.getPropertyValue('--cube-angle') || '0rad';
  const matrix = new DOMMatrix(`rotate3d(${axis.join(',')},${angle})`);
  const faceAxes = {
    U: { right: [1, 0, 0], down: [0, 0, 1] },
    D: { right: [1, 0, 0], down: [0, 0, -1] },
    F: { right: [1, 0, 0], down: [0, 1, 0] },
    B: { right: [-1, 0, 0], down: [0, 1, 0] },
    R: { right: [0, 0, -1], down: [0, 1, 0] },
    L: { right: [0, 0, 1], down: [0, 1, 0] },
  };
  const screenX = vector => matrix.m11 * vector[0] + matrix.m21 * vector[1] + matrix.m31 * vector[2];
  const screenY = vector => matrix.m12 * vector[0] + matrix.m22 * vector[1] + matrix.m32 * vector[2];
  for (const [face, { right, down }] of Object.entries(faceAxes)) {
    const faceElement = cube.querySelector(`.face-${face}`);
    if (!faceElement) continue;
    let rotation = Math.atan2(-screenY(right), screenY(down));
    if (screenX(right) * Math.cos(rotation) + screenX(down) * Math.sin(rotation) < 0) {
      rotation += Math.PI;
    }
    const previousRotation = parseFloat(faceElement.style.getPropertyValue('--bld-letter-rotation'));
    if (Number.isFinite(previousRotation)) {
      while (rotation - previousRotation > Math.PI) rotation -= 2 * Math.PI;
      while (rotation - previousRotation < -Math.PI) rotation += 2 * Math.PI;
    }
    faceElement.style.setProperty('--bld-letter-rotation', `${rotation}rad`);
  }
}
function updateCubeRotation() {
  cubeOrientation = normalizeQuaternion(cubeOrientation);
  const w = Math.max(-1, Math.min(1, cubeOrientation[3]));
  const angle = 2 * Math.acos(w);
  const sine = Math.sqrt(1 - w * w);
  const axis = sine < 1e-8
    ? [0, 1, 0]
    : cubeOrientation.slice(0, 3).map(n => n / sine);
  for (const id of ['cube-3d-object', 'cube-3d-large-object', 'bld-cube-object']) {
    const cube = $(id);
    if (!cube) continue;
    axis.forEach((value, i) => cube.style.setProperty(`--cube-axis-${['x', 'y', 'z'][i]}`, value));
    cube.style.setProperty('--cube-angle', `${angle}rad`);
  }
  updateBldLetterRotation();
}
function bindCubeRotation(stage, isPreview = false) {
  stage.onpointerdown = e => {
    const sticker = stage === bldCubeStage ? e.target.closest('.bld-cube-sticker') : null;
    const ref = sticker && stickerRef(sticker.dataset.face, +sticker.dataset.row, +sticker.dataset.col);
    const kind = activeBldEditor === '3d' ? activeBldEditKind() : null;
    const canSwap = stage === bldCubeStage && activeBldEditor === '3d' && kind &&
      ref && stickerKind(ref) === kind;
    const movingSticker = canSwap && lastBldStickerClick &&
      lastBldStickerClick.key === refKey(ref) && Date.now() - lastBldStickerClick.time < 500;
    cubeDrag = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      startX: e.clientX,
      startY: e.clientY,
      point: trackballPoint(stage.getBoundingClientRect(), e.clientX, e.clientY),
      moved: false,
      sticker,
      moveRef: movingSticker ? ref : null,
      moveKind: movingSticker ? kind : null,
    };
    if (movingSticker) lastBldStickerClick = null;
    stage.setPointerCapture(e.pointerId);
  };
  stage.onpointermove = e => {
    if (!cubeDrag || cubeDrag.id !== e.pointerId) return;
    if (!cubeDrag.moved) {
      if (Math.hypot(e.clientX - cubeDrag.startX, e.clientY - cubeDrag.startY) <= 5) return;
      cubeDrag.moved = true;
    }
    if (cubeDrag.moveRef) {
      updateBldMoveFeedback(cubeDrag.moveRef, cubeDrag.moveKind, e.clientX, e.clientY);
      return;
    }
    const point = trackballPoint(stage.getBoundingClientRect(), e.clientX, e.clientY);
    cubeOrientation = normalizeQuaternion(multiplyQuaternions(quaternionBetween(cubeDrag.point, point), cubeOrientation));
    cubeDrag.point = point;
    cubeDrag.x = e.clientX;
    cubeDrag.y = e.clientY;
    updateCubeRotation();
  };
  stage.onpointerup = e => {
    const drag = cubeDrag;
    if (stage === bldCubeStage && drag && drag.moved && drag.moveRef) {
      const hit = document.elementFromPoint(e.clientX, e.clientY);
      const target = hit && hit.closest('.bld-cube-sticker');
      const targetRef = target && stickerRef(target.dataset.face, +target.dataset.row, +target.dataset.col);
      clearBldMoveFeedback();
      if (targetRef && stickerKind(targetRef) === drag.moveKind) {
        swapBldDraftLetters(drag.moveRef, targetRef, drag.moveKind, true);
      } else {
        toast(`Drop it onto another ${drag.moveKind} sticker to swap letters.`, 'bad');
      }
      suppressBldClickUntil = performance.now() + 250;
      cubeDrag = null;
      return;
    }
    if (stage === bldCubeStage && drag && !drag.moved && drag.sticker) {
      const ref = stickerRef(drag.sticker.dataset.face, +drag.sticker.dataset.row, +drag.sticker.dataset.col);
      const kind = activeBldEditor === '3d' ? activeBldEditKind() : null;
      lastBldStickerClick = kind && stickerKind(ref) === kind
        ? { key: refKey(ref), time: Date.now() }
        : null;
      selectBldSticker(ref);
    }
    if (isPreview && cubeDrag && cubeDrag.moved) suppressCubeClickUntil = performance.now() + 250;
    if (stage === bldCubeStage && cubeDrag && cubeDrag.moved) suppressBldClickUntil = performance.now() + 250;
    cubeDrag = null;
  };
  stage.onpointercancel = () => {
    clearBldMoveFeedback();
    cubeDrag = null;
  };
  stage.onkeydown = e => {
    const turns = {
      ArrowUp: [[1, 0, 0], 10],
      ArrowDown: [[1, 0, 0], -10],
      ArrowLeft: [e.shiftKey ? [0, 0, 1] : [0, 1, 0], -10],
      ArrowRight: [e.shiftKey ? [0, 0, 1] : [0, 1, 0], 10],
      q: [[0, 0, 1], -10],
      e: [[0, 0, 1], 10],
    };
    const turn = turns[e.key] || turns[e.key.toLowerCase()];
    if (!turn) return;
    e.preventDefault();
    cubeOrientation = normalizeQuaternion(multiplyQuaternions(quaternionForAxis(turn[0], turn[1]), cubeOrientation));
    updateCubeRotation();
  };
}
bindCubeRotation(cubeStage, true);
bindCubeRotation(largeCubeStage);
bindCubeRotation(bldCubeStage);
const cubeDialog = $('cube-3d-dialog');
cubeStage.onclick = () => {
  if (performance.now() < suppressCubeClickUntil) return;
  cubeDialog.showModal();
  largeCubeStage.focus();
};
$('close-cube-3d-dialog').onclick = () => cubeDialog.close();

const newScramble = () => {
  const mode = cubeMode;
  const scr = scramble(mode);
  $('scr').textContent = scr;
  renderCubePreview(scr, mode);
  updatePreviewMode();
  $('bld-memo-button').hidden = mode !== '3x3 Blind';
};
$('mode').onchange = () => {
  if (state === 'hold' || state === 'ready' || state === 'run') {
    $('mode').value = cubeMode;
    return;
  }
  cubeMode = $('mode').value;
  newScramble();
};
$('preview-mode').onchange = () => updatePreviewMode();
function updatePreviewMode() {
  const is3d = $('preview-mode').value === '3d';
  $('cube-preview').hidden = !is3d;
  $('scramble-preview').hidden = is3d;
}

// ---------- Blind memo ----------
const BLD_SETTINGS_KEY = 'cube-bld-settings';
const SPEFFZ_FACE_ORDER = ['U', 'L', 'F', 'R', 'B', 'D'];
const SPEFFZ_CORNERS = [[0, 0], [0, 2], [2, 2], [2, 0]];
const SPEFFZ_EDGES = [[0, 1], [1, 2], [2, 1], [1, 0]];
const stickerRef = (face, row, col) => ({ face, row, col });
const refKey = ref => stickerKey(faceletPosition(ref.face, ref.row, ref.col, 3), faceNormals[ref.face]);
const refLetterKey = ref => refKey(ref);
const makeBldDefaults = () => ({
  method: 'op',
  scheme: 'speffz',
  top: 'U',
  front: 'F',
  edgeBuffer: stickerRef('D', 0, 1),
  edgeTarget: stickerRef('U', 0, 1),
  cornerBuffer: stickerRef('U', 2, 2),
  cornerTarget: stickerRef('U', 0, 0),
  edgeLetters: null,
  cornerLetters: null,
  manualPositions: false,
});
let bldSettings = makeBldDefaults();
let activeBldSetting = 'top';
let activeBldEditor = '3d', activeBldLetterKind = 'edge', selectedBldRef = null;
const bldLetterDrafts = { edge: null, corner: null };

function canonicalStickerRef(face, row, col) {
  const up = faceNormals[bldSettings.top], forward = faceNormals[bldSettings.front], right = cross(up, forward);
  const toWorld = vector => right.map((_, i) => right[i] * vector[0] + up[i] * vector[1] + forward[i] * vector[2]);
  const target = stickerKey(toWorld(faceletPosition(face, row, col, 3)), toWorld(faceNormals[face]));
  for (const physicalFace of Object.keys(faceNormals)) {
    for (let physicalRow = 0; physicalRow < 3; physicalRow++) for (let physicalCol = 0; physicalCol < 3; physicalCol++) {
      const ref = stickerRef(physicalFace, physicalRow, physicalCol);
      if (refKey(ref) === target) return ref;
    }
  }
  throw new Error(`Could not map Speffz ${face} sticker into the selected orientation`);
}

function validBldSettings(value) {
  const faces = Object.keys(faceNormals);
  const validRef = ref => ref && faces.includes(ref.face) &&
    Number.isInteger(ref.row) && ref.row >= 0 && ref.row < 3 &&
    Number.isInteger(ref.col) && ref.col >= 0 && ref.col < 3;
  return value && ['op', 'm2op', 'three-style', 'custom'].includes(value.method) &&
    ['speffz', 'custom'].includes(value.scheme) &&
    faces.includes(value.top) && faces.includes(value.front) &&
    dot(faceNormals[value.top], faceNormals[value.front]) === 0 &&
    validRef(value.edgeBuffer) && validRef(value.edgeTarget) &&
    validRef(value.cornerBuffer) && validRef(value.cornerTarget) &&
    stickerKind(value.edgeBuffer) === 'edge' && stickerKind(value.edgeTarget) === 'edge' &&
    stickerKind(value.cornerBuffer) === 'corner' && stickerKind(value.cornerTarget) === 'corner';
}

function loadBldSettings() {
  try {
    const saved = localStorage.getItem(BLD_SETTINGS_KEY);
    if (!saved) return;
    const parsed = JSON.parse(saved);
    const merged = { ...makeBldDefaults(), ...parsed };
    if (!Object.prototype.hasOwnProperty.call(parsed, 'manualPositions')) merged.manualPositions = true;
    if (!validBldSettings(merged)) throw new Error('Stored settings are invalid');
    bldSettings = merged;
    if (bldSettings.scheme === 'custom') {
      ensureCustomLetters();
      activeBldSetting = 'editEdge';
    }
  } catch (error) {
    console.error('Could not load BLD settings:', error);
    toast('Could not load BLD settings; using defaults.', 'bad');
  }
}

function saveBldSettings() {
  try {
    localStorage.setItem(BLD_SETTINGS_KEY, JSON.stringify(bldSettings));
  } catch (error) {
    console.error('Could not save BLD settings:', error);
    toast('Could not save BLD settings: ' + error.message, 'bad');
  }
}

function stickerKind(ref) {
  const zeros = faceletPosition(ref.face, ref.row, ref.col, 3).filter(n => n === 0).length;
  return zeros === 0 ? 'corner' : zeros === 1 ? 'edge' : 'center';
}

function imageSpeffzLabels(kind) {
  const canonicalLabels = new Map(), positions = kind === 'edge' ? SPEFFZ_EDGES : SPEFFZ_CORNERS;
  let letter = 0;
  for (const face of SPEFFZ_FACE_ORDER) {
    for (const [row, col] of positions) {
      canonicalLabels.set(stickerKey(faceletPosition(face, row, col, 3), faceNormals[face]), String.fromCharCode(65 + letter++));
    }
  }
  const up = faceNormals[bldSettings.top], forward = faceNormals[bldSettings.front], right = cross(up, forward);
  const toCanonical = vector => [dot(vector, right), dot(vector, up), dot(vector, forward)];
  const labels = new Map();
  for (const face of Object.keys(faceNormals)) {
    for (let row = 0; row < 3; row++) for (let col = 0; col < 3; col++) {
      const position = faceletPosition(face, row, col, 3), normal = faceNormals[face];
      const canonicalKey = stickerKey(toCanonical(position), toCanonical(normal));
      const label = canonicalLabels.get(canonicalKey);
      if (label) labels.set(stickerKey(position, normal), label);
    }
  }
  return labels;
}

function speffzLabels(kind) {
  const labels = imageSpeffzLabels(kind);
  if (bldSettings.scheme !== 'custom') return labels;
  const custom = bldSettings[kind === 'edge' ? 'edgeLetters' : 'cornerLetters'] || {};
  for (const key of labels.keys()) if (typeof custom[key] === 'string') labels.set(key, custom[key]);
  return labels;
}

function bldEditorLabels(kind) {
  const draft = bldLetterDrafts[kind];
  if (!draft) return speffzLabels(kind);
  return new Map(draft);
}

function startBldLetterDraft(kind) {
  if (!bldLetterDrafts[kind]) bldLetterDrafts[kind] = new Map(speffzLabels(kind));
}

function ensureCustomLetters() {
  for (const kind of ['edge', 'corner']) {
    const field = kind === 'edge' ? 'edgeLetters' : 'cornerLetters';
    const custom = bldSettings[field] || {};
    for (const [key, label] of imageSpeffzLabels(kind)) {
      if (typeof custom[key] !== 'string') custom[key] = label;
    }
    bldSettings[field] = custom;
  }
}

function updateBldMethodNote() {
  const notes = {
    op: 'Old Pochmann preset: DF edge buffer and your preferred UFR corner buffer, with editable suggested cycle-break stickers.',
    m2op: 'M2 + Old Pochmann preset: DF edge buffer and UBL corner buffer. You can change every buffer and target.',
    'three-style': '3-style starter preset: DF edge buffer and UFR corner buffer. 3-style buffers vary, so customize these to match your setup.',
    custom: 'Custom method keeps your current buffers and targets. Set them below to match your method.',
  };
  $('bld-method-note').textContent = notes[bldSettings.method] +
    (bldSettings.manualPositions ? ' Your buffers/targets have been customized.' : '');
}

function applyBldMethod(method) {
  bldSettings.method = method;
  const presets = {
    op: {
      edgeBuffer: canonicalStickerRef('D', 0, 1), edgeTarget: canonicalStickerRef('U', 0, 1),
      cornerBuffer: canonicalStickerRef('U', 2, 2), cornerTarget: canonicalStickerRef('U', 0, 0),
    },
    m2op: {
      edgeBuffer: canonicalStickerRef('D', 0, 1), edgeTarget: canonicalStickerRef('U', 0, 1),
      cornerBuffer: canonicalStickerRef('U', 0, 0), cornerTarget: canonicalStickerRef('U', 0, 2),
    },
    'three-style': {
      edgeBuffer: canonicalStickerRef('D', 0, 1), edgeTarget: canonicalStickerRef('U', 0, 1),
      cornerBuffer: canonicalStickerRef('U', 2, 2), cornerTarget: canonicalStickerRef('U', 0, 0),
    },
  };
  if (presets[method]) {
    Object.assign(bldSettings, presets[method]);
    bldSettings.manualPositions = false;
  } else {
    bldSettings.manualPositions = true;
  }
  saveBldSettings();
  renderBldCube();
}

function updateBldEditorUI() {
  const custom = bldSettings.scheme === 'custom';
  $('bld-method').value = bldSettings.method;
  $('bld-scheme').value = bldSettings.scheme;
  $('bld-editor-tabs').hidden = false;
  $('bld-letter-categories').hidden = !custom;
  $('bld-editor-3d').hidden = activeBldEditor !== '3d';
  $('bld-editor-2d').hidden = activeBldEditor !== '2d';
  $('bld-3d-letter-form').hidden = !custom || activeBldEditor !== '3d';
  $('bld-save-net-letters').hidden = !custom;
  $('bld-letter-help').hidden = !custom && activeBldEditor !== '2d';
  document.querySelectorAll('[data-bld-editor]').forEach(button =>
    button.classList.toggle('active', button.dataset.bldEditor === activeBldEditor));
  document.querySelectorAll('[data-bld-letter-kind]').forEach(button =>
    button.classList.toggle('active', button.dataset.bldLetterKind === activeBldLetterKind));
  const kind = activeBldLetterKind;
  const canEdit = custom && activeBldSetting === (kind === 'edge' ? 'editEdge' : 'editCorner') &&
    selectedBldRef && stickerKind(selectedBldRef) === kind;
  $('bld-letter-input').disabled = !canEdit;
  $('bld-save-letter').disabled = !canEdit;
  $('bld-letter-input').value = canEdit ? bldEditorLabels(kind).get(refKey(selectedBldRef)) || '' : '';
  $('bld-letter-help').textContent = !custom
    ? 'Viewing the default Speffz lettering. Choose My custom letters to edit it.'
    : activeBldEditor === '2d'
      ? 'Edit the letters, or drag one sticker onto another to swap them. Save changes when you are done.'
    : activeBldSetting === 'editEdge'
      ? 'Double-click an edge sticker, then drag it onto another edge to swap letters. Select one click to edit its letter.'
      : activeBldSetting === 'editCorner'
        ? 'Double-click a corner sticker, then drag it onto another corner to swap letters. Select one click to edit its letter.'
        : 'Choose Edit edges or Edit corners to assign custom letters.';
  updateBldMethodNote();
}

function renderBldNet() {
  const edgeLabels = bldEditorLabels('edge'), cornerLabels = bldEditorLabels('corner');
  const visibleKind = activeBldLetterKind;
  const showBothKinds = bldSettings.scheme !== 'custom';
  const editingNet = bldSettings.scheme === 'custom' && activeBldEditor === '2d' &&
    activeBldSetting === (visibleKind === 'edge' ? 'editEdge' : 'editCorner');
  $('bld-net').innerHTML = Object.keys(faceNormals).map(face =>
    `<div class="bld-net-face" data-face="${face}" aria-label="${face} face">${Array.from({ length: 9 }, (_, i) => {
      const row = Math.floor(i / 3), col = i % 3, ref = stickerRef(face, row, col), kind = stickerKind(ref);
      if (kind === 'center') return `<div class="bld-net-cell center" style="--sticker:${faceColors[face]}" data-face="${face}" data-row="${row}" data-col="${col}">${face}</div>`;
      const base = `class="bld-net-cell" style="--sticker:${faceColors[face]}" data-face="${face}" data-row="${row}" data-col="${col}" data-kind="${kind}"`;
      if (!showBothKinds && kind !== visibleKind) return `<div ${base}></div>`;
      const labels = kind === 'edge' ? edgeLabels : cornerLabels;
      const letter = labels.get(refKey(ref)) || '';
      const editing = editingNet && kind === visibleKind;
      const content = editing
        ? `<input class="bld-net-letter" type="text" maxlength="1" autocomplete="off" aria-label="${kind} sticker letter" value="${esc(letter)}" data-kind="${kind}" data-face="${face}" data-row="${row}" data-col="${col}">`
        : `<span>${esc(letter)}</span>`;
      return `<div ${base}${editing ? ' draggable="true" title="Drag onto another sticker to swap letters"' : ''}>${content}</div>`;
    }).join('')}</div>`
  ).join('');
}

function refLabel(ref, kind, edgeLabels = speffzLabels('edge'), cornerLabels = speffzLabels('corner')) {
  return (kind === 'edge' ? edgeLabels : cornerLabels).get(refKey(ref)) || '?';
}

function renderBldCube() {
  const edgeLabels = bldEditorLabels('edge'), cornerLabels = bldEditorLabels('corner');
  $('bld-top-label').textContent = bldSettings.top;
  $('bld-front-label').textContent = bldSettings.front;
  $('bld-edge-buffer-label').textContent = refLabel(bldSettings.edgeBuffer, 'edge', edgeLabels, cornerLabels);
  $('bld-edge-target-label').textContent = refLabel(bldSettings.edgeTarget, 'edge', edgeLabels, cornerLabels);
  $('bld-corner-buffer-label').textContent = refLabel(bldSettings.cornerBuffer, 'corner', edgeLabels, cornerLabels);
  $('bld-corner-target-label').textContent = refLabel(bldSettings.cornerTarget, 'corner', edgeLabels, cornerLabels);
  const markup = Object.keys(faceNormals).map(face =>
    `<div class="cube-face face-${face}">${Array.from({ length: 9 }, (_, i) => {
      const row = Math.floor(i / 3), col = i % 3, ref = stickerRef(face, row, col);
      const kind = stickerKind(ref), label = kind === 'center' ? face : refLabel(ref, kind, edgeLabels, cornerLabels);
      const selectedRef = ['edgeBuffer', 'edgeTarget', 'cornerBuffer', 'cornerTarget'].some(name =>
        refKey(ref) === refKey(bldSettings[name])) ||
        (selectedBldRef && refKey(ref) === refKey(selectedBldRef));
      return `<span class="cube-sticker bld-cube-sticker${selectedRef ? ' selected' : ''}" data-face="${face}" data-row="${row}" data-col="${col}" style="--sticker:${faceColors[face]}" role="button" tabindex="0" aria-label="${esc(label)} ${kind} sticker on ${face} face"><span class="bld-cube-letter">${esc(label)}</span></span>`;
    }).join('')}</div>`
  ).join('');
  const cube = $('bld-cube-object');
  cube.innerHTML = markup;
  cube.style.setProperty('--cube-size', '110px');
  cube.style.setProperty('--cube-half', '55px');
  cube.style.setProperty('--cube-order', '3');
  updateBldLetterRotation();
  document.querySelectorAll('[data-bld-setting]').forEach(button =>
    button.classList.toggle('active', button.dataset.bldSetting === activeBldSetting));
  const prompts = {
    top: 'Click the center sticker of the face you hold on top.',
    front: 'Click the center sticker of the face you hold in front.',
    edgeBuffer: 'Click the exact edge buffer sticker you use.',
    edgeTarget: 'Click the preferred edge sticker for cycle breaks.',
    cornerBuffer: 'Click the exact corner buffer sticker you use.',
    cornerTarget: 'Click the preferred corner sticker for cycle breaks.',
    editEdge: bldSettings.scheme === 'custom' && activeBldEditor === '2d'
      ? 'Edit the edge letters directly in the 2D net.'
      : 'Click an edge sticker to select it; double-click and drag it onto another edge to swap letters.',
    editCorner: bldSettings.scheme === 'custom' && activeBldEditor === '2d'
      ? 'Edit the corner letters directly in the 2D net.'
      : 'Click a corner sticker to select it; double-click and drag it onto another corner to swap letters.',
  };
  $('bld-setting-help').textContent = prompts[activeBldSetting];
  renderBldNet();
  updateBldEditorUI();
}

function generateBldLetters(scr, kind) {
  const labels = speffzLabels(kind);
  const stickerState = scrambleStickerState(scr, 3);
  const permutation = new Map(stickerState.map(sticker => [sticker.id, stickerKey(sticker.pos, sticker.normal)]));
  const locations = [...labels.keys()].sort((a, b) => labels.get(a).localeCompare(labels.get(b)));
  const pieceKey = location => location.split(':')[0];
  const buffer = refKey(bldSettings[kind === 'edge' ? 'edgeBuffer' : 'cornerBuffer']);
  const preferredTarget = refKey(bldSettings[kind === 'edge' ? 'edgeTarget' : 'cornerTarget']);
  const cycleFrom = start => {
    const cycle = [], seen = new Set();
    let current = start;
    while (!seen.has(current)) {
      seen.add(current);
      cycle.push(current);
      current = permutation.get(current);
    }
    return cycle;
  };
  const visitedPieces = new Set(), output = [];
  const bufferCycle = cycleFrom(buffer);
  if (bufferCycle.length > 1) {
    bufferCycle.forEach(location => visitedPieces.add(pieceKey(location)));
    output.push(bufferCycle.slice(1).map(location => labels.get(location)).join(' '));
  }
  for (const location of locations) {
    if (visitedPieces.has(pieceKey(location)) || permutation.get(location) === location) continue;
    let cycle = cycleFrom(location);
    const cyclePieces = new Set(cycle.map(pieceKey));
    if (cyclePieces.has(pieceKey(preferredTarget))) cycle = cycleFrom(preferredTarget);
    cycle.forEach(item => visitedPieces.add(pieceKey(item)));
    output.push(cycle.map(item => labels.get(item)).join(' '));
  }
  return output.join(' · ') || 'No targets';
}

function saveCustomStickerLetter(ref, kind, value) {
  if (!stageBldStickerLetter(ref, kind, value)) return false;
  return saveBldLetterDraft(kind);
}

function stageBldStickerLetter(ref, kind, value) {
  const letter = String(value).trim();
  if (letter && !/^[a-z]$/i.test(letter)) {
    toast('Use one letter for each sticker.', 'bad');
    renderBldCube();
    return false;
  }
  startBldLetterDraft(kind);
  bldLetterDrafts[kind].set(refLetterKey(ref), letter);
  return true;
}

function saveBldLetterDraft(kind) {
  const draft = bldLetterDrafts[kind];
  if (!draft) return false;
  const labels = imageSpeffzLabels(kind);
  const seen = new Map();
  for (const key of labels.keys()) {
    const letter = String(draft.get(key) || '').trim();
    if (!/^[a-z]$/i.test(letter)) {
      toast(`Every ${kind} sticker needs one letter before saving.`, 'bad');
      return false;
    }
    const normalized = letter.toLowerCase();
    if (seen.has(normalized)) {
      toast(`There is a problem: "${letter}" is repeated for ${kind}. Change one of the repeated letters before saving.`, 'bad');
      return false;
    }
    seen.set(normalized, key);
  }
  const field = kind === 'edge' ? 'edgeLetters' : 'cornerLetters';
  bldSettings[field] = Object.fromEntries([...labels.keys()].map(key => [key, draft.get(key)]));
  bldLetterDrafts[kind] = null;
  saveBldSettings();
  renderBldCube();
  toast(`${kind === 'edge' ? 'Edge' : 'Corner'} letters saved.`, 'good');
  return true;
}

function swapBldDraftLetters(firstRef, secondRef, kind, saveImmediately = false) {
  if (stickerKind(firstRef) !== kind || stickerKind(secondRef) !== kind ||
    refKey(firstRef) === refKey(secondRef)) return false;
  startBldLetterDraft(kind);
  const draft = bldLetterDrafts[kind];
  const firstKey = refLetterKey(firstRef), secondKey = refLetterKey(secondRef);
  const firstLetter = draft.get(firstKey), secondLetter = draft.get(secondKey);
  draft.set(firstKey, secondLetter);
  draft.set(secondKey, firstLetter);
  if (saveImmediately) return saveBldLetterDraft(kind);
  renderBldCube();
  return true;
}

function showBldMemo() {
  const scr = $('scr').textContent.trim();
  $('bld-memo-scramble').textContent = scr;
  $('bld-edge-letters').textContent = generateBldLetters(scr, 'edge');
  $('bld-corner-letters').textContent = generateBldLetters(scr, 'corner');
  $('bld-memo-dialog').showModal();
}

function selectBldSticker(ref) {
  if (activeBldSetting === 'editEdge' || activeBldSetting === 'editCorner') {
    const kind = activeBldSetting === 'editEdge' ? 'edge' : 'corner';
    if (bldSettings.scheme !== 'custom') return;
    if (stickerKind(ref) !== kind) {
      toast(`Choose a ${kind} sticker.`, 'bad');
      return;
    }
    selectedBldRef = ref;
    renderBldCube();
    return;
  }
  if (activeBldSetting === 'top' || activeBldSetting === 'front') {
    if (stickerKind(ref) !== 'center') {
      toast('Choose a face center for cube orientation.', 'bad');
      return;
    }
    const otherFace = bldSettings[activeBldSetting === 'top' ? 'front' : 'top'];
    if (dot(faceNormals[ref.face], faceNormals[otherFace]) !== 0) {
      toast('Top and front faces must be adjacent.', 'bad');
      return;
    }
    bldSettings[activeBldSetting] = ref.face;
    if (!bldSettings.manualPositions && bldSettings.method !== 'custom') {
      applyBldMethod(bldSettings.method);
      return;
    }
  } else {
    const expectedKind = activeBldSetting.startsWith('edge') ? 'edge' : 'corner';
    if (stickerKind(ref) !== expectedKind) {
      toast(`Choose a ${expectedKind} sticker.`, 'bad');
      return;
    }
    bldSettings[activeBldSetting] = ref;
    bldSettings.manualPositions = true;
  }
  saveBldSettings();
  renderBldCube();
}

document.querySelectorAll('[data-bld-setting]').forEach(button => {
  button.onclick = () => {
    activeBldSetting = button.dataset.bldSetting;
    if (activeBldSetting.startsWith('edge')) activeBldLetterKind = 'edge';
    if (activeBldSetting.startsWith('corner')) activeBldLetterKind = 'corner';
    renderBldCube();
  };
});
document.querySelectorAll('[data-bld-letter-kind]').forEach(button => {
  button.onclick = () => {
    activeBldLetterKind = button.dataset.bldLetterKind;
    activeBldSetting = activeBldLetterKind === 'edge' ? 'editEdge' : 'editCorner';
    selectedBldRef = null;
    renderBldCube();
  };
});
document.querySelectorAll('[data-bld-editor]').forEach(button => {
  button.onclick = () => {
    activeBldEditor = button.dataset.bldEditor;
    if (activeBldEditor === '2d' && bldSettings.scheme === 'custom') {
      activeBldSetting = activeBldLetterKind === 'edge' ? 'editEdge' : 'editCorner';
      selectedBldRef = null;
    }
    renderBldCube();
  };
});
$('bld-method').onchange = e => applyBldMethod(e.target.value);
$('bld-scheme').onchange = e => {
  bldSettings.scheme = e.target.value;
  if (bldSettings.scheme === 'custom') {
    ensureCustomLetters();
    activeBldSetting = activeBldLetterKind === 'edge' ? 'editEdge' : 'editCorner';
  } else if (activeBldSetting === 'editEdge' || activeBldSetting === 'editCorner') {
    activeBldSetting = 'top';
    activeBldEditor = '3d';
  }
  selectedBldRef = null;
  saveBldSettings();
  renderBldCube();
};
$('bld-save-letter').onclick = () => {
  if (selectedBldRef) saveCustomStickerLetter(selectedBldRef, activeBldLetterKind, $('bld-letter-input').value);
};
$('bld-letter-input').onkeydown = e => {
  if (e.key === 'Enter') {
    e.preventDefault();
    $('bld-save-letter').click();
  }
};
$('bld-net').onchange = e => {
  const input = e.target.closest('.bld-net-letter');
  if (!input) return;
  const ref = stickerRef(input.dataset.face, +input.dataset.row, +input.dataset.col);
  stageBldStickerLetter(ref, input.dataset.kind, input.value);
};
$('bld-net').oninput = e => {
  const input = e.target.closest('.bld-net-letter');
  if (!input) return;
  stageBldStickerLetter(stickerRef(input.dataset.face, +input.dataset.row, +input.dataset.col), input.dataset.kind, input.value);
};
$('bld-net').ondragstart = e => {
  const cell = e.target.closest('.bld-net-cell[draggable="true"]');
  if (!cell) return;
  e.dataTransfer.setData('text/plain', JSON.stringify({
    face: cell.dataset.face, row: +cell.dataset.row, col: +cell.dataset.col, kind: cell.dataset.kind,
  }));
  e.dataTransfer.effectAllowed = 'move';
};
$('bld-net').ondragover = e => {
  if (e.target.closest('.bld-net-cell[draggable="true"]')) e.preventDefault();
};
$('bld-net').ondrop = e => {
  const target = e.target.closest('.bld-net-cell[draggable="true"]');
  if (!target) return;
  e.preventDefault();
  let sourceData;
  try {
    sourceData = JSON.parse(e.dataTransfer.getData('text/plain') || 'null');
  } catch {
    return;
  }
  if (!sourceData || sourceData.kind !== target.dataset.kind) return;
  swapBldDraftLetters(
    stickerRef(sourceData.face, sourceData.row, sourceData.col),
    stickerRef(target.dataset.face, +target.dataset.row, +target.dataset.col),
    sourceData.kind
  );
};
$('bld-save-net-letters').onclick = () => saveBldLetterDraft(activeBldLetterKind);
$('bld-net').onclick = e => {
  if (e.target.closest('.bld-net-letter') || activeBldSetting === 'editEdge' || activeBldSetting === 'editCorner') return;
  const cell = e.target.closest('.bld-net-cell[data-face]');
  if (cell) selectBldSticker(stickerRef(cell.dataset.face, +cell.dataset.row, +cell.dataset.col));
};
$('bld-cube-stage').onclick = e => {
  if (performance.now() < suppressBldClickUntil) return;
  const sticker = e.target.closest('.bld-cube-sticker');
  if (sticker) selectBldSticker(stickerRef(sticker.dataset.face, +sticker.dataset.row, +sticker.dataset.col));
};
$('bld-cube-stage').addEventListener('keydown', e => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const sticker = e.target.closest('.bld-cube-sticker');
  if (!sticker) return;
  e.preventDefault();
  sticker.click();
});
$('bld-memo-button').onclick = showBldMemo;
$('close-bld-memo').onclick = () => $('bld-memo-dialog').close();

const previewDialog = $('scramble-dialog');
$('scramble-preview').onclick = () => {
  const source = $('scramble-figure'), enlarged = $('scramble-figure-large');
  enlarged.setAttribute('viewBox', source.getAttribute('viewBox'));
  enlarged.setAttribute('aria-label', source.getAttribute('aria-label'));
  enlarged.innerHTML = source.innerHTML;
  previewDialog.showModal();
};
$('close-scramble-dialog').onclick = () => previewDialog.close();

// Session-filtered view of solves
const view = () => $('ses').value === 'All' ? solves : solves.filter(x => x.s === $('ses').value);

function summary(list) {
  const ok = list.map(val).filter(isFinite);
  return {
    solves: String(list.length),
    best: ok.length ? fmt(Math.min(...ok)) : '-',
    mean: ok.length ? fmt(mean(ok)) : '-',
    ao5: list.length < 5 ? '-' : fmt(aoOf(list.slice(-5))),
    ao12: list.length < 12 ? '-' : fmt(aoOf(list.slice(-12))),
  };
}

// ---------- Timer ----------
let state = 'idle', start, arm, raf;
const show = c => $('time').className = c;

function down() {
  if (state === 'run') {
    cancelAnimationFrame(raf);
    $('pad').classList.remove('is-running');
    const t = Math.round(performance.now() - start);
    const mode = cubeMode;
    solves.push({ t, p: 0, d: Date.now(), sc: $('scr').textContent, s: $('ses').value === 'All' ? mode : $('ses').value, mode });
    $('time').textContent = fmt(t);
    newScramble();
    state = 'stopped';
    save(); render();
  } else if (state === 'idle') {
    state = 'hold'; show('hold');
    arm = setTimeout(() => { state = 'ready'; show('ready'); $('time').textContent = '0.00' }, 300);
  }
}

function up() {
  clearTimeout(arm);
  show('');
  if (state === 'ready') { state = 'run'; start = performance.now(); $('pad').classList.add('is-running'); tick() }
  else if (state !== 'run') state = 'idle';
}

function tick() {
  $('time').textContent = fmt(performance.now() - start);
  raf = requestAnimationFrame(tick);
}

const blocked = e => e.target.closest?.('input, select, textarea, button, dialog') || document.querySelector('dialog[open]');

addEventListener('keydown', e => {
  if (e.code === 'Space' && $('timer-actions').contains(e.target)) return;
  if (blocked(e)) return;
  if (state === 'run' || e.code === 'Space') { e.preventDefault(); if (!e.repeat) down() }
});
addEventListener('keyup', e => {
  if ($('timer-actions').contains(e.target) || blocked(e)) return;
  if (e.code === 'Space' || state === 'stopped') { e.preventDefault(); up() }
});

const pad = $('pad');
pad.onpointerdown = down;
pad.onpointerup = pad.onpointercancel = up;

// Circular options wheel: stop pointer events from starting the timer
const actions = $('timer-actions'), menu = $('solve-actions'), toggle = $('actions-toggle');
for (const ev of ['pointerdown', 'pointerup', 'pointercancel']) {
  actions.addEventListener(ev, e => e.stopPropagation());
}
const closeActions = () => {
  actions.classList.remove('open');
  menu.hidden = true;
  toggle.setAttribute('aria-expanded', 'false');
};
toggle.onclick = () => {
  const open = menu.hidden;
  menu.hidden = !open;
  actions.classList.toggle('open', open);
  toggle.setAttribute('aria-expanded', String(open));
};
$('okay').onclick = closeActions;
menu.addEventListener('keydown', e => {
  const w = e.target.closest('.wedge');
  if (!w) return;
  if (e.key === 'Enter') { e.preventDefault(); w.click() }
  else if (e.key === ' ') e.preventDefault();
});
menu.addEventListener('keyup', e => {
  if (e.key === ' ') e.target.closest('.wedge')?.click();
});

// ---------- Editing solves ----------
function edit(fn, msg) {
  const x = view().at(-1);
  if (!x) return;
  fn(x);
  save(); render();
  if (msg) toast(msg);
}
function removeSolve(x) {
  solves.splice(solves.indexOf(x), 1);
  if (selected === x) selected = null;
  save(); render();
  toast('Solve deleted');
}
$('plus').onclick = () => edit(x => x.p = x.p === 2000 ? 0 : 2000, 'Toggled +2');
$('dnf').onclick = () => edit(x => x.p = x.p < 0 ? 0 : -1, 'Toggled DNF');
$('del').onclick = () => { const x = view().at(-1); if (x && confirm('Delete the last solve?')) removeSolve(x) };
$('new-scr').onclick = () => { if (state === 'idle' || state === 'stopped') newScramble() };

// ---------- Navigation ----------
const is = name => $('view-' + name).classList.contains('active');

function go(name) {
  document.querySelectorAll('.tab').forEach(t => {
    const on = t.dataset.view === name;
    t.classList.toggle('active', on);
    t.setAttribute('aria-selected', String(on));
  });
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + name));
  try { history.replaceState(null, '', '#' + name) } catch { }
  render();
  window.scrollTo({ top: 0 });
}

$('open-import').onclick = openImport;
$('open-import-2').onclick = openImport;

document.querySelector('.tabs').onclick = e => { const b = e.target.closest('.tab'); if (b) go(b.dataset.view) };

// Any element with data-metric jumps to the stats view showing that metric
document.addEventListener('click', e => {
  const m = e.target.closest('[data-metric]');
  if (!m) return;
  metric = m.dataset.metric;
  go('stats');
});

$('period-seg').onclick = e => {
  const b = e.target.closest('[data-period]');
  if (!b) return;
  period = b.dataset.period;
  render();
};

$('pen-filter').onclick = e => {
  const b = e.target.closest('[data-pen]');
  if (!b) return;
  penFilter = b.dataset.pen;
  renderSolves();
};

$('filter-chip').onclick = e => {
  if (!e.target.closest('button')) return;
  filter = null;
  renderSolves();
};

$('ses').onchange = e => { selected = null; render(); e.target.blur() };

// ---------- Solves list ----------
$('rows').onclick = e => {
  const tr = e.target.closest('tr[data-i]');
  if (!tr) return;
  selected = solves[+tr.dataset.i];
  renderSolves();
};

function renderSolves() {
  const session = view();
  const numbered = session
    .map((x, i) => ({ x, n: i + 1 }))
    .filter(({ x }) => (!filter || filter.test(x)) &&
      (penFilter === 'all' || (penFilter === 'plus' && x.p === 2000) || (penFilter === 'dnf' && x.p < 0)))
    .reverse();

  $('rows').innerHTML = numbered.length ? numbered.map(({ x, n }) => `
      <tr data-i="${solves.indexOf(x)}" class="${x === selected ? 'sel' : ''}">
        <td class="num">${n}</td>
        <td class="time-cell">${timeText(x)}</td>
        <td>${fmtDate(x.d)}</td>
        <td class="scramble-cell">${esc(x.sc)}</td>
        <td>${esc(x.mode || '3x3')}</td>
        <td>${esc(x.s)}</td>
      </tr>`).join('')
    : '<tr><td colspan="6" class="empty">No solves match.</td></tr>';

  $('count').textContent = `${numbered.length} of ${session.length} solves`;
  $('filter-chip').hidden = !filter;
  $('filter-chip').innerHTML = filter ? `<span>${esc(filter.label)}</span><button aria-label="Clear filter">✕</button>` : '';
  document.querySelectorAll('#pen-filter button').forEach(b => b.classList.toggle('active', b.dataset.pen === penFilter));
  renderDetail();
}

function renderDetail() {
  const d = $('detail');
  if (!selected || !solves.includes(selected)) {
    selected = null;
    d.hidden = true;
    d.innerHTML = '';
    return;
  }
  const x = selected;
  d.hidden = false;
  d.innerHTML = `
    <div>
      <div class="big">${x.p < 0 ? 'DNF' : fmt(val(x)) + (x.p === 2000 ? '+' : '')}</div>
      <div class="meta">${x.p < 0 ? 'Raw ' + fmt(x.t) + ' · ' : ''}${esc(x.mode || '3x3')} · ${esc(x.s)} · ${fmtDate(x.d)}</div>
      <div class="scramble">${esc(x.sc) || 'No scramble recorded'}</div>
    </div>
    <div class="row">
      <button data-act="plus">${x.p === 2000 ? 'Remove +2' : '+2'}</button>
      <button data-act="dnf">${x.p < 0 ? 'Undo DNF' : 'DNF'}</button>
      <button data-act="del">Delete</button>
      <button data-act="close">Close</button>
    </div>`;
}

$('detail').onclick = e => {
  const act = e.target.closest('[data-act]')?.dataset.act;
  const x = selected;
  if (!act || !x) return;
  if (act === 'plus') { x.p = x.p === 2000 ? 0 : 2000; save(); render() }
  if (act === 'dnf') { x.p = x.p < 0 ? 0 : -1; save(); render() }
  if (act === 'del' && confirm('Delete this solve?')) removeSolve(x);
  if (act === 'close') { selected = null; renderSolves() }
};

// ---------- Import ----------
function parseTime(v) {
  let s = String(v ?? '').trim();
  const p = /DNF/i.test(s) ? -1 : /\+$/.test(s) ? 2000 : 0;
  s = s.replace(/DNF|[()+\s]/gi, '');
  if (!/^(\d+:){0,2}\d+([.,]\d+)?$/.test(s)) return null;
  let t = Math.round(s.replace(',', '.').split(':').reduce((a, b) => a * 60 + +b, 0) * 1000);
  if (p === 2000) t -= 2000; // exported "14.34+" already includes the penalty
  return t > 0 ? { t, p } : null;
}
function parseDate(v) {
  if (v instanceof Date) return +v;
  const s = String(v ?? '').trim();
  if (/^\d{9,11}(\.\d+)?$/.test(s)) return Math.round(s * 1000); // unix seconds
  if (/^\d{12,14}$/.test(s)) return +s; // unix milliseconds
  return Date.parse(s.replace(/^(\d{4}-\d\d-\d\d) /, '$1T')) || 0;
}
const us = k => { const [y, m, d] = k.split('-'); return d ? `${m}/${d}/${y}` : `${m}/${y}` };

function fromCsTimer(o) {
  let names = {};
  try { names = JSON.parse(o.properties.sessionData) } catch { }
  return Object.keys(o).filter(k => /^session\d+$/.test(k)).flatMap(k => {
    const list = typeof o[k] === 'string' ? JSON.parse(o[k]) : o[k];
    const n = String(names[k.slice(7)]?.name ?? k);
    return list.map(([[p, t], sc, , d]) => ({ t, p, d: (d || 0) * 1000, sc, s: n }));
  });
}
function fromRows(rows) {
  const head = (rows[0] || []).map(h => String(h).trim().toLowerCase());
  const find = re => head.findIndex(h => re.test(h));
  const ti = find(/^(time(?!stamp)|solve)/), di = find(/date|timestamp/), si = find(/scramble/), se = find(/session|puzzle|event/), pi = find(/^penalty/);
  return (ti < 0 ? rows : rows.slice(1)).flatMap(r => {
    // no header: take the first cell that looks like a decimal time
    const raw = ti < 0 ? r.find(c => /\d[.,]\d/.test(c) && parseTime(c)) : r[ti];
    const x = parseTime(raw);
    if (!x) return [];
    if (pi >= 0 && r[pi] !== '') x.p = +r[pi];
    return [{ ...x, d: di < 0 ? 0 : parseDate(r[di]), sc: si < 0 ? '' : r[si], s: se < 0 ? 'Imported' : String(r[se]) }];
  });
}
async function read(file) {
  if (/\.(xlsx|xls|ods)$/i.test(file.name)) {
    const wb = XLSX.read(await file.arrayBuffer(), { cellDates: true });
    return wb.SheetNames.flatMap(n => fromRows(XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: '' })));
  }
  const text = (await file.text()).replace(/^\uFEFF/, '').trim();
  if (/^[{[]/.test(text)) {
    const o = JSON.parse(text);
    return Array.isArray(o) ? o.filter(x => x.t > 0) : o.solves || fromCsTimer(o);
  }
  const first = text.split('\n')[0];
  const sep = ['\t', ';', ','].find(c => first.includes(c));
  return fromRows(text.split(/\r?\n/).map(l => sep ? l.split(sep).map(c => c.trim().replace(/^"|"$/g, '')) : [l]));
}

const dlg = $('import-dialog');
const zone = $('drop');
function openImport() {
  $('import-report').innerHTML = '';
  dlg.showModal();
}
dlg.querySelectorAll('[data-close]').forEach(b => b.onclick = () => dlg.close());
['dragenter', 'dragover'].forEach(ev => zone.addEventListener(ev, e => { e.preventDefault(); zone.classList.add('over') }));
['dragleave', 'drop'].forEach(ev => zone.addEventListener(ev, e => { e.preventDefault(); zone.classList.remove('over') }));
zone.addEventListener('drop', e => importFiles(e.dataTransfer.files));
$('file').onchange = e => importFiles(e.target.files);

async function importFiles(files) {
  const list = [...files];
  $('file').value = '';
  const report = $('import-report');
  report.innerHTML = '';
  const add = text => { const li = document.createElement('li'); li.textContent = text; report.append(li) };
  const key = x => [Math.floor(x.d / 1000), x.t, x.sc, x.s].join('|');
  const have = new Set(solves.map(key));

  for (const f of list) {
    try {
      const found = await read(f);
      // skip solves already stored; undated ones without a scramble are always kept
      const fresh = found.filter(x => !(x.d || x.sc) || !have.has(key(x)));
      fresh.forEach(x => have.add(key(x)));
      solves.push(...fresh.map(x => ({ ...x, f: x.f || f.name })));
      add(found.length ? `${f.name}: added ${fresh.length} of ${found.length}` : `${f.name}: no solve times found`);
    } catch {
      add(`${f.name}: could not read this file`);
    }
  }
  solves.sort((a, b) => a.d - b.d);
  save(); sessions(); render();
  if (list.length) toast('Import finished');
}

function renderFiles() {
  const counts = {};
  solves.forEach(x => { if (x.f) counts[x.f] = (counts[x.f] || 0) + 1 });
  const names = Object.keys(counts);
  $('files-list').innerHTML = names.length
    ? names.map(n => `
        <div class="files-row">
          <div><strong>${esc(n)}</strong><div class="hint">${counts[n]} solves</div></div>
          <button class="small" data-rm="${esc(n)}">Remove</button>
        </div>`).join('')
    : '<p class="empty">No imported files yet. Use Bring my solves to add some.</p>';
}
$('files-list').onclick = e => {
  const name = e.target.closest('[data-rm]')?.dataset.rm;
  if (!name || !confirm(`Remove ${name} and all solves imported from it?`)) return;
  solves = solves.filter(x => x.f !== name);
  selected = null;
  save(); sessions(); render();
  toast(`Removed ${name}`);
};

// ---------- Export ----------
async function download(name, text) {
  if (window.showSaveFilePicker) {
    try {
      const w = await (await showSaveFilePicker({ suggestedName: name })).createWritable();
      await w.write(text);
      await w.close();
    } catch (e) { if (e.name !== 'AbortError') toast('Could not save the file.', 'bad') }
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text]));
  a.download = name;
  a.click();
}
$('json').onclick = () => download('solves.json', JSON.stringify({ solves }));
$('csv').onclick = () => download('solves.csv', ['Time;Penalty;Date;Scramble;Session',
  ...solves.map(x => [
    fmt(x.t + (x.p === 2000 ? 2000 : 0)) + (x.p === 2000 ? '+' : ''),
    x.p,
    x.d ? new Date(x.d).toLocaleString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }) : '',
    x.sc,
    x.s,
  ].join(';'))].join('\n'));

// ---------- Charts ----------
const day = d => d.toLocaleDateString('en-CA');
const weekStart = d => { const m = new Date(d); m.setDate(m.getDate() - (m.getDay() + 6) % 7); return day(m) };
function group(list, keyFn) {
  const g = {};
  for (const x of list) if (x.d && x.p >= 0) (g[keyFn(new Date(x.d))] ??= []).push(val(x));
  return Object.entries(g).sort();
}

function draw(id, type, labels, datasets, options = {}) {
  if (!window.Chart) return;
  charts[id]?.destroy();
  Chart.defaults.color = css('--fg');
  Chart.defaults.borderColor = css('--grid');
  const { plugins = {}, ...rest } = options;
  charts[id] = new Chart($(id), {
    type,
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 200 },
      interaction: { mode: 'nearest', intersect: false },
      ...rest,
      plugins: {
        legend: { display: datasets.length > 1 || type === 'doughnut', labels: { color: css('--fg') } },
        ...plugins,
      },
    },
  });
  $(id).style.cursor = options.onClick ? 'pointer' : 'default';
}

function renderTrend(list) {
  const vals = list.map(val);
  const chart = css('--chart');
  let data, label;
  if (metric === 'solves') {
    data = vals.map(sec);
    label = 'Solve time (s)';
  } else if (metric === 'best') {
    let b = Infinity;
    data = vals.map(v => { b = Math.min(b, v); return sec(b) });
    label = 'Best so far (s)';
  } else if (metric === 'mean') {
    let sum = 0, n = 0;
    data = vals.map(v => { if (isFinite(v)) { sum += v; n++ } return n ? sec(sum / n) : null });
    label = 'Mean so far (s)';
  } else {
    const n = metric === 'ao5' ? 5 : 12;
    data = vals.map((_, i) => i >= n - 1 ? sec(aoOf(list.slice(i - n + 1, i + 1))) : null);
    label = `Ao${n} (s)`;
  }

  $('trend-title').textContent = { solves: 'Solve times', best: 'Running best', mean: 'Running mean', ao5: 'Rolling Ao5', ao12: 'Rolling Ao12' }[metric];

  draw('trend', 'line', list.map((_, i) => i + 1), [{
    label, data,
    borderColor: chart, backgroundColor: chart,
    pointRadius: metric === 'solves' ? 2.5 : 0,
    pointHoverRadius: 6,
    borderWidth: 2, tension: 0.2, spanGaps: true,
  }], {
    scales: {
      x: { title: { display: true, text: 'Solve #' } },
      y: { title: { display: true, text: 'Seconds' } },
    },
    plugins: { legend: { display: false } },
    onClick: (e, els) => {
      const i = els[0]?.index;
      if (i == null) return;
      filter = null;
      penFilter = 'all';
      selected = list[i];
      go('solves');
    },
  });
}

function renderPeriods(list) {
  const keyFn = { daily: day, weekly: weekStart, monthly: d => day(d).slice(0, 7) }[period];
  const groups = group(list, keyFn);
  const labels = groups.map(([k]) => (period === 'weekly' ? 'Week of ' : '') + us(k));

  draw('periods', 'bar', labels, [{
    label: 'Average (s)',
    data: groups.map(([, a]) => sec(mean(a))),
    backgroundColor: css('--chart'),
    borderRadius: 6,
    maxBarThickness: 40,
  }], {
    plugins: {
      legend: { display: false },
      tooltip: { callbacks: { afterLabel: c => `${groups[c.dataIndex][1].length} solves` } },
    },
    onClick: (e, els) => {
      const i = els[0]?.index;
      if (i == null) return;
      const key = groups[i][0];
      filter = { label: labels[i], test: x => !!x.d && keyFn(new Date(x.d)) === key };
      penFilter = 'all';
      selected = null;
      go('solves');
    },
  });
}

const bucketOf = v => {
  const s = v / 1000;
  for (let i = 0; i < BUCKETS.length; i++) if (s >= EDGES[i] && s < EDGES[i + 1]) return i;
  return -1;
};

function renderDist(list) {
  const ok = list.map(val).filter(isFinite);
  const counts = BUCKETS.map((_, i) => ok.filter(v => bucketOf(v) === i).length);
  draw('dist', 'doughnut', BUCKETS, [{
    data: counts,
    backgroundColor: ['#f7f9ff', '#d8e4ff', '#b7cdfa', '#82aaff', '#5b8cff', '#3b6fd6'],
    borderColor: css('--pad-2'),
    borderWidth: 3,
  }], {
    cutout: '60%',
    plugins: { legend: { position: 'right' } },
    onClick: (e, els) => {
      const i = els[0]?.index;
      if (i == null) return;
      filter = { label: `Time ${BUCKETS[i]}`, test: x => { const v = val(x); return isFinite(v) && bucketOf(v) === i } };
      penFilter = 'all';
      selected = null;
      go('solves');
    },
  });
}

function renderStats() {
  const list = view();
  document.querySelectorAll('.card').forEach(c => c.classList.toggle('active', c.dataset.metric === metric));
  document.querySelectorAll('#period-seg button').forEach(b => b.classList.toggle('active', b.dataset.period === period));
  renderTrend(list);
  renderPeriods(list);
  renderDist(list);
}

// ---------- Sessions ----------
function sessions() {
  const cur = $('ses').value || 'All';
  const names = [...new Set(['All', '2x2', '3x3', '3x3 Blind', '3x3 OH', '4x4', ...solves.map(x => x.s).filter(Boolean)])];
  $('ses').replaceChildren(...names.map(n => new Option(n)));
  $('ses').value = names.includes(cur) ? cur : 'All';
}

// ---------- Master render ----------
function render() {
  const list = view(), S = summary(list);
  document.querySelectorAll('[data-stat]').forEach(el => { el.textContent = S[el.dataset.stat] });

  const last = list.at(-1);
  if (state === 'idle' || state === 'stopped') $('time').textContent = last ? fmt(val(last)) : '0.00';
  $('last-note').textContent = last
    ? last.p < 0 ? 'DNF' : last.p === 2000 ? '+2' : ''
    : '';

  if (is('stats')) renderStats();
  if (is('solves')) renderSolves();
  renderFiles();
}

// ---------- Init ----------
addEventListener('click', e => e.target.closest?.('button')?.blur()); // keeps Space from re-pressing a focused button

let savedTheme = 'light';
try { savedTheme = localStorage.getItem('cube-theme') || 'light' } catch { }
setTheme(savedTheme, false);

loadBldSettings();
renderBldCube();
newScramble();
sessions();
setSync('loading');
const startView = location.hash.slice(1);
go(['timer', 'stats', 'solves', 'data', 'settings'].includes(startView) ? startView : 'timer');

fetch('/solves')
  .then(async r => {
    if (!r.ok) throw new Error(`HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return r.json();
  })
  .then(data => {
    solves = [...data, ...solves];
    loaded = true;
    sessions();
    render();
    setSync('saved');
  })
  .catch(err => {
    console.error('Load failed:', err);
    setSync('error');
    toast('Could not load the database: ' + err.message, 'bad');
  });