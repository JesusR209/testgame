'use strict';

/* ==========================================================================
   Ember Drift
   An original tap-to-fly arcade game. No external assets or libraries.
   Systems: Storage, AudioManager, VibrationManager, ParticleSystem,
   Player, ObstacleManager, Background, ViewportManager, InputManager,
   UIManager, GameController.
   ========================================================================== */

/* ---------------------------------------------------------------------- */
/* Storage — safe localStorage wrapper with in-memory fallback            */
/* ---------------------------------------------------------------------- */
class Storage {
  constructor(prefix) {
    this.prefix = prefix;
    this.memory = {};
    this.available = this._test();
  }

  _test() {
    try {
      const key = '__ember_drift_test__';
      window.localStorage.setItem(key, '1');
      window.localStorage.removeItem(key);
      return true;
    } catch (e) {
      return false;
    }
  }

  get(key, fallback) {
    if (this.available) {
      try {
        const raw = window.localStorage.getItem(this.prefix + key);
        return raw === null ? fallback : JSON.parse(raw);
      } catch (e) {
        return fallback;
      }
    }
    return Object.prototype.hasOwnProperty.call(this.memory, key) ? this.memory[key] : fallback;
  }

  set(key, value) {
    if (this.available) {
      try {
        window.localStorage.setItem(this.prefix + key, JSON.stringify(value));
        return;
      } catch (e) {
        /* fall through to memory */
      }
    }
    this.memory[key] = value;
  }
}

/* ---------------------------------------------------------------------- */
/* AudioManager — synthesized sound effects via Web Audio API             */
/* ---------------------------------------------------------------------- */
class AudioManager {
  constructor(storage) {
    this.storage = storage;
    this.enabled = storage.get('sound', true);
    this.ctx = null;
  }

  _ensureCtx() {
    if (this.ctx) return this.ctx;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
    } catch (e) {
      this.ctx = null;
    }
    return this.ctx;
  }

  unlock() {
    const ctx = this._ensureCtx();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  }

  setEnabled(value) {
    this.enabled = value;
    this.storage.set('sound', value);
  }

  _tone(freqStart, freqEnd, duration, type, gainPeak) {
    if (!this.enabled) return;
    const ctx = this._ensureCtx();
    if (!ctx) return;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(Math.max(freqStart, 1), now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(freqEnd, 1), now + duration);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(Math.max(gainPeak, 0.0002), now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.03);
  }

  _noise(duration, gainPeak) {
    if (!this.enabled) return;
    const ctx = this._ensureCtx();
    if (!ctx) return;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const now = ctx.currentTime;
    const bufferSize = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize);
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(gainPeak, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1200, now);
    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start(now);
  }

  flap() { this._tone(420, 620, 0.09, 'triangle', 0.14); }
  score() { this._tone(760, 1180, 0.16, 'sine', 0.16); }
  collision() { this._noise(0.25, 0.22); this._tone(180, 60, 0.22, 'sawtooth', 0.12); }
  gameOver() { this._tone(360, 110, 0.5, 'triangle', 0.14); }
  buttonTap() { this._tone(500, 540, 0.05, 'sine', 0.08); }
}

/* ---------------------------------------------------------------------- */
/* VibrationManager                                                        */
/* ---------------------------------------------------------------------- */
class VibrationManager {
  constructor(storage) {
    this.storage = storage;
    this.enabled = storage.get('vibration', true);
    this.supported = typeof navigator !== 'undefined' && 'vibrate' in navigator;
  }

  setEnabled(value) {
    this.enabled = value;
    this.storage.set('vibration', value);
  }

  score() {
    if (this.enabled && this.supported) {
      try { navigator.vibrate(15); } catch (e) { /* no-op */ }
    }
  }

  crash() {
    if (this.enabled && this.supported) {
      try { navigator.vibrate([30, 20, 60]); } catch (e) { /* no-op */ }
    }
  }
}

/* ---------------------------------------------------------------------- */
/* ParticleSystem — pooled particles, no per-frame allocation             */
/* ---------------------------------------------------------------------- */
class ParticleSystem {
  constructor(maxParticles) {
    this.max = maxParticles || 140;
    this.pool = [];
    for (let i = 0; i < this.max; i++) {
      this.pool.push({ active: false, x: 0, y: 0, vx: 0, vy: 0, life: 0, maxLife: 0, size: 0, color: '#ffb347', gravity: 0 });
    }
  }

  emit(x, y, count, opts) {
    opts = opts || {};
    for (let i = 0; i < count; i++) {
      let p = null;
      for (let j = 0; j < this.pool.length; j++) {
        if (!this.pool[j].active) { p = this.pool[j]; break; }
      }
      if (!p) return;
      const baseAngle = opts.angle !== undefined ? opts.angle : Math.random() * Math.PI * 2;
      const spread = opts.spread !== undefined ? opts.spread : Math.PI * 2;
      const angle = baseAngle + (Math.random() - 0.5) * spread;
      const minSpeed = opts.minSpeed !== undefined ? opts.minSpeed : 40;
      const maxSpeed = opts.maxSpeed !== undefined ? opts.maxSpeed : 120;
      const speed = minSpeed + Math.random() * (maxSpeed - minSpeed);
      p.active = true;
      p.x = x;
      p.y = y;
      p.vx = Math.cos(angle) * speed;
      p.vy = Math.sin(angle) * speed;
      p.gravity = opts.gravity !== undefined ? opts.gravity : 260;
      p.maxLife = (opts.life || 0.6) + Math.random() * 0.2;
      p.life = p.maxLife;
      p.size = (opts.size || 3) + Math.random() * (opts.sizeVar || 2);
      p.color = opts.color || '#ffb347';
    }
  }

  update(dt) {
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) { p.active = false; continue; }
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
  }

  draw(ctx) {
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!p.active) continue;
      const t = Math.max(p.life / p.maxLife, 0);
      ctx.globalAlpha = t;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(p.size * t, 0.4), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  clear() {
    for (let i = 0; i < this.pool.length; i++) this.pool[i].active = false;
  }
}

/* ---------------------------------------------------------------------- */
/* Player — the ember-blob flyer                                          */
/* ---------------------------------------------------------------------- */
class Player {
  constructor() {
    this.x = 0;
    this.y = 0;
    this.radius = 20;
    this.vy = 0;
    this.rotation = 0;
    this.flapPhase = 0;
    this.flapTimer = 0;
  }

  reset(x, y, radius) {
    this.x = x;
    this.y = y;
    this.radius = radius || this.radius;
    this.vy = 0;
    this.rotation = 0;
    this.flapTimer = 0;
  }

  flap(velocity) {
    this.vy = velocity;
    this.flapTimer = 0.18;
  }

  update(dt, gravity, maxFall) {
    this.vy += gravity * dt;
    if (this.vy > maxFall) this.vy = maxFall;
    this.y += this.vy * dt;
    if (this.flapTimer > 0) this.flapTimer -= dt;
    this.flapPhase += dt * 10;
    const targetRotation = Math.max(-0.5, Math.min(1.3, this.vy / 620));
    this.rotation += (targetRotation - this.rotation) * Math.min(dt * 8, 1);
  }

  idleUpdate(dt, reducedMotion) {
    if (reducedMotion) return;
    this.flapPhase += dt * 4;
  }

  draw(ctx, bobOffset) {
    const r = this.radius;
    ctx.save();
    ctx.translate(this.x, this.y + (bobOffset || 0));
    ctx.rotate(this.rotation);

    // wings (behind body)
    const wingFlap = this.flapTimer > 0 ? -0.9 : Math.sin(this.flapPhase) * 0.22;
    ctx.save();
    ctx.rotate(wingFlap);
    ctx.fillStyle = '#ffd58a';
    ctx.beginPath();
    ctx.ellipse(-r * 0.15, r * 0.05, r * 0.85, r * 0.4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // body
    const grad = ctx.createRadialGradient(-r * 0.25, -r * 0.25, r * 0.1, 0, 0, r * 1.15);
    grad.addColorStop(0, '#fff3d6');
    grad.addColorStop(0.5, '#ffb347');
    grad.addColorStop(1, '#ff7a45');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();

    // eye
    ctx.fillStyle = '#241132';
    ctx.beginPath();
    ctx.arc(r * 0.32, -r * 0.06, r * 0.16, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(r * 0.37, -r * 0.11, r * 0.05, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }
}

/* ---------------------------------------------------------------------- */
/* ObstacleManager — crystal spires with randomized fair gaps             */
/* ---------------------------------------------------------------------- */
class ObstacleManager {
  constructor() {
    this.list = [];
    this.distanceSinceSpawn = 0;
  }

  reset() {
    this.list.length = 0;
    this.distanceSinceSpawn = 0;
  }

  update(dt, speed, spawnDistance, canvasWidth, canvasHeight, groundY, gapHeight) {
    this.distanceSinceSpawn += speed * dt;
    if (this.distanceSinceSpawn >= spawnDistance) {
      this.distanceSinceSpawn = 0;
      this.spawn(canvasWidth, groundY, gapHeight);
    }
    for (let i = 0; i < this.list.length; i++) {
      this.list[i].x -= speed * dt;
    }
    while (this.list.length && this.list[0].x < -this.list[0].width - 20) {
      this.list.shift();
    }
  }

  spawn(canvasWidth, groundY, gapHeight) {
    const width = Math.max(50, canvasWidth * 0.16);
    const margin = groundY * 0.1;
    const minGapY = margin + gapHeight / 2;
    const maxGapY = groundY - margin - gapHeight / 2;
    const gapY = maxGapY > minGapY ? minGapY + Math.random() * (maxGapY - minGapY) : groundY / 2;
    this.list.push({ x: canvasWidth + width, width: width, gapY: gapY, gapHeight: gapHeight, scored: false });
  }

  collidesWith(player) {
    for (let i = 0; i < this.list.length; i++) {
      const o = this.list[i];
      if (player.x + player.radius > o.x && player.x - player.radius < o.x + o.width) {
        const gapTop = o.gapY - o.gapHeight / 2;
        const gapBottom = o.gapY + o.gapHeight / 2;
        if (player.y - player.radius < gapTop || player.y + player.radius > gapBottom) {
          return true;
        }
      }
    }
    return false;
  }

  draw(ctx, groundY) {
    for (let i = 0; i < this.list.length; i++) {
      const o = this.list[i];
      const gapTop = o.gapY - o.gapHeight / 2;
      const gapBottom = o.gapY + o.gapHeight / 2;
      this._drawSpire(ctx, o.x, 0, o.width, gapTop, true);
      this._drawSpire(ctx, o.x, gapBottom, o.width, groundY - gapBottom, false);
    }
  }

  _drawSpire(ctx, x, y, width, height, pointingDown) {
    if (height <= 0) return;
    const grad = ctx.createLinearGradient(x, 0, x + width, 0);
    grad.addColorStop(0, '#1fb8a6');
    grad.addColorStop(1, '#7a4fd6');
    ctx.fillStyle = grad;
    const taper = width * 0.16;
    ctx.beginPath();
    if (pointingDown) {
      ctx.moveTo(x, y);
      ctx.lineTo(x + width, y);
      ctx.lineTo(x + width - taper, y + height);
      ctx.lineTo(x + taper, y + height);
      ctx.closePath();
    } else {
      ctx.moveTo(x + taper, y);
      ctx.lineTo(x + width - taper, y);
      ctx.lineTo(x + width, y + height);
      ctx.lineTo(x, y + height);
      ctx.closePath();
    }
    ctx.fill();

    ctx.fillStyle = 'rgba(255,255,255,0.32)';
    ctx.beginPath();
    const capY = pointingDown ? y + height : y;
    ctx.ellipse(x + width / 2, capY, Math.max(width / 2 - taper * 0.3, 2), 8, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

/* ---------------------------------------------------------------------- */
/* Background — layered parallax sky, mountains, clouds, ground           */
/* ---------------------------------------------------------------------- */
class Background {
  constructor() {
    this.farOffset = 0;
    this.midOffset = 0;
    this.groundOffset = 0;
    this.clouds = [];
    for (let i = 0; i < 5; i++) {
      this.clouds.push({
        xr: Math.random(),
        y: 0.08 + Math.random() * 0.22,
        scale: 0.6 + Math.random() * 0.8,
        speedMul: 0.5 + Math.random() * 0.5,
      });
    }
  }

  update(dt, speed, reducedMotion) {
    const factor = reducedMotion ? 0 : 1;
    this.farOffset += speed * 0.12 * dt * factor;
    this.midOffset += speed * 0.32 * dt * factor;
    this.groundOffset += speed * dt;
  }

  draw(ctx, w, h, groundY) {
    // sky
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#180c30');
    sky.addColorStop(0.5, '#4a1f4a');
    sky.addColorStop(0.82, '#ff8a63');
    sky.addColorStop(1, '#ffb677');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    // stars (upper sky only)
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    for (let i = 0; i < 22; i++) {
      const sx = (i * 97) % w;
      const sy = (i * 53) % (h * 0.38);
      ctx.globalAlpha = 0.2 + ((i * 37) % 10) / 20;
      ctx.fillRect(sx, sy, 2, 2);
    }
    ctx.globalAlpha = 1;

    // clouds
    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i];
      let cx = (c.xr * (w + 220) - this.midOffset * c.speedMul) % (w + 220);
      if (cx < -160) cx += w + 220;
      cx -= 110;
      const cy = h * c.y;
      const s = c.scale * 28;
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      ctx.beginPath();
      ctx.ellipse(cx, cy, s * 1.6, s * 0.7, 0, 0, Math.PI * 2);
      ctx.ellipse(cx + s * 0.9, cy + s * 0.15, s * 1.1, s * 0.55, 0, 0, Math.PI * 2);
      ctx.ellipse(cx - s * 0.8, cy + s * 0.2, s * 1.0, s * 0.5, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // mountains (tiled, seamless)
    const mh = h * 0.28;
    const mTop = groundY - mh;
    ctx.fillStyle = 'rgba(30,14,54,0.75)';
    let off = -(this.farOffset % w);
    if (off > 0) off -= w;
    for (let rep = 0; rep < 3; rep++) {
      const baseX = off + rep * w;
      ctx.beginPath();
      ctx.moveTo(baseX, groundY);
      ctx.lineTo(baseX + w * 0.15, mTop + mh * 0.35);
      ctx.lineTo(baseX + w * 0.32, mTop + mh * 0.7);
      ctx.lineTo(baseX + w * 0.5, mTop);
      ctx.lineTo(baseX + w * 0.68, mTop + mh * 0.55);
      ctx.lineTo(baseX + w * 0.85, mTop + mh * 0.3);
      ctx.lineTo(baseX + w, groundY);
      ctx.closePath();
      ctx.fill();
    }

    // ground
    ctx.fillStyle = '#1c0f30';
    ctx.fillRect(0, groundY, w, h - groundY);
    ctx.fillStyle = 'rgba(255,180,120,0.55)';
    ctx.fillRect(0, groundY, w, 3);

    // scrolling ground stripes
    ctx.fillStyle = 'rgba(255,255,255,0.055)';
    const stripe = 28;
    const goff = ((this.groundOffset % stripe) + stripe) % stripe;
    for (let x = -stripe - goff; x < w + stripe; x += stripe) {
      ctx.beginPath();
      ctx.moveTo(x, groundY);
      ctx.lineTo(x + 14, groundY);
      ctx.lineTo(x + 4, h);
      ctx.lineTo(x - 10, h);
      ctx.closePath();
      ctx.fill();
    }
  }
}

/* ---------------------------------------------------------------------- */
/* ViewportManager — responsive canvas sizing, DPR, orientation           */
/* ---------------------------------------------------------------------- */
class ViewportManager {
  constructor(canvas, onResize) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onResize = onResize;
    this.width = 0;
    this.height = 0;
    this.dpr = 1;
    this.isLandscape = false;
    this._raf = null;
    this._bind();
    this.resize();
  }

  _bind() {
    const handler = () => {
      if (this._raf) cancelAnimationFrame(this._raf);
      this._raf = requestAnimationFrame(() => this.resize());
    };
    window.addEventListener('resize', handler);
    window.addEventListener('orientationchange', handler);
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', handler);
    }
  }

  resize() {
    const container = this.canvas.parentElement || document.body;
    const rect = container.getBoundingClientRect();
    this.width = rect.width;
    this.height = rect.height;
    this.dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.canvas.width = Math.max(1, Math.round(this.width * this.dpr));
    this.canvas.height = Math.max(1, Math.round(this.height * this.dpr));
    this.canvas.style.width = this.width + 'px';
    this.canvas.style.height = this.height + 'px';
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.isLandscape = this.width > this.height;
    if (this.onResize) this.onResize(this.width, this.height, this.isLandscape);
  }
}

/* ---------------------------------------------------------------------- */
/* InputManager — pointer-first tap handling, keyboard fallback           */
/* ---------------------------------------------------------------------- */
class InputManager {
  constructor(tapTarget) {
    this.tapTarget = tapTarget;
    this.onTap = null;
    this._activePointerId = null;
    this._bind();
  }

  _bind() {
    this.tapTarget.addEventListener('pointerdown', (e) => {
      if (this._activePointerId !== null) return; // ignore extra simultaneous touches
      this._activePointerId = e.pointerId;
      if (this.onTap) this.onTap(e);
    }, { passive: true });

    const clear = (e) => {
      if (e.pointerId === this._activePointerId) this._activePointerId = null;
    };
    this.tapTarget.addEventListener('pointerup', clear, { passive: true });
    this.tapTarget.addEventListener('pointercancel', clear, { passive: true });
    this.tapTarget.addEventListener('contextmenu', (e) => e.preventDefault());

    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space' && !e.repeat) {
        const activeTag = document.activeElement && document.activeElement.tagName;
        if (activeTag === 'BUTTON') return; // let the focused button handle its own activation
        e.preventDefault();
        if (this.onTap) this.onTap(e);
      }
    });
  }
}

/* ---------------------------------------------------------------------- */
/* UIManager — DOM screen/state management                                */
/* ---------------------------------------------------------------------- */
class UIManager {
  constructor() {
    this.els = {
      loading: document.getElementById('loading-screen'),
      start: document.getElementById('start-screen'),
      pause: document.getElementById('pause-screen'),
      gameover: document.getElementById('gameover-screen'),
      settings: document.getElementById('settings-panel'),
      confirm: document.getElementById('confirm-dialog'),
      rotate: document.getElementById('rotate-overlay'),
      hud: document.getElementById('hud'),
      score: document.getElementById('score-display'),
      startHighScore: document.getElementById('start-high-score'),
      finalScore: document.getElementById('final-score'),
      bestScore: document.getElementById('best-score'),
      newBestMsg: document.getElementById('new-best-msg'),
      medal: document.getElementById('medal-display'),
      soundBtnStart: document.getElementById('sound-btn-start'),
      soundBtnHud: document.getElementById('sound-btn-hud'),
      fullscreenBtn: document.getElementById('fullscreen-btn'),
      settingSound: document.getElementById('setting-sound'),
      settingVibration: document.getElementById('setting-vibration'),
      settingMotion: document.getElementById('setting-motion'),
    };
    this.screenNames = ['loading', 'start', 'pause', 'gameover', 'settings', 'confirm', 'rotate'];
  }

  showOnly(names) {
    for (let i = 0; i < this.screenNames.length; i++) {
      const n = this.screenNames[i];
      const visible = names.indexOf(n) !== -1;
      this.els[n].classList.toggle('hidden', !visible);
      this.els[n].setAttribute('aria-hidden', String(!visible));
    }
  }

  setHudVisible(visible) {
    this.els.hud.classList.toggle('hidden', !visible);
    this.els.hud.setAttribute('aria-hidden', String(!visible));
  }

  setScore(value) {
    this.els.score.textContent = String(value);
  }

  pulseScore() {
    this.els.score.classList.remove('score-pop');
    void this.els.score.offsetWidth; // restart animation
    this.els.score.classList.add('score-pop');
  }

  setSoundIcon(on) {
    const icon = on ? '🔊' : '🔈';
    this.els.soundBtnStart.innerHTML = '<span aria-hidden="true">' + icon + '</span>';
    this.els.soundBtnHud.innerHTML = '<span aria-hidden="true">' + icon + '</span>';
    this.els.soundBtnStart.setAttribute('aria-pressed', String(on));
    this.els.soundBtnHud.setAttribute('aria-pressed', String(on));
  }

  setToggleBtn(el, on) {
    el.textContent = on ? 'On' : 'Off';
    el.setAttribute('aria-pressed', String(on));
    el.classList.toggle('is-on', on);
  }
}

/* ---------------------------------------------------------------------- */
/* GameController — state machine, physics, difficulty, main loop         */
/* ---------------------------------------------------------------------- */
class GameController {
  constructor() {
    this.canvas = document.getElementById('game-canvas');
    this.ctx = this.canvas.getContext('2d');

    this.storage = new Storage('emberdrift_');
    this.audio = new AudioManager(this.storage);
    this.vibration = new VibrationManager(this.storage);
    this.ui = new UIManager();
    this.particles = new ParticleSystem(140);
    this.background = new Background();
    this.player = new Player();
    this.obstacles = new ObstacleManager();

    const systemReducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.reducedMotion = this.storage.get('reducedMotion', !!systemReducedMotion);
    this._applyReducedMotionClass();

    this.state = 'loading'; // loading | start | playing | paused | gameover
    this.settingsOpen = false;
    this.confirmOpen = false;
    this.isLandscape = false;

    this.score = 0;
    this.highScore = this.storage.get('highscore', 0);

    this.currentSpeed = 0;
    this.currentGap = 0;
    this.currentSpawnDist = 0;
    this.shake = 0;
    this.lastTime = 0;

    this.viewport = new ViewportManager(this.canvas, (w, h, isLandscape) => this.handleResize(w, h, isLandscape));

    this.input = new InputManager(this.canvas);
    this.input.onTap = (e) => this.handleTap(e);

    // Unlock audio on the very first user interaction anywhere on the page.
    window.addEventListener('pointerdown', () => this.audio.unlock(), { once: true });
    window.addEventListener('keydown', () => this.audio.unlock(), { once: true });

    // Extra safety against iOS pinch-zoom gestures (touch-action:none in CSS
    // already blocks scrolling / pull-to-refresh / pan zoom on modern browsers).
    document.addEventListener('gesturestart', (e) => e.preventDefault());

    this._bindUI();
    this._applySettingsToUI();
    this.computeMetrics();

    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.state === 'playing') this.pauseGame();
    });
    window.addEventListener('blur', () => {
      if (this.state === 'playing') this.pauseGame();
    });

    requestAnimationFrame((t) => this.loop(t));

    // Brief loading state, then move to the start screen.
    window.setTimeout(() => {
      if (this.state === 'loading') this.goToStart();
    }, 500);
  }

  /* ---------------- metrics & resize ---------------- */

  computeMetrics(w, h) {
    w = w || (this.viewport ? this.viewport.width : window.innerWidth) || window.innerWidth;
    h = h || (this.viewport ? this.viewport.height : window.innerHeight) || window.innerHeight;
    this.canvasWidth = w;
    this.canvasHeight = h;
    const scale = Math.max(0.55, Math.min(1.8, h / 800));

    this.playerRadius = Math.max(16, Math.min(34, w * 0.05));
    this.groundY = h - Math.max(48, h * 0.11);
    this.gravity = 1100 * scale;
    this.flapVelocity = -320 * scale;
    this.maxFall = 600 * scale;

    this.baseSpeed = w * 0.30;
    this.maxSpeed = this.baseSpeed * 1.9;
    this.baseGap = h * 0.34;
    this.minGap = Math.max(this.playerRadius * 4.4, h * 0.24);
    this.baseSpawnDist = w * 0.85;
    this.minSpawnDist = w * 0.6;
    this.playerStartX = w * 0.28;

    this.player.radius = this.playerRadius;
  }

  handleResize(w, h, isLandscape) {
    this.isLandscape = isLandscape;
    this.computeMetrics(w, h);
    if (this.state === 'playing' && isLandscape) this.pauseGame();
    if (this.state === 'start') this.player.reset(this.playerStartX, h / 2, this.playerRadius);
    this.renderUIState();
  }

  /* ---------------- UI wiring ---------------- */

  _bindUI() {
    const tapSfx = () => this.audio.buttonTap();

    document.getElementById('play-btn').addEventListener('click', () => { this.audio.unlock(); tapSfx(); this.startGame(); });
    document.getElementById('retry-btn').addEventListener('click', () => { tapSfx(); this.restartGame(); });
    document.getElementById('home-btn').addEventListener('click', () => { tapSfx(); this.goHome(); });
    document.getElementById('pause-home-btn').addEventListener('click', () => { tapSfx(); this.goHome(); });

    document.getElementById('pause-btn').addEventListener('click', () => { tapSfx(); this.pauseGame(); });
    document.getElementById('resume-btn').addEventListener('click', () => { tapSfx(); this.resumeGame(); });

    const toggleSound = () => {
      const v = !this.audio.enabled;
      this.audio.setEnabled(v);
      this.audio.unlock();
      this.ui.setSoundIcon(v);
      this.ui.setToggleBtn(this.ui.els.settingSound, v);
      if (v) this.audio.buttonTap();
    };
    document.getElementById('sound-btn-start').addEventListener('click', toggleSound);
    document.getElementById('sound-btn-hud').addEventListener('click', toggleSound);

    document.getElementById('settings-btn').addEventListener('click', () => { tapSfx(); this.settingsOpen = true; this.renderUIState(); });
    document.getElementById('close-settings-btn').addEventListener('click', () => { tapSfx(); this.settingsOpen = false; this.renderUIState(); });

    document.getElementById('setting-sound').addEventListener('click', () => {
      const v = !this.audio.enabled;
      this.audio.setEnabled(v);
      this.audio.unlock();
      this.ui.setToggleBtn(this.ui.els.settingSound, v);
      this.ui.setSoundIcon(v);
      if (v) this.audio.buttonTap();
    });
    document.getElementById('setting-vibration').addEventListener('click', () => {
      const v = !this.vibration.enabled;
      this.vibration.setEnabled(v);
      this.ui.setToggleBtn(this.ui.els.settingVibration, v);
      this.audio.buttonTap();
      if (v) this.vibration.score();
    });
    document.getElementById('setting-motion').addEventListener('click', () => {
      this.reducedMotion = !this.reducedMotion;
      this.storage.set('reducedMotion', this.reducedMotion);
      this.ui.setToggleBtn(this.ui.els.settingMotion, this.reducedMotion);
      this._applyReducedMotionClass();
      this.audio.buttonTap();
    });

    document.getElementById('reset-highscore-btn').addEventListener('click', () => { tapSfx(); this.confirmOpen = true; this.renderUIState(); });
    document.getElementById('confirm-cancel-btn').addEventListener('click', () => { tapSfx(); this.confirmOpen = false; this.renderUIState(); });
    document.getElementById('confirm-yes-btn').addEventListener('click', () => {
      this.highScore = 0;
      this.storage.set('highscore', 0);
      this.ui.els.startHighScore.textContent = '0';
      this.confirmOpen = false;
      this.audio.buttonTap();
      this.renderUIState();
    });

    const fsBtn = document.getElementById('fullscreen-btn');
    const docEl = document.documentElement;
    const fsSupported = !!(docEl.requestFullscreen || docEl.webkitRequestFullscreen);
    if (fsSupported) {
      fsBtn.classList.remove('hidden');
      fsBtn.addEventListener('click', () => {
        tapSfx();
        const inFs = document.fullscreenElement || document.webkitFullscreenElement;
        if (!inFs) {
          if (docEl.requestFullscreen) docEl.requestFullscreen().catch(() => {});
          else if (docEl.webkitRequestFullscreen) docEl.webkitRequestFullscreen();
        } else {
          if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
          else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
        }
      });
    }
  }

  _applySettingsToUI() {
    this.ui.setSoundIcon(this.audio.enabled);
    this.ui.setToggleBtn(this.ui.els.settingSound, this.audio.enabled);
    this.ui.setToggleBtn(this.ui.els.settingVibration, this.vibration.enabled);
    this.ui.setToggleBtn(this.ui.els.settingMotion, this.reducedMotion);
    this.ui.els.startHighScore.textContent = String(this.highScore);
  }

  _applyReducedMotionClass() {
    document.body.classList.toggle('reduced-motion', this.reducedMotion);
  }

  /* ---------------- state transitions ---------------- */

  renderUIState() {
    if (this.isLandscape) {
      this.ui.showOnly(['rotate']);
      this.ui.setHudVisible(false);
      return;
    }
    if (this.confirmOpen) {
      this.ui.showOnly(['confirm']);
      this.ui.setHudVisible(false);
      return;
    }
    if (this.settingsOpen) {
      this.ui.showOnly(['settings']);
      this.ui.setHudVisible(false);
      return;
    }
    switch (this.state) {
      case 'loading':
        this.ui.showOnly(['loading']);
        this.ui.setHudVisible(false);
        break;
      case 'start':
        this.ui.showOnly(['start']);
        this.ui.setHudVisible(false);
        break;
      case 'playing':
        this.ui.showOnly([]);
        this.ui.setHudVisible(true);
        break;
      case 'paused':
        this.ui.showOnly(['pause']);
        this.ui.setHudVisible(true);
        break;
      case 'gameover':
        this.ui.showOnly(['gameover']);
        this.ui.setHudVisible(false);
        break;
      default:
        break;
    }
  }

  goToStart() {
    this.state = 'start';
    this.player.reset(this.playerStartX, this.canvasHeight / 2, this.playerRadius);
    this.ui.els.startHighScore.textContent = String(this.highScore);
    this.renderUIState();
  }

  startGame() {
    this.resetGameplay();
    this.state = 'playing';
    this.flapPlayer(); // consistent cushioning flap no matter how the game was started
    this.renderUIState();
  }

  resetGameplay() {
    this.score = 0;
    this.ui.setScore(0);
    this.obstacles.reset();
    this.particles.clear();
    this.player.reset(this.playerStartX, this.canvasHeight / 2, this.playerRadius);
    this.currentSpeed = this.baseSpeed;
    this.currentGap = this.baseGap;
    this.currentSpawnDist = this.baseSpawnDist;
    this.shake = 0;
  }

  restartGame() {
    this.startGame();
  }

  pauseGame() {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.renderUIState();
  }

  resumeGame() {
    if (this.state !== 'paused') return;
    this.state = 'playing';
    this.lastTime = performance.now();
    this.renderUIState();
  }

  goHome() {
    this.settingsOpen = false;
    this.confirmOpen = false;
    this.state = 'start';
    this.player.reset(this.playerStartX, this.canvasHeight / 2, this.playerRadius);
    this.ui.els.startHighScore.textContent = String(this.highScore);
    this.renderUIState();
  }

  endGame() {
    this.state = 'gameover';
    this.audio.collision();
    this.audio.gameOver();
    this.vibration.crash();

    let isNew = false;
    if (this.score > this.highScore) {
      this.highScore = this.score;
      this.storage.set('highscore', this.highScore);
      isNew = true;
    }
    this.ui.els.finalScore.textContent = String(this.score);
    this.ui.els.bestScore.textContent = String(this.highScore);
    this.ui.els.newBestMsg.classList.toggle('hidden', !isNew);
    this.ui.els.medal.textContent = this.getMedal(this.score);
    this.renderUIState();
  }

  getMedal(score) {
    if (score >= 40) return '🏆';
    if (score >= 25) return '🥇';
    if (score >= 15) return '🥈';
    if (score >= 6) return '🥉';
    return '🌱';
  }

  /* ---------------- input ---------------- */

  handleTap() {
    this.audio.unlock();
    if (this.isLandscape || this.settingsOpen || this.confirmOpen) return;
    if (this.state === 'start') {
      this.startGame();
    } else if (this.state === 'playing') {
      this.flapPlayer();
    } else if (this.state === 'gameover') {
      this.restartGame();
    }
    // paused: canvas taps intentionally ignored; must use Resume button
  }

  flapPlayer() {
    this.player.flap(this.flapVelocity);
    this.audio.flap();
    if (!this.reducedMotion) {
      this.particles.emit(
        this.player.x - this.player.radius * 0.6,
        this.player.y + this.player.radius * 0.4,
        5,
        { color: '#ffd58a', life: 0.35, minSpeed: 50, maxSpeed: 130, angle: Math.PI, spread: 1.1, gravity: 200, size: 2.2, sizeVar: 1.5 }
      );
    }
  }

  /* ---------------- collisions ---------------- */

  checkCollisions() {
    const p = this.player;
    if (p.y - p.radius <= 0) return true;
    if (p.y + p.radius >= this.groundY) return true;
    return this.obstacles.collidesWith(p);
  }

  triggerCollision() {
    if (!this.reducedMotion) {
      this.particles.emit(this.player.x, this.player.y, 18, {
        color: '#ff5f7e', life: 0.7, minSpeed: 80, maxSpeed: 260, gravity: 320, size: 3.5, sizeVar: 2.5,
      });
      this.shake = 1;
    }
    this.endGame();
  }

  /* ---------------- main loop ---------------- */

  loop(t) {
    requestAnimationFrame((tt) => this.loop(tt));
    if (!this.lastTime) this.lastTime = t;
    let dt = (t - this.lastTime) / 1000;
    this.lastTime = t;
    if (dt > 0.033) dt = 0.033; // cap delta time (protects against tab-hidden / device-lock jumps)
    if (dt < 0) dt = 0;

    this.update(dt);
    this.render();
  }

  update(dt) {
    if (this.isLandscape) return;

    if (this.state === 'playing') {
      const targetSpeed = Math.min(this.baseSpeed + this.score * this.baseSpeed * 0.045, this.maxSpeed);
      const targetGap = Math.max(this.baseGap - (this.score * (this.baseGap - this.minGap)) / 25, this.minGap);
      const targetSpawn = Math.max(this.baseSpawnDist - (this.score * (this.baseSpawnDist - this.minSpawnDist)) / 20, this.minSpawnDist);
      const smoothing = Math.min(dt * 1.5, 1);
      this.currentSpeed += (targetSpeed - this.currentSpeed) * smoothing;
      this.currentGap += (targetGap - this.currentGap) * smoothing;
      this.currentSpawnDist += (targetSpawn - this.currentSpawnDist) * smoothing;

      this.player.update(dt, this.gravity, this.maxFall);
      this.obstacles.update(dt, this.currentSpeed, this.currentSpawnDist, this.canvasWidth, this.canvasHeight, this.groundY, this.currentGap);

      const list = this.obstacles.list;
      for (let i = 0; i < list.length; i++) {
        const o = list[i];
        if (!o.scored && this.player.x > o.x + o.width) {
          o.scored = true;
          this.score++;
          this.ui.setScore(this.score);
          this.ui.pulseScore();
          this.audio.score();
          this.vibration.score();
        }
      }

      if (this.checkCollisions()) this.triggerCollision();
    } else {
      this.player.idleUpdate(dt, this.reducedMotion);
    }

    const bgSpeed = this.state === 'playing' ? this.currentSpeed : this.baseSpeed * 0.35;
    this.background.update(dt, bgSpeed, this.reducedMotion);
    this.particles.update(dt);
    if (this.shake > 0) this.shake = Math.max(0, this.shake - dt * 3);
  }

  render() {
    const ctx = this.ctx;
    const w = this.canvasWidth;
    const h = this.canvasHeight;
    if (!w || !h) return;

    ctx.clearRect(0, 0, w, h);
    ctx.save();
    if (this.shake > 0 && !this.reducedMotion) {
      const mag = 6 * this.shake;
      ctx.translate((Math.random() - 0.5) * mag, (Math.random() - 0.5) * mag);
    }

    this.background.draw(ctx, w, h, this.groundY);
    this.obstacles.draw(ctx, this.groundY);
    this.particles.draw(ctx);

    const bob = (this.state === 'start' && !this.reducedMotion) ? Math.sin(performance.now() / 300) * 4 : 0;
    this.player.draw(ctx, bob);

    ctx.restore();
  }
}

/* ---------------------------------------------------------------------- */
/* Bootstrap                                                               */
/* ---------------------------------------------------------------------- */
document.addEventListener('DOMContentLoaded', () => {
  window.emberDriftGame = new GameController();
});
