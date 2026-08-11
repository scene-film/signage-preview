import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// ---------- 基本セットアップ ----------
const viewport = document.getElementById('viewport');

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
viewport.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x14171d);
scene.fog = new THREE.Fog(0x14171d, 30, 90);

const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 2000);
camera.position.set(6, 2.2, 9);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.maxPolarAngle = Math.PI * 0.52;
controls.minDistance = 1;
controls.maxDistance = 60;

scene.add(new THREE.AmbientLight(0xffffff, 0.7));
const dirLight = new THREE.DirectionalLight(0xffffff, 1.2);
dirLight.position.set(5, 10, 7);
scene.add(dirLight);

// 床・グリッド
const envGroup = new THREE.Group();
const floor = new THREE.Mesh(
  new THREE.CircleGeometry(45, 64),
  new THREE.MeshStandardMaterial({ color: 0x1a1e26, roughness: 0.95 })
);
floor.rotation.x = -Math.PI / 2;
envGroup.add(floor);
const grid = new THREE.GridHelper(90, 90, 0x2c3340, 0x232833);
grid.position.y = 0.001;
envGroup.add(grid);
scene.add(envGroup);

// 人物スケール（身長1.7m の簡易フィギュア）
const humanGroup = new THREE.Group();
{
  const mat = new THREE.MeshStandardMaterial({ color: 0x8b93a5, roughness: 0.8 });
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 1.05, 6, 14), mat);
  body.position.y = 0.16 + 1.05 / 2 + 0.12;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.11, 16, 12), mat);
  head.position.y = 1.7 - 0.11;
  humanGroup.add(body, head);
  humanGroup.position.set(2.8, 0, 2.2);
}
scene.add(humanGroup);

// ---------- サイネージ形状 ----------
const signGroup = new THREE.Group();
scene.add(signGroup);

const params = {
  preset: 'u-out',
  unit: 'mm',      // 'mm' | 'px'
  pitch: 10,       // px入力時のピクセルピッチ (mm/px)
  wCenter: 4000,
  wLeft: 1000,
  wRight: 1000,
  angleL: 90,      // 折れ角度: ＋=奥へ / −=手前へ / 0=平面
  angleR: 90,
  height: 800,
  elevation: 2500, // 常にmm
};

// 寸法値を mm に換算（px入力時はピッチを掛ける）
function toMm(v) {
  return params.unit === 'px' ? v * params.pitch : v;
}

// URLクエリから形状を復元（リンク共有用）
const URL_KEYS = {
  preset: 'p', unit: 'u', pitch: 'pp',
  wCenter: 'wc', wLeft: 'wl', wRight: 'wr',
  angleL: 'al', angleR: 'ar',
  height: 'h', elevation: 'e',
};
{
  const q = new URLSearchParams(location.search);
  if (['u-out', 'u-in', 'l-out', 'flat'].includes(q.get('p'))) params.preset = q.get('p');
  if (['mm', 'px'].includes(q.get('u'))) params.unit = q.get('u');
  const pp = parseFloat(q.get('pp'));
  if (pp > 0) params.pitch = pp;
  for (const key of ['wCenter', 'height']) {
    const v = parseFloat(q.get(URL_KEYS[key]));
    if (v > 0) params[key] = v;
  }
  for (const key of ['wLeft', 'wRight', 'elevation']) {
    const v = parseFloat(q.get(URL_KEYS[key]));
    if (v >= 0) params[key] = v;
  }
  for (const key of ['angleL', 'angleR']) {
    const v = parseFloat(q.get(URL_KEYS[key]));
    if (Number.isFinite(v)) params[key] = Math.max(-170, Math.min(170, v));
  }
}

function syncUrl() {
  const q = new URLSearchParams();
  for (const [key, short] of Object.entries(URL_KEYS)) q.set(short, params[key]);
  history.replaceState(null, '', '?' + q.toString());
}

// 展開順（左袖→正面→右袖）の頂点列と面名を返す（単位: m）
// 折れ角度: 0°=平面のまま延長、＋=奥(-Z)へ折れる、−=手前(+Z)へ折れる
function buildShape() {
  const m = v => toMm(v) / 1000;
  const wc = m(params.wCenter);
  const wl = m(params.wLeft);
  const wr = m(params.wRight);
  const aL = THREE.MathUtils.degToRad(params.angleL);
  const aR = THREE.MathUtils.degToRad(params.angleR);
  const cL = { x: -wc / 2, z: 0 };
  const cR = { x: wc / 2, z: 0 };
  const points = [];
  const names = [];
  if (wl > 0) {
    points.push({ x: cL.x - wl * Math.cos(aL), z: -wl * Math.sin(aL) });
    names.push('左袖');
  }
  points.push(cL, cR);
  names.push('正面');
  if (wr > 0) {
    points.push({ x: cR.x + wr * Math.cos(aR), z: -wr * Math.sin(aR) });
    names.push('右袖');
  }
  return { points, names };
}

// 各セグメント（面）の情報: 長さ・累積 u 範囲
function segmentInfo(points) {
  const segs = [];
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const dx = points[i + 1].x - points[i].x;
    const dz = points[i + 1].z - points[i].z;
    const len = Math.hypot(dx, dz);
    segs.push({ p0: points[i], p1: points[i + 1], len });
    total += len;
  }
  let acc = 0;
  for (const s of segs) {
    s.u0 = acc / total;
    acc += s.len;
    s.u1 = acc / total;
  }
  return { segs, total };
}

// 頂点列から帯状ジオメトリを生成（u: 展開方向, v: 縦）
function buildStripGeometry(points, h, y0) {
  const { segs } = segmentInfo(points);
  const positions = [];
  const uvs = [];
  const indices = [];
  segs.forEach((s, i) => {
    const base = i * 4;
    positions.push(
      s.p0.x, y0, s.p0.z,
      s.p1.x, y0, s.p1.z,
      s.p1.x, y0 + h, s.p1.z,
      s.p0.x, y0 + h, s.p0.z,
    );
    uvs.push(s.u0, 0, s.u1, 0, s.u1, 1, s.u0, 1);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// fog: false — 画面はLED発光体なので、距離やサイズによらず輝度一定で表示する
let screenMaterial = new THREE.MeshBasicMaterial({
  color: 0xffffff,
  side: THREE.FrontSide,
  fog: false,
});
const backMaterial = new THREE.MeshStandardMaterial({
  color: 0x22262e,
  roughness: 0.6,
  metalness: 0.3,
  side: THREE.BackSide,
});

function rebuildSign() {
  signGroup.clear();
  const { points } = buildShape();
  const h = toMm(params.height) / 1000;
  const y0 = params.elevation / 1000;

  const geo = buildStripGeometry(points, h, y0);
  signGroup.add(new THREE.Mesh(geo, screenMaterial));
  signGroup.add(new THREE.Mesh(geo.clone(), backMaterial));

  // 枠（筐体のフチ）
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(geo, 1),
    new THREE.LineBasicMaterial({ color: 0x555c6b })
  );
  signGroup.add(edges);

  // カメラターゲットをサインの中心へ
  controls.target.set(0, y0 + h / 2, 0);

  // 大型サイネージでも環境のフォグが被らないよう、サイズに応じて遠ざける
  const b = signBounds();
  const span = Math.max(b.spanX, b.spanZ, b.h, b.y0);
  scene.fog.near = Math.max(30, span * 6);
  scene.fog.far = Math.max(90, span * 15);
  controls.maxDistance = Math.max(60, span * 10);

  updateInfo();
  updateStripOverlay();
  syncUrl();
}

// ---------- テクスチャ（動画 / テストパターン） ----------
const video = document.createElement('video');
video.muted = true;
video.loop = true;
video.playsInline = true;

let videoTexture = null;
let testMode = true; // 起動時はテストパターン
let videoName = '';

const testCanvas = document.createElement('canvas');
const testCtx = testCanvas.getContext('2d');

function unfoldedAspect() {
  const { total } = segmentInfo(buildShape().points);
  return total / (toMm(params.height) / 1000);
}

// 長さ(m)を入力単位系での表示文字列に
function lenLabel(lenM) {
  if (params.unit === 'px') return `${Math.round(lenM * 1000 / params.pitch)}px`;
  return `${Math.round(lenM * 1000)}mm`;
}

function drawTestPattern(t) {
  const aspect = unfoldedAspect();
  const W = 1600;
  const H = Math.max(64, Math.round(W / aspect));
  if (testCanvas.width !== W || testCanvas.height !== H) {
    testCanvas.width = W;
    testCanvas.height = H;
  }
  const ctx = testCtx;

  // 背景グラデーション
  const g = ctx.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0, '#12356b');
  g.addColorStop(0.5, '#0e6b4f');
  g.addColorStop(1, '#6b2144');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  // 動く斜めストライプ（コーナーで映像が連続しているか確認用）
  ctx.save();
  ctx.globalAlpha = 0.25;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = H * 0.08;
  const period = H * 1.6;
  const offset = (t * 60) % period;
  for (let x = -H * 2 + offset; x < W + H; x += period) {
    ctx.beginPath();
    ctx.moveTo(x, H * 1.2);
    ctx.lineTo(x + H * 1.2, -H * 0.2);
    ctx.stroke();
  }
  ctx.restore();

  // 面の境界と名前
  const { points, names } = buildShape();
  const { segs } = segmentInfo(points);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  segs.forEach((s, i) => {
    const x0 = s.u0 * W;
    const x1 = s.u1 * W;
    if (i > 0) {
      ctx.strokeStyle = 'rgba(255,70,70,0.95)';
      ctx.lineWidth = 3;
      ctx.setLineDash([10, 8]);
      ctx.beginPath();
      ctx.moveTo(x0, 0);
      ctx.lineTo(x0, H);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.font = `700 ${Math.round(H * 0.28)}px sans-serif`;
    ctx.fillText(names[i], (x0 + x1) / 2, H * 0.42);
    ctx.font = `400 ${Math.round(H * 0.14)}px sans-serif`;
    ctx.fillText(lenLabel(s.len), (x0 + x1) / 2, H * 0.7);
  });

  // 外周枠
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, W - 4, H - 4);
}

let testTexture = new THREE.CanvasTexture(testCanvas);
testTexture.colorSpace = THREE.SRGBColorSpace;

function useTestPattern() {
  testMode = true;
  screenMaterial.map = testTexture;
  screenMaterial.needsUpdate = true;
  updateInfo();
}

function useVideo(file) {
  const url = URL.createObjectURL(file);
  videoName = file.name;
  video.src = url;
  video.play().catch(() => {});
  if (videoTexture) videoTexture.dispose();
  videoTexture = new THREE.VideoTexture(video);
  videoTexture.colorSpace = THREE.SRGBColorSpace;
  testMode = false;
  screenMaterial.map = videoTexture;
  screenMaterial.needsUpdate = true;
  btnPlayPause.disabled = false;
  btnMute.disabled = false;
  btnPlayPause.textContent = '一時停止';
  video.addEventListener('loadedmetadata', updateInfo, { once: true });
}

// ---------- 展開ビュー（画面下の帯） ----------
const stripCanvas = document.getElementById('stripCanvas');
const stripCtx = stripCanvas.getContext('2d');
const stripOverlay = document.getElementById('stripOverlay');

function updateStripOverlay() {
  const { points, names } = buildShape();
  const { segs } = segmentInfo(points);
  stripOverlay.innerHTML = '';
  segs.forEach((s, i) => {
    if (i > 0) {
      const line = document.createElement('div');
      line.className = 'foldLine';
      line.style.left = `${s.u0 * 100}%`;
      stripOverlay.appendChild(line);
    }
    const label = document.createElement('div');
    label.className = 'foldLabel';
    label.style.left = `${((s.u0 + s.u1) / 2) * 100}%`;
    label.textContent = names[i];
    stripOverlay.appendChild(label);
  });
}

function drawStrip() {
  const aspect = unfoldedAspect();
  const cssW = stripCanvas.clientWidth || 600;
  const H = Math.max(30, Math.min(90, Math.round(cssW / aspect)));
  if (stripCanvas.width !== cssW || stripCanvas.height !== H) {
    stripCanvas.width = cssW;
    stripCanvas.height = H;
    stripCanvas.style.height = H + 'px';
  }
  const src = testMode ? testCanvas : video;
  const sw = testMode ? testCanvas.width : video.videoWidth;
  const sh = testMode ? testCanvas.height : video.videoHeight;
  if (sw && sh) {
    stripCtx.drawImage(src, 0, 0, sw, sh, 0, 0, cssW, H);
  } else {
    stripCtx.fillStyle = '#000';
    stripCtx.fillRect(0, 0, cssW, H);
  }
}

// ---------- 納品情報 ----------
function updateInfo() {
  const { points, names } = buildShape();
  const { segs, total } = segmentInfo(points);
  const hMm = toMm(params.height);
  const aspect = (total * 1000) / hMm;

  let html = `<div>展開サイズ: <b>${Math.round(total * 1000).toLocaleString()} × ${Math.round(hMm).toLocaleString()} mm</b></div>`;
  if (params.unit === 'px') {
    const totalPx = Math.round(total * 1000 / params.pitch);
    const hPx = Math.round(hMm / params.pitch);
    html += `<div>納品サイズ: <b>${totalPx.toLocaleString()} × ${hPx.toLocaleString()} px</b>（ピッチ ${params.pitch}mm）</div>`;
  }
  html += `<div>アスペクト比: <b>${aspect.toFixed(2)} : 1</b></div>`;

  if (!testMode && video.videoWidth) {
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const va = vw / vh;
    const diff = Math.abs(va - aspect) / aspect;
    const mark = diff < 0.02
      ? '<span class="ok">✓ 形状と一致</span>'
      : `<span class="warn">⚠ 形状と${(diff * 100).toFixed(1)}%ズレ（引き伸ばして表示中）</span>`;
    html += `<div style="margin-top:6px">動画: <b>${escapeHtml(videoName)}</b></div>`;
    html += `<div>解像度: <b>${vw} × ${vh} px</b>（${va.toFixed(2)} : 1）${mark}</div>`;
    html += `<div style="margin-top:6px">面ごとの割り当て:</div>`;
    segs.forEach((s, i) => {
      const px0 = Math.round(s.u0 * vw);
      const px1 = Math.round(s.u1 * vw);
      html += `<div>・${names[i]}: <b>${px1 - px0}px</b>（x ${px0}–${px1}）</div>`;
    });
  } else {
    if (params.unit !== 'px') {
      const exW = 3840;
      const exH = Math.round(exW / aspect);
      html += `<div style="margin-top:6px">納品目安（例）: <b>${exW} × ${exH} px</b></div>`;
    }
    html += `<div class="hint" style="font-size:10px;color:#79808f">左袖→正面→右袖の順に横1枚へ展開した動画を想定しています。</div>`;
  }
  document.getElementById('infoContent').innerHTML = html;
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------- UI ----------
const btnPlayPause = document.getElementById('btnPlayPause');
const btnMute = document.getElementById('btnMute');

document.getElementById('videoInput').addEventListener('change', e => {
  if (e.target.files[0]) useVideo(e.target.files[0]);
});

document.getElementById('btnTest').addEventListener('click', useTestPattern);

btnPlayPause.addEventListener('click', () => {
  if (video.paused) {
    video.play();
    btnPlayPause.textContent = '一時停止';
  } else {
    video.pause();
    btnPlayPause.textContent = '再生';
  }
});

btnMute.addEventListener('click', () => {
  video.muted = !video.muted;
  btnMute.textContent = video.muted ? '🔇 ミュート中' : '🔊 音声あり';
});

// 寸法・角度入力: [id, 検証ルール]
const FIELD_RULES = {
  wCenter: 'positive',
  wLeft: 'nonneg',
  wRight: 'nonneg',
  height: 'positive',
  elevation: 'nonneg',
  angleL: 'angle',
  angleR: 'angle',
  pitch: 'positive',
};

for (const [key, rule] of Object.entries(FIELD_RULES)) {
  document.getElementById(key).addEventListener('input', e => {
    let v = parseFloat(e.target.value);
    if (!Number.isFinite(v)) return;
    if (rule === 'positive' && v <= 0) return;
    if (rule === 'nonneg' && v < 0) return;
    if (rule === 'angle') v = Math.max(-170, Math.min(170, v));
    params[key] = v;
    rebuildSign();
  });
}

// params の現在値をフォームに反映
function syncForm() {
  document.getElementById('preset').value = params.preset;
  document.getElementById('unit').value = params.unit;
  for (const key of Object.keys(FIELD_RULES)) {
    document.getElementById(key).value = params[key];
  }
  document.getElementById('pitchRow').style.display = params.unit === 'px' ? '' : 'none';
  document.querySelectorAll('.unitLabel').forEach(el => { el.textContent = params.unit; });
}

// プリセット: 角度と袖の有無をまとめて設定
document.getElementById('preset').addEventListener('change', e => {
  params.preset = e.target.value;
  const defWing = params.unit === 'px' ? Math.round(1000 / params.pitch) : 1000;
  switch (params.preset) {
    case 'u-out':
      params.angleL = params.angleR = 90;
      if (params.wLeft <= 0) params.wLeft = defWing;
      if (params.wRight <= 0) params.wRight = defWing;
      break;
    case 'u-in':
      params.angleL = params.angleR = -90;
      if (params.wLeft <= 0) params.wLeft = defWing;
      if (params.wRight <= 0) params.wRight = defWing;
      break;
    case 'l-out':
      params.angleL = 90;
      if (params.wLeft <= 0) params.wLeft = defWing;
      params.wRight = 0;
      break;
    case 'flat':
      params.wLeft = 0;
      params.wRight = 0;
      break;
  }
  syncForm();
  rebuildSign();
});

// 入力単位の切替: 現在の物理サイズを保ったまま数値を換算
document.getElementById('unit').addEventListener('change', e => {
  const next = e.target.value;
  if (next === params.unit) return;
  const keys = ['wCenter', 'wLeft', 'wRight', 'height'];
  if (next === 'px') {
    for (const k of keys) params[k] = Math.round(params[k] / params.pitch);
  } else {
    for (const k of keys) params[k] = Math.round(params[k] * params.pitch);
  }
  params.unit = next;
  syncForm();
  rebuildSign();
});

// ---------- 視点 ----------
function signBounds() {
  const { points } = buildShape();
  const xs = points.map(p => p.x);
  const zs = points.map(p => p.z);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minZ = Math.min(...zs), maxZ = Math.max(...zs);
  const h = toMm(params.height) / 1000;
  const y0 = params.elevation / 1000;
  return {
    center: new THREE.Vector3((minX + maxX) / 2, y0 + h / 2, (minZ + maxZ) / 2),
    spanX: maxX - minX,
    spanZ: maxZ - minZ,
    maxZ, h, y0,
  };
}

let viewAnim = null;

function flyTo(pos, target) {
  viewAnim = {
    t: 0,
    fromPos: camera.position.clone(), toPos: pos,
    fromTg: controls.target.clone(), toTg: target,
  };
}
// 手動操作が始まったらアニメーションを中断
controls.addEventListener('start', () => { viewAnim = null; });

const VIEW_PRESETS = {
  viewFront: b => {
    const d = Math.max(b.spanX * 1.1, b.h * 3, 3);
    return [new THREE.Vector3(b.center.x, b.center.y, b.maxZ + d), b.center];
  },
  viewLeft: b => {
    const d = Math.max(b.spanX * 0.9, b.h * 2.5, 2.5);
    return [new THREE.Vector3(b.center.x - d, b.center.y + d * 0.2, b.maxZ + d), b.center];
  },
  viewRight: b => {
    const d = Math.max(b.spanX * 0.9, b.h * 2.5, 2.5);
    return [new THREE.Vector3(b.center.x + d, b.center.y + d * 0.2, b.maxZ + d), b.center];
  },
  viewWalk: b => {
    const d = Math.max(b.spanX * 0.6, 2);
    return [new THREE.Vector3(b.center.x + b.spanX * 0.25, 1.5, b.maxZ + d), b.center];
  },
  viewTop: b => {
    const d = Math.max(b.spanX, b.h * 3, 4);
    return [new THREE.Vector3(b.center.x, b.center.y + d * 1.4, b.maxZ + d * 0.5), b.center];
  },
};

for (const id of Object.keys(VIEW_PRESETS)) {
  document.getElementById(id).addEventListener('click', () => {
    const [pos, target] = VIEW_PRESETS[id](signBounds());
    flyTo(pos, target.clone());
  });
}

// ズームスライダー（0=最遠 100=最接近、対数マッピングでホイールと双方向同期）
const zoomSlider = document.getElementById('zoomSlider');

function distToSlider(d) {
  const min = controls.minDistance;
  const max = controls.maxDistance;
  const t = Math.log(d / min) / Math.log(max / min);
  return (1 - THREE.MathUtils.clamp(t, 0, 1)) * 100;
}

function sliderToDist(v) {
  const min = controls.minDistance;
  const max = controls.maxDistance;
  return min * Math.pow(max / min, 1 - v / 100);
}

zoomSlider.addEventListener('input', () => {
  viewAnim = null;
  const dir = camera.position.clone().sub(controls.target);
  if (dir.lengthSq() < 1e-8) dir.set(0, 0, 1);
  dir.setLength(sliderToDist(parseFloat(zoomSlider.value)));
  camera.position.copy(controls.target).add(dir);
});

// ホイール・ドラッグ操作やアニメーション中もスライダー位置を追従させる
controls.addEventListener('change', () => {
  zoomSlider.value = distToSlider(camera.position.distanceTo(controls.target));
});
zoomSlider.value = distToSlider(camera.position.distanceTo(controls.target));

// キーボード移動（WASD・矢印 / Q・E: 上下 / Shift: 高速）
const pressedKeys = new Set();
const MOVE_KEYS = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
]);

function isTyping() {
  const el = document.activeElement;
  return el && ['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName);
}

window.addEventListener('keydown', e => {
  if (isTyping() || !MOVE_KEYS.has(e.code)) return;
  e.preventDefault();
  pressedKeys.add(e.code);
  viewAnim = null;
});
window.addEventListener('keyup', e => pressedKeys.delete(e.code));
window.addEventListener('blur', () => pressedKeys.clear());

function applyKeyboardMove(dt) {
  if (!pressedKeys.size) return;
  const has = c => pressedKeys.has(c);
  const fwdIn = (has('KeyW') || has('ArrowUp') ? 1 : 0) - (has('KeyS') || has('ArrowDown') ? 1 : 0);
  const rightIn = (has('KeyD') || has('ArrowRight') ? 1 : 0) - (has('KeyA') || has('ArrowLeft') ? 1 : 0);
  const upIn = (has('KeyE') ? 1 : 0) - (has('KeyQ') ? 1 : 0);
  if (!fwdIn && !rightIn && !upIn) return;

  const fast = pressedKeys.has('ShiftLeft') || pressedKeys.has('ShiftRight');
  const speed = (fast ? 8 : 2.5) * dt;

  const fwd = new THREE.Vector3();
  camera.getWorldDirection(fwd);
  fwd.y = 0;
  fwd.normalize();
  const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0));

  const move = new THREE.Vector3()
    .addScaledVector(fwd, fwdIn * speed)
    .addScaledVector(right, rightIn * speed)
    .add(new THREE.Vector3(0, upIn * speed, 0));

  camera.position.add(move);
  controls.target.add(move);
  // 地面より下へは行かない
  camera.position.y = Math.max(0.2, camera.position.y);
  controls.target.y = Math.max(0.1, controls.target.y);
}

// Shiftは押下状態だけ追跡（MOVE_KEYSではないので別扱い）
window.addEventListener('keydown', e => {
  if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') pressedKeys.add(e.code);
});
window.addEventListener('keyup', e => {
  if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') pressedKeys.delete(e.code);
});

// ---------- 登録プリセット（共有: presets.json / 個人: localStorage） ----------
const SHAPE_KEYS = ['unit', 'pitch', 'wCenter', 'wLeft', 'wRight', 'angleL', 'angleR', 'height', 'elevation'];
const LS_KEY = 'signage-preview-presets';

let sharedPresets = [];

function loadMyPresets() {
  try {
    const arr = JSON.parse(localStorage.getItem(LS_KEY));
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function saveMyPresets(arr) {
  localStorage.setItem(LS_KEY, JSON.stringify(arr));
}

// 外部データは検証してから採用する
function sanitizeShape(p) {
  if (!p || typeof p !== 'object') return null;
  const out = {};
  out.unit = p.unit === 'px' ? 'px' : 'mm';
  const num = (v, def, min, max) => {
    v = parseFloat(v);
    return Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : def;
  };
  out.pitch = num(p.pitch, 10, 0.1, 1000);
  out.wCenter = num(p.wCenter, 4000, 1, 1e6);
  out.wLeft = num(p.wLeft, 0, 0, 1e6);
  out.wRight = num(p.wRight, 0, 0, 1e6);
  out.angleL = num(p.angleL, 90, -170, 170);
  out.angleR = num(p.angleR, 90, -170, 170);
  out.height = num(p.height, 800, 1, 1e6);
  out.elevation = num(p.elevation, 0, 0, 1e6);
  return out;
}

const savedPresetSel = document.getElementById('savedPreset');
const btnDeletePreset = document.getElementById('btnDeletePreset');

function rebuildPresetSelect() {
  const myPresets = loadMyPresets();
  savedPresetSel.innerHTML = '<option value="">— 選択して適用 —</option>';
  const addGroup = (label, list, prefix) => {
    if (!list.length) return;
    const og = document.createElement('optgroup');
    og.label = label;
    list.forEach((p, i) => {
      const opt = document.createElement('option');
      opt.value = `${prefix}:${i}`;
      opt.textContent = p.name;
      og.appendChild(opt);
    });
    savedPresetSel.appendChild(og);
  };
  addGroup('共有プリセット', sharedPresets, 's');
  addGroup('マイプリセット', myPresets, 'm');
}

fetch('presets.json')
  .then(r => (r.ok ? r.json() : []))
  .then(list => {
    if (!Array.isArray(list)) return;
    sharedPresets = list
      .filter(p => p && typeof p.name === 'string' && sanitizeShape(p.params))
      .map(p => ({ name: p.name, params: sanitizeShape(p.params) }));
    rebuildPresetSelect();
  })
  .catch(() => {});

savedPresetSel.addEventListener('change', () => {
  const v = savedPresetSel.value;
  btnDeletePreset.disabled = !v.startsWith('m:');
  if (!v) return;
  const [kind, idxStr] = v.split(':');
  const list = kind === 's' ? sharedPresets : loadMyPresets();
  const p = list[parseInt(idxStr, 10)];
  if (!p) return;
  const shape = sanitizeShape(p.params);
  if (!shape) return;
  Object.assign(params, shape);
  syncForm();
  rebuildSign();
});

document.getElementById('btnSavePreset').addEventListener('click', () => {
  const name = (prompt('プリセット名を入力してください', '') || '').trim();
  if (!name) return;
  const myPresets = loadMyPresets();
  const shape = {};
  for (const k of SHAPE_KEYS) shape[k] = params[k];
  const existing = myPresets.findIndex(p => p.name === name);
  if (existing >= 0) {
    if (!confirm(`「${name}」は既にあります。上書きしますか？`)) return;
    myPresets[existing] = { name, params: shape };
  } else {
    myPresets.push({ name, params: shape });
  }
  saveMyPresets(myPresets);
  rebuildPresetSelect();
  savedPresetSel.value = `m:${existing >= 0 ? existing : myPresets.length - 1}`;
  btnDeletePreset.disabled = false;
});

btnDeletePreset.addEventListener('click', () => {
  const v = savedPresetSel.value;
  if (!v.startsWith('m:')) return;
  const myPresets = loadMyPresets();
  const idx = parseInt(v.split(':')[1], 10);
  if (!myPresets[idx]) return;
  if (!confirm(`「${myPresets[idx].name}」を削除しますか？`)) return;
  myPresets.splice(idx, 1);
  saveMyPresets(myPresets);
  rebuildPresetSelect();
  btnDeletePreset.disabled = true;
});

rebuildPresetSelect();

// ---------- パネル各欄の開閉状態を記憶 ----------
{
  const SEC_KEY = 'signage-preview-sections';
  let secState = {};
  try {
    secState = JSON.parse(localStorage.getItem(SEC_KEY)) || {};
  } catch {}
  document.querySelectorAll('#panel details.sec').forEach(d => {
    const k = d.dataset.sec;
    if (k in secState) d.open = !!secState[k];
    d.addEventListener('toggle', () => {
      secState[k] = d.open;
      localStorage.setItem(SEC_KEY, JSON.stringify(secState));
    });
  });
}

// URLから復元した値をフォームへ反映
syncForm();

const btnShare = document.getElementById('btnShare');
btnShare.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(location.href);
    btnShare.textContent = 'コピーしました ✓';
  } catch {
    prompt('このURLをコピーしてください', location.href);
  }
  setTimeout(() => { btnShare.textContent = 'この形状のリンクをコピー'; }, 1600);
});

document.getElementById('chkHuman').addEventListener('change', e => {
  humanGroup.visible = e.target.checked;
});
document.getElementById('chkEnv').addEventListener('change', e => {
  envGroup.visible = e.target.checked;
});
document.getElementById('brightness').addEventListener('input', e => {
  const b = parseFloat(e.target.value);
  screenMaterial.color.setScalar(b);
});

// ドラッグ＆ドロップ
const dropOverlay = document.getElementById('dropOverlay');
let dragCount = 0;
window.addEventListener('dragenter', e => {
  e.preventDefault();
  dragCount++;
  dropOverlay.classList.add('active');
});
window.addEventListener('dragleave', e => {
  e.preventDefault();
  if (--dragCount <= 0) { dragCount = 0; dropOverlay.classList.remove('active'); }
});
window.addEventListener('dragover', e => e.preventDefault());
window.addEventListener('drop', e => {
  e.preventDefault();
  dragCount = 0;
  dropOverlay.classList.remove('active');
  const file = [...(e.dataTransfer.files || [])].find(f => f.type.startsWith('video/'));
  if (file) useVideo(file);
});

// ---------- リサイズ・描画ループ ----------
function resize() {
  const w = viewport.clientWidth;
  const h = viewport.clientHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);

const clock = new THREE.Clock();
let lastT = 0;
function animate() {
  requestAnimationFrame(animate);
  const t = clock.getElapsedTime();
  const dt = Math.min(t - lastT, 0.1);
  lastT = t;

  if (testMode) {
    drawTestPattern(t);
    testTexture.needsUpdate = true;
  }
  drawStrip();

  // 視点プリセットへのスムーズ移動
  if (viewAnim) {
    viewAnim.t += dt / 0.8;
    const k = Math.min(1, viewAnim.t);
    const e = k < 0.5 ? 2 * k * k : 1 - ((-2 * k + 2) ** 2) / 2;
    camera.position.lerpVectors(viewAnim.fromPos, viewAnim.toPos, e);
    controls.target.lerpVectors(viewAnim.fromTg, viewAnim.toTg, e);
    if (k >= 1) viewAnim = null;
  }
  applyKeyboardMove(dt);

  controls.update();
  renderer.render(scene, camera);
}

resize();
rebuildSign();
useTestPattern();
animate();
