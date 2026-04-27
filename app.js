// ═══════════════════════════════════════════
// CONSTANTES DE AUDIO
// ═══════════════════════════════════════════
const FFT_SIZE  = 2048;
const SMOOTHING = 0.70;

// Detección de bajos (kick, bombo)
const BASS_BINS  = 25;
const HIST_LEN   = 26;
const COOL_BASS  = 8;    // ~133ms mínimo entre beats de bajo

// Detección de medios via flujo espectral (snare, hi-hat, cambios de ritmo)
const MID_START  = 26;
const MID_END    = 160;
const MID_HIST   = 20;
const COOL_MID   = 6;    // ~100ms mínimo, más rápido que el bajo

const MAX_PARTICLES = 700;

// ═══════════════════════════════════════════
// ESTADO GLOBAL
// ═══════════════════════════════════════════
let audioCtx, analyser, streamRef;
let isActive    = false;
let mode        = 'pulso';
let sensitivity = 1.2;
let brightness  = 0.9;

// Beat detection – bajos
let bassHistory  = [];
let bassCooldown = 0;

// Beat detection – medios (flujo espectral)
let midHistory   = [];
let midCooldown  = 0;
let prevFreqData = null;   // se inicializa en startAudio

// BPM tracking
let beatTimes = [];
let bpm = 0;

// Animación
let beatFlash = 0;
let globalHue = 0;
let beatHue   = 200;

// Objetos visuales
let particles      = [];
let rings          = [];
let laserBeams     = [];
let espectroLights = [];  // luces de fondo vibrantes en modo espectro
let plasmaT        = 0;

// ═══════════════════════════════════════════
// CANVAS
// ═══════════════════════════════════════════
const canvas   = document.getElementById('canvas');
const ctx      = canvas.getContext('2d');
const freqData = new Uint8Array(FFT_SIZE / 2);

function resize() {
  canvas.width  = window.innerWidth;
  canvas.height = window.innerHeight;
}
resize();
window.addEventListener('resize', resize);

// ═══════════════════════════════════════════
// AUDIO
// ═══════════════════════════════════════════
async function startAudio() {
  audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
  streamRef = stream;

  analyser = audioCtx.createAnalyser();
  analyser.fftSize = FFT_SIZE;
  analyser.smoothingTimeConstant = SMOOTHING;
  audioCtx.createMediaStreamSource(stream).connect(analyser);

  prevFreqData = new Uint8Array(FFT_SIZE / 2);
}

// ═══════════════════════════════════════════
// DETECCIÓN DE BEAT – BAJOS (energía RMS)
// Detecta kick, bombo, bajo eléctrico.
// ═══════════════════════════════════════════
function detectBass(fd) {
  let energy = 0;
  for (let i = 1; i <= BASS_BINS; i++) {
    const v = fd[i] / 255;
    energy += v * v;
  }
  energy = Math.sqrt(energy / BASS_BINS);

  bassHistory.push(energy);
  if (bassHistory.length > HIST_LEN) bassHistory.shift();
  const avg = bassHistory.reduce((a, b) => a + b, 0) / bassHistory.length;

  if (bassCooldown > 0) { bassCooldown--; return false; }

  if (energy > avg * sensitivity && energy > 0.04) {
    bassCooldown = COOL_BASS;
    trackBPM();
    return true;
  }
  return false;
}

// ═══════════════════════════════════════════
// DETECCIÓN DE BEAT – MEDIOS (flujo espectral)
// Detecta snare, hi-hat, palmas, cambios de
// ritmo que el detector de bajos no ve.
// ═══════════════════════════════════════════
function detectMid(fd) {
  if (!prevFreqData) return false;

  // Flujo espectral: suma de incrementos positivos frame a frame
  let flux = 0;
  for (let i = MID_START; i < MID_END && i < fd.length; i++) {
    const diff = (fd[i] - prevFreqData[i]) / 255;
    if (diff > 0) flux += diff;
  }
  flux /= (MID_END - MID_START);

  midHistory.push(flux);
  if (midHistory.length > MID_HIST) midHistory.shift();
  const avg = midHistory.reduce((a, b) => a + b, 0) / midHistory.length;

  if (midCooldown > 0) { midCooldown--; return false; }

  // Umbral levemente menor que el de bajos para ser más reactivo
  if (flux > avg * (sensitivity * 0.80) && flux > 0.012) {
    midCooldown = COOL_MID;
    return true;
  }
  return false;
}

function trackBPM() {
  const now = performance.now();
  beatTimes.push(now);
  beatTimes = beatTimes.filter(t => now - t < 6000);
  if (beatTimes.length >= 4) {
    const intervals = [];
    for (let i = 1; i < beatTimes.length; i++) intervals.push(beatTimes[i] - beatTimes[i - 1]);
    intervals.sort((a, b) => a - b);
    bpm = Math.round(60000 / intervals[Math.floor(intervals.length / 2)]);
  }
}

// ═══════════════════════════════════════════
// UTILIDADES
// ═══════════════════════════════════════════
function hsla(h, s, l, a) {
  return `hsla(${h % 360},${s}%,${l}%,${a})`;
}

function getRMS(fd) {
  let sum = 0;
  for (let i = 0; i < fd.length; i++) { const v = fd[i] / 255; sum += v * v; }
  return Math.sqrt(sum / fd.length);
}

function hslToRgb(h, s, l) {
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [hue2rgb(p, q, h + 1/3), hue2rgb(p, q, h), hue2rgb(p, q, h - 1/3)].map(v => v * 255 | 0);
}
function hue2rgb(p, q, t) {
  if (t < 0) t += 1; if (t > 1) t -= 1;
  if (t < 1/6) return p + (q - p) * 6 * t;
  if (t < 1/2) return q;
  if (t < 2/3) return p + (q - p) * (2/3 - t) * 6;
  return p;
}

// ═══════════════════════════════════════════
// MODO: STROBO
// ═══════════════════════════════════════════
function drawStrobo(fd, beat, midBeat, _rms) {
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  if (beat)    { beatHue = Math.random() * 360; beatFlash = 1; }
  if (midBeat) { beatFlash = Math.max(beatFlash, 0.5); }
  beatFlash *= 0.78;

  if (beatFlash > 0.005) {
    ctx.fillStyle = hsla(beatHue, 90, 55, beatFlash * brightness);
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const g = ctx.createRadialGradient(
      canvas.width / 2, canvas.height / 2, 0,
      canvas.width / 2, canvas.height / 2, canvas.width * 0.7
    );
    g.addColorStop(0,    `rgba(255,255,255,${beatFlash * 0.95 * brightness})`);
    g.addColorStop(0.25, hsla(beatHue, 100, 70, beatFlash * 0.55 * brightness));
    g.addColorStop(1,    'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const cx = canvas.width / 2, cy = canvas.height / 2;
    const len = Math.max(canvas.width, canvas.height);
    ctx.save();
    ctx.globalAlpha = beatFlash * 0.4 * brightness;
    for (let i = 0; i < 16; i++) {
      const angle = (i / 16) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(angle) * len, cy + Math.sin(angle) * len);
      ctx.strokeStyle = hsla(beatHue + i * 15, 100, 70, 1);
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.restore();
  }

  const bars = 16, bw = canvas.width / bars;
  for (let i = 0; i < bars; i++) {
    const amp = (fd[Math.floor((i / bars) * BASS_BINS)] / 255) * brightness;
    ctx.fillStyle = hsla(beatHue + i * 16, 80, 60, amp * 0.5);
    ctx.fillRect(i * bw, canvas.height - canvas.height * amp * 0.4, bw - 2, canvas.height * amp * 0.4);
  }
}

// ═══════════════════════════════════════════
// MODO: PULSO
// ═══════════════════════════════════════════
function drawPulso(_fd, beat, midBeat, rms) {
  ctx.fillStyle = `rgba(0,0,0,${0.15 + rms * 0.15})`;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const cx = canvas.width / 2, cy = canvas.height / 2;
  const maxR = Math.max(canvas.width, canvas.height);

  if (beat) {
    beatHue = (beatHue + 45) % 360;
    rings.push({ r: 8, maxR: maxR * 0.85, hue: beatHue,              width: 6 + rms * 24 });
    rings.push({ r: 8, maxR: maxR * 0.60, hue: (beatHue + 60) % 360, width: 3 + rms * 10 });
    rings.push({ r: 8, maxR: maxR * 0.40, hue: (beatHue + 180) % 360, width: 2 });
    rings.push({ r: 8, maxR: maxR * 0.25, hue: (beatHue + 240) % 360, width: 1.5 });
  }
  if (midBeat) {
    rings.push({ r: 6, maxR: maxR * 0.50, hue: (globalHue + 90) % 360, width: 1.5 });
  }
  if (rms > 0.10 && Math.random() < rms * 1.5) {
    rings.push({ r: 5, maxR: maxR * 0.35, hue: globalHue, width: 1 });
  }

  const ambR = 100 + rms * 260;
  const ag = ctx.createRadialGradient(cx, cy, ambR * 0.5, cx, cy, ambR);
  ag.addColorStop(0, hsla(globalHue, 85, 52, rms * 0.55 * brightness));
  ag.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = ag;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  for (let i = rings.length - 1; i >= 0; i--) {
    const ring  = rings[i];
    ring.r += 8 + (ring.r / ring.maxR) * 22;
    const t     = ring.r / ring.maxR;
    const alpha = Math.pow(1 - t, 1.5) * brightness;
    if (t >= 1 || alpha < 0.005) { rings.splice(i, 1); continue; }
    ctx.beginPath();
    ctx.arc(cx, cy, ring.r, 0, Math.PI * 2);
    ctx.strokeStyle = hsla(ring.hue, 100, 65, alpha);
    ctx.lineWidth   = ring.width * (1 - t * 0.6);
    ctx.stroke();
  }

  const cr = 25 + rms * 80;
  const cg = ctx.createRadialGradient(cx, cy, 0, cx, cy, cr);
  cg.addColorStop(0,   `rgba(255,255,255,${brightness})`);
  cg.addColorStop(0.4, hsla(globalHue, 100, 70, 0.75 * brightness));
  cg.addColorStop(1,   'rgba(0,0,0,0)');
  ctx.fillStyle = cg;
  ctx.beginPath();
  ctx.arc(cx, cy, cr, 0, Math.PI * 2);
  ctx.fill();
}

// ═══════════════════════════════════════════
// MODO: ESPECTRO
// ═══════════════════════════════════════════
function drawEspectro(fd, beat, midBeat, rms) {
  ctx.fillStyle = `rgba(0,0,0,${0.18 + rms * 0.07})`;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  if (beat) {
    beatHue = (beatHue + 55) % 360;
    beatFlash = 1;
    // Luces de fondo tipo discoteca: 7 focos en posiciones aleatorias
    for (let i = 0; i < 7; i++) {
      espectroLights.push({
        x:     canvas.width  * (0.05 + Math.random() * 0.90),
        y:     canvas.height * (0.05 + Math.random() * 0.75),
        hue:   (beatHue + i * 47 + Math.random() * 30) % 360,
        alpha: 0.70 + Math.random() * 0.30,
        r:     canvas.width  * (0.18 + Math.random() * 0.28),
      });
    }
  }
  if (midBeat) {
    beatFlash = Math.max(beatFlash, 0.45);
    // 3 focos más pequeños en midBeat
    for (let i = 0; i < 3; i++) {
      espectroLights.push({
        x:     canvas.width  * (0.10 + Math.random() * 0.80),
        y:     canvas.height * (0.10 + Math.random() * 0.70),
        hue:   (globalHue + i * 90) % 360,
        alpha: 0.50 + Math.random() * 0.25,
        r:     canvas.width  * (0.10 + Math.random() * 0.18),
      });
    }
  }
  beatFlash *= 0.86;

  // Dibujar y desvanecer focos de fondo
  for (let i = espectroLights.length - 1; i >= 0; i--) {
    const L = espectroLights[i];
    L.alpha -= 0.038;
    if (L.alpha <= 0) { espectroLights.splice(i, 1); continue; }

    const g = ctx.createRadialGradient(L.x, L.y, 0, L.x, L.y, L.r);
    g.addColorStop(0,   hsla(L.hue, 100, 65, L.alpha * brightness));
    g.addColorStop(0.4, hsla(L.hue, 100, 50, L.alpha * 0.5 * brightness));
    g.addColorStop(1,   'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  // Flash de pantalla completa en beat
  if (beatFlash > 0.005) {
    ctx.fillStyle = hsla(beatHue, 100, 55, beatFlash * 0.22 * brightness);
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  // Barras del ecualizador
  const numBars = 80;
  const barW    = canvas.width / numBars;
  const midY    = canvas.height / 2;
  const maxH    = midY * 0.92;

  for (let i = 0; i < numBars; i++) {
    const binStart = Math.floor(Math.pow(i / numBars, 1.6) * (FFT_SIZE / 2));
    const binEnd   = Math.floor(Math.pow((i + 1) / numBars, 1.6) * (FFT_SIZE / 2));
    let amp = 0;
    for (let b = binStart; b <= binEnd && b < fd.length; b++) amp = Math.max(amp, fd[b] / 255);

    const h   = amp * maxH * brightness;
    const hue = (beatHue + i * (300 / numBars)) % 360;
    const x   = i * barW;

    ctx.fillStyle = hsla(hue, 95, 58, Math.max(amp, 0.08) * brightness);
    ctx.fillRect(x, midY, barW - 1, h);

    ctx.fillStyle = hsla(hue, 90, 45, Math.max(amp, 0.06) * brightness * 0.65);
    ctx.fillRect(x, midY - h, barW - 1, h);

    // Pico brillante
    ctx.fillStyle = hsla(hue, 100, 92, brightness);
    ctx.fillRect(x, midY + h - 2, barW - 1, 2);
    ctx.fillStyle = hsla(hue, 100, 92, brightness * 0.55);
    ctx.fillRect(x, midY - h, barW - 1, 2);
  }

  // Línea central
  ctx.fillStyle = `rgba(255,255,255,${0.06 + rms * 0.22})`;
  ctx.fillRect(0, midY - 1, canvas.width, 2);
}

// ═══════════════════════════════════════════
// MODO: GALAXIA
// ═══════════════════════════════════════════
// Dos tipos de evento:
//   beat (bajos)  → gran explosión de 200 partículas desde el centro
//   midBeat       → explosiones de 50 partículas desde 3 puntos aleatorios
// Partículas con streak (cola) y velocidad alta para llenar la pantalla.
// ═══════════════════════════════════════════

class Particle {
  constructor(ox, oy, fast) {
    const angle = Math.random() * Math.PI * 2;
    const spd   = fast
      ? (12 + Math.random() * 22)   // explosión: llega a los bordes
      : (1  + Math.random() * 4);   // ambiental: flota cerca del origen

    this.x  = ox; this.y  = oy;
    this.px = ox; this.py = oy;     // posición anterior para la cola
    this.vx = Math.cos(angle) * spd;
    this.vy = Math.sin(angle) * spd;

    this.hue   = beatHue + Math.random() * 120 - 60;
    this.size  = fast ? (5 + Math.random() * 9) : (2 + Math.random() * 3);
    this.life  = 1;
    this.decay = fast
      ? (0.006 + Math.random() * 0.011)  // viven más (~90-160 frames)
      : (0.018 + Math.random() * 0.025);
    this.streak = fast;
  }

  update() {
    this.px = this.x; this.py = this.y;
    this.x += this.vx; this.y += this.vy;
    this.vx *= 0.975; this.vy *= 0.975;
    this.life -= this.decay;
  }

  draw() {
    const a = this.life * brightness;
    const r = this.size * Math.pow(this.life, 0.6);

    ctx.save();
    ctx.shadowBlur  = r * 5;
    ctx.shadowColor = hsla(this.hue, 100, 75, a);

    if (this.streak) {
      ctx.beginPath();
      ctx.moveTo(this.px, this.py);
      ctx.lineTo(this.x, this.y);
      ctx.strokeStyle = hsla(this.hue, 100, 70, a * 0.7);
      ctx.lineWidth   = r * 0.8;
      ctx.lineCap     = 'round';
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(this.x, this.y, r, 0, Math.PI * 2);
    ctx.fillStyle = hsla(this.hue, 100, 65, a);
    ctx.fill();

    ctx.restore();
  }
}

function spawnBurst(ox, oy, count, fast) {
  const available = MAX_PARTICLES - particles.length;
  const n = Math.min(count, available);
  for (let i = 0; i < n; i++) particles.push(new Particle(ox, oy, fast));
}

function drawGalaxia(_fd, beat, midBeat, rms) {
  // Trail muy tenue para que las colas de partículas sean visibles
  ctx.fillStyle = `rgba(0,0,0,${0.08 + rms * 0.05})`;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const cx = canvas.width / 2, cy = canvas.height / 2;

  if (beat) {
    beatHue = (beatHue + 55) % 360;
    // Gran explosión desde el centro
    spawnBurst(cx, cy, 200, true);
  }

  if (midBeat) {
    // 3 explosiones secundarias en posiciones aleatorias de la pantalla
    for (let i = 0; i < 3; i++) {
      const ox = canvas.width  * (0.15 + Math.random() * 0.70);
      const oy = canvas.height * (0.15 + Math.random() * 0.70);
      spawnBurst(ox, oy, 50, true);
    }
  }

  // Partículas ambientales continuas
  if (rms > 0.04 && Math.random() < rms * 5 && particles.length < MAX_PARTICLES) {
    particles.push(new Particle(cx, cy, false));
  }

  // Actualizar y dibujar
  for (let i = particles.length - 1; i >= 0; i--) {
    particles[i].update();
    particles[i].draw();
    if (particles[i].life <= 0) particles.splice(i, 1);
  }

  // Núcleo central
  const cr = 22 + rms * 110;
  const cg = ctx.createRadialGradient(cx, cy, 0, cx, cy, cr);
  cg.addColorStop(0,   `rgba(255,255,255,${brightness})`);
  cg.addColorStop(0.4, hsla(beatHue, 100, 65, 0.7 * brightness));
  cg.addColorStop(1,   'rgba(0,0,0,0)');
  ctx.fillStyle = cg;
  ctx.beginPath();
  ctx.arc(cx, cy, cr, 0, Math.PI * 2);
  ctx.fill();
}

// ═══════════════════════════════════════════
// MODO: PLASMA
// ═══════════════════════════════════════════
const pCvs = document.createElement('canvas');
pCvs.width = 80; pCvs.height = 60;
const pCtx = pCvs.getContext('2d');

function drawPlasma(_fd, beat, midBeat, rms) {
  plasmaT += 0.035 + rms * 0.12;
  if (beat || midBeat) beatHue = (beatHue + (beat ? 45 : 20)) % 360;

  const pw = pCvs.width, ph = pCvs.height;
  const img = pCtx.createImageData(pw, ph);
  const data = img.data;

  for (let y = 0; y < ph; y++) {
    for (let x = 0; x < pw; x++) {
      const nx = x / pw, ny = y / ph;
      const v = Math.sin(nx * 9  + plasmaT)
              + Math.sin(ny * 7  + plasmaT * 1.25)
              + Math.sin((nx + ny) * 6 + plasmaT * 0.75)
              + Math.sin(Math.sqrt(nx * nx + ny * ny) * 11 - plasmaT * 1.9);
      const norm = (v + 4) / 8;
      const h = (beatHue / 360 + norm * 0.35) % 1;
      const [r, g, b] = hslToRgb(h, 1, 0.36 + norm * 0.40);
      const idx = (y * pw + x) * 4;
      data[idx] = r * brightness; data[idx+1] = g * brightness;
      data[idx+2] = b * brightness; data[idx+3] = 255;
    }
  }
  pCtx.putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(pCvs, 0, 0, canvas.width, canvas.height);

  if (rms > 0.07) {
    const cx = canvas.width / 2, cy = canvas.height / 2;
    const r  = 80 + rms * 250;
    const g  = ctx.createRadialGradient(cx, cy, r * 0.4, cx, cy, r);
    g.addColorStop(0, `rgba(255,255,255,${rms * 0.4 * brightness})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
}

// ═══════════════════════════════════════════
// MODO: LÁSER  (con rebotes en los bordes)
// ═══════════════════════════════════════════
class LaserBeam {
  constructor(bounces = 3) {
    this.hue      = beatHue + Math.random() * 80 - 40;
    this.alpha    = 0.88 + Math.random() * 0.12;
    this.width    = 1.5 + Math.random() * 3.5;
    this.segments = this._trace(
      canvas.width / 2, canvas.height / 2,
      Math.cos(Math.random() * Math.PI * 2),
      Math.sin(Math.random() * Math.PI * 2),
      bounces
    );
  }

  // Traza el rayo desde (sx,sy) en dirección (dx,dy) rebotando N veces.
  _trace(sx, sy, dx, dy, bounces) {
    const W = canvas.width, H = canvas.height;
    const segs = [];
    let x = sx, y = sy, vx = dx, vy = dy;

    for (let b = 0; b <= bounces; b++) {
      let tMin = Infinity, wall = null;

      if (Math.abs(vx) > 1e-6) {
        const t = vx > 0 ? (W - x) / vx : -x / vx;
        if (t > 1e-4) { tMin = t; wall = vx > 0 ? 'right' : 'left'; }
      }
      if (Math.abs(vy) > 1e-6) {
        const t = vy > 0 ? (H - y) / vy : -y / vy;
        if (t > 1e-4 && t < tMin) { tMin = t; wall = vy > 0 ? 'bottom' : 'top'; }
      }
      if (tMin === Infinity) break;

      const ex = x + vx * tMin;
      const ey = y + vy * tMin;
      segs.push({ x1: x, y1: y, x2: ex, y2: ey });

      // Reflejo: invertir componente perpendicular al borde golpeado
      if (wall === 'left' || wall === 'right') vx = -vx;
      else                                     vy = -vy;
      x = ex; y = ey;
    }
    return segs;
  }

  update() { this.alpha -= 0.018; }

  draw() {
    ctx.save();
    ctx.shadowBlur  = 26;
    ctx.shadowColor = hsla(this.hue, 100, 65, this.alpha);
    ctx.strokeStyle = hsla(this.hue, 100, 65, this.alpha * brightness);
    ctx.lineWidth   = this.width;
    ctx.lineCap     = 'round';
    ctx.lineJoin    = 'round';

    ctx.beginPath();
    for (let i = 0; i < this.segments.length; i++) {
      const s = this.segments[i];
      if (i === 0) ctx.moveTo(s.x1, s.y1);
      ctx.lineTo(s.x2, s.y2);
    }
    ctx.stroke();
    ctx.restore();
  }
}

function drawLaser(_fd, beat, midBeat, rms) {
  ctx.fillStyle = `rgba(0,0,0,${0.15 + rms * 0.12})`;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  if (beat) {
    beatHue = (beatHue + 52) % 360;
    const count = 8 + Math.floor(Math.random() * 6);
    for (let i = 0; i < count; i++) laserBeams.push(new LaserBeam(3));
  }
  if (midBeat) {
    for (let i = 0; i < 4; i++) laserBeams.push(new LaserBeam(2));
  }
  if (rms > 0.04 && Math.random() < rms * 3.5) laserBeams.push(new LaserBeam(1));

  for (let i = laserBeams.length - 1; i >= 0; i--) {
    laserBeams[i].update();
    laserBeams[i].draw();
    if (laserBeams[i].alpha <= 0) laserBeams.splice(i, 1);
  }

  const cx = canvas.width / 2, cy = canvas.height / 2;
  const pr = 12 + rms * 55;
  const pg = ctx.createRadialGradient(cx, cy, 0, cx, cy, pr);
  pg.addColorStop(0,   `rgba(255,255,255,${brightness})`);
  pg.addColorStop(0.5, hsla(beatHue, 100, 70, 0.65 * brightness));
  pg.addColorStop(1,   'rgba(0,0,0,0)');
  ctx.fillStyle = pg;
  ctx.beginPath();
  ctx.arc(cx, cy, pr, 0, Math.PI * 2);
  ctx.fill();
}

// ═══════════════════════════════════════════
// LOOP PRINCIPAL
// ═══════════════════════════════════════════
const beatDotEl = document.getElementById('beatDot');
const bpmValEl  = document.getElementById('bpmVal');

function loop() {
  if (!isActive) return;
  requestAnimationFrame(loop);

  analyser.getByteFrequencyData(freqData);

  const beat    = detectBass(freqData);
  const midBeat = detectMid(freqData);

  // Actualizar frame anterior DESPUÉS de ambos detectores
  if (prevFreqData) prevFreqData.set(freqData);

  const rms = getRMS(freqData);
  globalHue = (globalHue + 0.4) % 360;

  if (beat) {
    beatDotEl.style.opacity = '1';
    setTimeout(() => { beatDotEl.style.opacity = '0'; }, 90);
    if (bpm >= 40 && bpm <= 240) bpmValEl.textContent = bpm;
  }

  switch (mode) {
    case 'strobo':   drawStrobo(freqData, beat, midBeat, rms);   break;
    case 'pulso':    drawPulso(freqData, beat, midBeat, rms);     break;
    case 'espectro': drawEspectro(freqData, beat, midBeat, rms);  break;
    case 'galaxia':  drawGalaxia(freqData, beat, midBeat, rms);   break;
    case 'plasma':   drawPlasma(freqData, beat, midBeat, rms);    break;
    case 'laser':    drawLaser(freqData, beat, midBeat, rms);     break;
  }
}

// ═══════════════════════════════════════════
// EVENTOS
// ═══════════════════════════════════════════
document.getElementById('btnStart').addEventListener('click', async () => {
  try {
    await startAudio();
    isActive = true;

    const ov = document.getElementById('overlay');
    ov.style.opacity = '0';
    setTimeout(() => { ov.style.display = 'none'; }, 600);

    document.getElementById('controls').style.display   = 'flex';
    document.getElementById('bpmDisplay').style.display = 'block';
    showControlsTemporarily();

    requestAnimationFrame(loop);
  } catch (e) {
    alert('No se pudo acceder al micrófono. Verificá los permisos del navegador.');
    console.error(e);
  }
});

document.getElementById('btnStop').addEventListener('click', () => {
  isActive = false;
  if (streamRef) streamRef.getTracks().forEach(t => t.stop());
  if (audioCtx)  audioCtx.close();

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  particles = []; rings = []; laserBeams = []; espectroLights = [];
  bassHistory = []; midHistory = []; beatTimes = [];
  bpm = 0; beatFlash = 0;
  bpmValEl.textContent = '--';

  clearTimeout(hideControlsTimer);
  controlsEl.classList.remove('visible');
  document.getElementById('controls').style.display   = 'none';
  document.getElementById('bpmDisplay').style.display = 'none';

  const ov = document.getElementById('overlay');
  ov.style.display = 'flex';
  requestAnimationFrame(() => { ov.style.opacity = '1'; });
});

document.querySelectorAll('.mode-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    mode = btn.dataset.mode;
    document.querySelectorAll('.mode-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    particles = []; rings = []; laserBeams = []; espectroLights = [];
    beatFlash = 0;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  });
});

document.getElementById('sliderSens').addEventListener('input', e => {
  sensitivity = parseFloat(e.target.value);
});
document.getElementById('sliderBright').addEventListener('input', e => {
  brightness = parseFloat(e.target.value);
});

// ═══════════════════════════════════════════
// CONTROLES: mostrar al mover el mouse,
// ocultar automáticamente a los 3 segundos.
// ═══════════════════════════════════════════
let hideControlsTimer = null;
const controlsEl = document.getElementById('controls');

function showControlsTemporarily() {
  if (!isActive) return;
  controlsEl.classList.add('visible');
  clearTimeout(hideControlsTimer);
  hideControlsTimer = setTimeout(() => {
    controlsEl.classList.remove('visible');
  }, 3000);
}

// El panel no se oculta mientras el cursor esté encima
controlsEl.addEventListener('mouseenter', () => clearTimeout(hideControlsTimer));
controlsEl.addEventListener('mouseleave', showControlsTemporarily);

document.addEventListener('mousemove', showControlsTemporarily);
