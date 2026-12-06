/* Skybound — browser demo.
   A self-contained HTML5 canvas port of the Unity capstone build, same three
   level maps, same rules: 3 lives, coins, patrol + chase enemies, shield /
   magnet / feather power-ups, checkpoints, flag finish. */

(() => {
  'use strict';

  const TILE = 32;
  const VW = 960;
  const VH = 540;
  const GRAV = 1161;      // px/s^2  (36.3 tiles/s^2)
  const MAXFALL = 760;
  const RUN = 230;        // px/s    (7.2 tiles/s)
  const JUMP = 441;       // px/s    (13.8 tiles/s)
  const COYOTE = 0.10;
  const BUFFER = 0.12;

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const LEVELS = window.SKYBOUND_LEVELS || [];

  // ------------------------------------------------------------------
  // Save + audio
  // ------------------------------------------------------------------

  const store = {
    best: Number(localStorage.getItem('skybound.best') || 0),
    unlocked: Number(localStorage.getItem('skybound.unlocked') || 0),
    muted: localStorage.getItem('skybound.muted') === '1'
  };

  let actx = null;
  let musicTimer = null;
  let musicStep = 0;
  let musicNext = 0;

  function audioInit() {
    if (actx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    actx = new AC();
    musicNext = actx.currentTime;
    musicTimer = setInterval(pumpMusic, 120);
  }

  function tone(freq, dur, type, vol, slideTo, delay) {
    if (!actx || store.muted) return;
    const t0 = actx.currentTime + (delay || 0);
    const osc = actx.createOscillator();
    const gain = actx.createGain();
    osc.type = type || 'square';
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t0 + dur);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(vol || 0.15, t0 + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain).connect(actx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  function noise(dur, vol) {
    if (!actx || store.muted) return;
    const len = Math.max(1, Math.floor(actx.sampleRate * dur));
    const buffer = actx.createBuffer(1, len, actx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = actx.createBufferSource();
    const gain = actx.createGain();
    gain.gain.value = vol || 0.12;
    src.buffer = buffer;
    src.connect(gain).connect(actx.destination);
    src.start();
  }

  function sfx(name) {
    if (store.muted) return;
    if (!actx) return;
    switch (name) {
      case 'jump': tone(340, 0.16, 'triangle', 0.16, 760); break;
      case 'coin': tone(988, 0.07, 'square', 0.1); tone(1319, 0.12, 'square', 0.09, null, 0.06); break;
      case 'power': tone(659, 0.1, 'triangle', 0.14); tone(988, 0.1, 'triangle', 0.14, null, 0.08); tone(1319, 0.16, 'triangle', 0.13, null, 0.16); break;
      case 'hurt': tone(460, 0.28, 'square', 0.16, 110); noise(0.16, 0.1); break;
      case 'shield': tone(880, 0.12, 'square', 0.14); tone(1320, 0.18, 'triangle', 0.12, null, 0.03); noise(0.1, 0.08); break;
      case 'stomp': tone(620, 0.2, 'square', 0.14, 160); noise(0.1, 0.1); break;
      case 'check': tone(523, 0.4, 'triangle', 0.1); tone(659, 0.4, 'triangle', 0.09, null, 0.04); tone(784, 0.4, 'triangle', 0.08, null, 0.08); break;
      case 'clear': [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.35, 'square', 0.1, null, i * 0.12)); break;
      case 'over': tone(300, 0.6, 'square', 0.14, 70); break;
      case 'click': tone(900, 0.05, 'square', 0.08); break;
      default: break;
    }
  }

  function pumpMusic() {
    if (!actx || store.muted) return;
    const now = actx.currentTime;
    const roots = [110, 87.31, 130.81, 98];
    while (musicNext < now + 0.4) {
      const step = musicStep++;
      const bar = Math.floor(step / 8) % 4;
      const inBar = step % 8;
      tone(roots[bar], 0.22, 'square', 0.035, null, musicNext - now);
      if (inBar % 2 === 0) {
        const arp = [2, 2.5, 3, 2.5][Math.floor(inBar / 2) % 4];
        tone(roots[bar] * arp * 2, 0.12, 'triangle', 0.025, null, musicNext - now);
      }
      if (inBar % 4 === 2) noise(0.03, 0.02);
      musicNext += 0.26;
    }
  }

  // ------------------------------------------------------------------
  // Input
  // ------------------------------------------------------------------

  const input = {
    left: false, right: false, jumpHeld: false, jumpQueued: false,
    stickActive: false, stickId: null, stickX: 0, stickY: 0, stickDX: 0,
    stickOriginX: 0, stickOriginY: 0, jumpIds: new Set()
  };

  const pauseRect = { x: VW - 96, y: 18, w: 72, h: 72 };
  const jumpZone = { x: VW * 0.55, y: 0, w: VW * 0.45, h: VH };

  function toCanvas(ev) {
    const r = canvas.getBoundingClientRect();
    return {
      x: (ev.clientX - r.left) * (VW / r.width),
      y: (ev.clientY - r.top) * (VH / r.height)
    };
  }

  canvas.addEventListener('pointerdown', (ev) => {
    ev.preventDefault();
    audioInit();
    const p = toCanvas(ev);
    if (state === 'menu' || state === 'paused' || state === 'over' || state === 'win') {
      clickUI(p.x, p.y);
      return;
    }
    if (state !== 'playing' && state !== 'intro') return;

    if (p.x < VW && p.y < 120 && inside(p, pauseRect)) {
      pauseGame();
      return;
    }
    if (p.x > VW * 0.5) {
      input.jumpIds.add(ev.pointerId);
      input.jumpHeld = true;
      input.jumpQueued = true;
      return;
    }
    if (input.stickId === null) {
      input.stickId = ev.pointerId;
      input.stickActive = true;
      input.stickOriginX = p.x;
      input.stickOriginY = p.y;
      input.stickX = p.x;
      input.stickY = p.y;
      input.stickDX = 0;
    }
  }, { passive: false });

  canvas.addEventListener('pointermove', (ev) => {
    if (ev.pointerId !== input.stickId) return;
    const p = toCanvas(ev);
    const dx = p.x - input.stickOriginX;
    const dy = p.y - input.stickOriginY;
    const radius = 90;
    const len = Math.hypot(dx, dy) || 1;
    const clamped = Math.min(len, radius);
    input.stickX = input.stickOriginX + (dx / len) * clamped;
    input.stickY = input.stickOriginY + (dy / len) * clamped;
    input.stickDX = Math.max(-1, Math.min(1, dx / radius));
  });

  function releasePointer(ev) {
    if (ev.pointerId === input.stickId) {
      input.stickId = null;
      input.stickActive = false;
      input.stickDX = 0;
    }
    if (input.jumpIds.has(ev.pointerId)) {
      input.jumpIds.delete(ev.pointerId);
      if (input.jumpIds.size === 0) input.jumpHeld = false;
    }
  }
  canvas.addEventListener('pointerup', releasePointer);
  canvas.addEventListener('pointercancel', releasePointer);
  canvas.addEventListener('pointerleave', releasePointer);

  const keyMap = { ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right' };

  window.addEventListener('keydown', (ev) => {
    audioInit();
    if (keyMap[ev.code]) { input[keyMap[ev.code]] = true; ev.preventDefault(); }
    if (ev.code === 'Space' || ev.code === 'ArrowUp' || ev.code === 'KeyW') {
      if (!ev.repeat) { input.jumpHeld = true; input.jumpQueued = true; }
      if (state === 'menu') startRun(0);
      ev.preventDefault();
    }
    if (ev.code === 'Enter' && state === 'menu') startRun(0);
    if (ev.code === 'Escape') { if (state === 'playing' || state === 'intro') pauseGame(); else if (state === 'paused') resumeGame(); }
    if (ev.code === 'KeyR' && (state === 'playing' || state === 'paused')) startLevel(levelIndex);
    if (ev.code === 'KeyM') toggleMute();
  });

  window.addEventListener('keyup', (ev) => {
    if (keyMap[ev.code]) input[keyMap[ev.code]] = false;
    if (ev.code === 'Space' || ev.code === 'ArrowUp' || ev.code === 'KeyW') input.jumpHeld = false;
  });

  window.addEventListener('blur', () => {
    input.left = input.right = false;
    input.jumpHeld = false;
    if (state === 'playing') pauseGame();
  });

  // ------------------------------------------------------------------
  // Game state
  // ------------------------------------------------------------------

  let level = null;
  let levelIndex = 0;
  let player = null;
  let camera = { x: 0, y: 0 };
  let state = 'menu';
  let stateT = 0;
  let introT = 0;
  let score = 0;
  let lives = 3;
  let coins = 0;
  let shieldT = 0;
  let magnetT = 0;
  let featherT = 0;
  let airJumpUsed = false;
  let invuln = 0;
  let particles = [];
  let runCoins = 0;
  let uiHit = [];

  function isSolid(c, r) {
    if (!level || r < 0 || r >= level.h || c < 0 || c >= level.w) return false;
    const ch = level.grid[r][c];
    return ch === '#' || ch === '=';
  }

  function loadLevel(index) {
    const def = LEVELS[index];
    levelIndex = index;
    const grid = def.rows.map((row) => row.split(''));
    const h = grid.length;
    const w = grid[0].length;
    level = { def, grid, w, h, coins: [], powerups: [], enemies: [], hazards: [], checkpoint: null, flag: null, spawn: { x: 0, y: 0 }, bg: def.bg };
    totalCoinsCache = null;

    for (let r = 0; r < h; r++) {
      for (let c = 0; c < w; c++) {
        const ch = grid[r][c];
        const cx = c * TILE + TILE / 2;
        const cy = r * TILE + TILE / 2;
        switch (ch) {
          case 'S':
            level.spawn = { x: cx, y: r * TILE + TILE };
            grid[r][c] = '.';
            break;
          case 'K':
            level.checkpoint = { x: c * TILE + 6, y: r * TILE + 2, w: 20, h: 30, on: false };
            grid[r][c] = '.';
            break;
          case 'G':
            level.flag = { x: c * TILE + 6, y: r * TILE - 6, w: 22, h: 38 };
            grid[r][c] = '.';
            break;
          case 'C':
            level.coins.push({ x: cx, y: cy, phase: Math.random() * 6.28, taken: false });
            grid[r][c] = '.';
            break;
          case 'a':
          case 'b':
          case 'f':
            level.powerups.push({ kind: ch, x: cx, y: cy, phase: Math.random() * 6.28, taken: false });
            grid[r][c] = '.';
            break;
          case 'P':
          case 'H':
            level.enemies.push({
              kind: ch === 'P' ? 'patrol' : 'chaser', x: c * TILE + 3, y: r * TILE + TILE - 27,
              w: 26, h: 27, dir: Math.random() > 0.5 ? 1 : -1, speed: ch === 'P' ? 70 : 125,
              originX: cx, memory: 0, anim: Math.random() * 3, dead: false, alert: false
            });
            grid[r][c] = '.';
            break;
          case '^':
            level.hazards.push({ x: c * TILE + 3, y: r * TILE + 16, w: 26, h: 16 });
            grid[r][c] = '.';
            break;
          case 'M':
            grid[r][c] = '=';
            break;
          default:
            break;
        }
      }
    }
  }

  function resetPlayer() {
    player = {
      x: level.spawn.x - 12, y: level.spawn.y - 30, w: 23, h: 29,
      vx: 0, vy: 0, grounded: false, coyote: 0, buffer: 0,
      facing: 1, jumpCut: false, squash: 1
    };
    invuln = 1.0;
  }

  function startRun(index) {
    score = 0;
    lives = 3;
    runCoins = 0;
    startLevel(index);
  }

  function startLevel(index) {
    loadLevel(index);
    resetPlayer();
    coins = 0;
    shieldT = magnetT = featherT = 0;
    airJumpUsed = false;
    particles = [];
    introT = 1.2;
    state = 'intro';
    stateT = 0;
    camera.x = 0;
    camera.y = Math.min(0, (level.h * TILE - VH) / 2);
    sfx('click');
    musicStart();
  }

  function musicStart() {
    audioInit();
    if (!actx) return;
    musicNext = Math.max(musicNext, actx.currentTime + 0.05);
  }

  function nextLevel() {
    if (levelIndex + 1 < LEVELS.length) {
      startLevel(levelIndex + 1);
    } else {
      state = 'win';
      store.best = Math.max(store.best, score);
      localStorage.setItem('skybound.best', String(store.best));
      sfx('clear');
    }
  }

  function gameOver() {
    state = 'over';
    store.best = Math.max(store.best, score);
    localStorage.setItem('skybound.best', String(store.best));
    sfx('over');
  }

  function respawn() {
    state = 'dead';
    stateT = 0.55;
    player.vx = player.vy = 0;
  }

  function placeAtCheckpoint() {
    const cp = level.checkpoint && level.checkpoint.on ? level.checkpoint : null;
    player.x = (cp ? cp.x + 4 : level.spawn.x) - 12;
    player.y = (cp ? cp.y + 30 : level.spawn.y) - 30;
    player.vx = player.vy = 0;
    invuln = 1.2;
    airJumpUsed = false;
    shieldT = magnetT = featherT = 0;
    state = 'playing';
  }

  function pauseGame() { if (state === 'playing' || state === 'intro') { state = 'paused'; input.jumpQueued = false; sfx('click'); } }
  function resumeGame() { if (state === 'paused') { state = 'playing'; sfx('click'); } }

  function toggleMute() {
    store.muted = !store.muted;
    localStorage.setItem('skybound.muted', store.muted ? '1' : '0');
    if (store.muted && actx) { /* tones stop scheduling themselves */ }
    sfx('click');
  }

  // ------------------------------------------------------------------
  // Physics helpers
  // ------------------------------------------------------------------

  function overlaps(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }

  function playerBox() {
    return { x: player.x, y: player.y, w: player.w, h: player.h };
  }

  function moveX(dx) {
    player.x += dx;
    const top = Math.floor(player.y / TILE);
    const bottom = Math.floor((player.y + player.h - 1) / TILE);
    if (dx > 0) {
      const col = Math.floor((player.x + player.w - 1) / TILE);
      for (let r = top; r <= bottom; r++) if (isSolid(col, r)) { player.x = col * TILE - player.w; player.vx = 0; return; }
    } else if (dx < 0) {
      const col = Math.floor(player.x / TILE);
      for (let r = top; r <= bottom; r++) if (isSolid(col, r)) { player.x = (col + 1) * TILE; player.vx = 0; return; }
    }
  }

  function moveY(dy) {
    player.y += dy;
    const left = Math.floor(player.x / TILE);
    const right = Math.floor((player.x + player.w - 1) / TILE);
    if (dy > 0) {
      const row = Math.floor((player.y + player.h - 1) / TILE);
      for (let c = left; c <= right; c++) if (isSolid(c, row)) {
        player.y = row * TILE - player.h;
        player.vy = 0;
        player.grounded = true;
        return;
      }
    } else if (dy < 0) {
      const row = Math.floor(player.y / TILE);
      for (let c = left; c <= right; c++) if (isSolid(c, row)) { player.y = (row + 1) * TILE; player.vy = 0; return; }
    }
  }

  function emit(x, y, color, count, speed, life, size) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.4 + Math.random() * 0.8);
      particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: life * (0.7 + Math.random() * 0.6), max: life, color, size: size * (0.7 + Math.random() * 0.6) });
    }
    if (particles.length > 220) particles.splice(0, particles.length - 220);
  }

  // ------------------------------------------------------------------
  // Update
  // ------------------------------------------------------------------

  function update(dt) {
    if (state === 'menu') { updateParticles(dt); return; }

    if (state === 'intro') {
      introT -= dt;
      updateCamera(dt);
      updateParticles(dt);
      if (introT <= 0) state = 'playing';
      return;
    }

    if (state === 'dead') {
      stateT -= dt;
      updateParticles(dt);
      if (stateT <= 0) placeAtCheckpoint();
      return;
    }

    if (state === 'clear') {
      stateT -= dt;
      updateParticles(dt);
      if (stateT <= 0) nextLevel();
      return;
    }

    if (state !== 'playing') return;

    shieldT = Math.max(0, shieldT - dt);
    magnetT = Math.max(0, magnetT - dt);
    featherT = Math.max(0, featherT - dt);
    invuln = Math.max(0, invuln - dt);

    // Horizontal movement.
    const stick = Math.abs(input.stickDX) < 0.12 ? 0 : input.stickDX;
    const axis = (input.right ? 1 : 0) - (input.left ? 1 : 0) + stick;
    const clampedAxis = Math.max(-1, Math.min(1, axis));
    const accel = player.grounded ? 1250 : 640;
    const target = clampedAxis * RUN;
    player.vx += Math.max(-accel * dt, Math.min(accel * dt, target - player.vx));
    if (Math.abs(clampedAxis) < 0.08 && player.grounded) player.vx *= Math.max(0, 1 - 9 * dt);
    if (Math.abs(clampedAxis) > 0.15) player.facing = Math.sign(clampedAxis);

    // Jump buffer + coyote.
    player.coyote = player.grounded ? COYOTE : Math.max(0, player.coyote - dt);
    if (input.jumpQueued) { player.buffer = BUFFER; input.jumpQueued = false; }
    player.buffer = Math.max(0, player.buffer - dt);

    const canGroundJump = player.coyote > 0 && player.vy >= -10;
    if (player.buffer > 0 && canGroundJump) {
      player.vy = -JUMP;
      player.buffer = 0;
      player.coyote = 0;
      player.jumpCut = false;
      player.grounded = false;
      sfx('jump');
      emit(player.x + player.w / 2, player.y + player.h, '#8fe6ff', 5, 60, 0.3, 3);
    } else if (player.buffer > 0 && featherT > 0 && !airJumpUsed && !player.grounded) {
      player.vy = -JUMP * 0.92;
      player.buffer = 0;
      airJumpUsed = true;
      player.jumpCut = false;
      sfx('jump');
      emit(player.x + player.w / 2, player.y + player.h / 2, '#5ce0b0', 10, 120, 0.4, 3);
    }

    if (!input.jumpHeld && player.vy < 0 && !player.jumpCut) { player.vy *= 0.55; player.jumpCut = true; }

    player.vy = Math.min(MAXFALL, player.vy + GRAV * dt);

    player.grounded = false;
    moveX(player.vx * dt);
    moveY(player.vy * dt);

    if (player.y > (level.h + 3) * TILE) { damage(player.x, true); return; }

    // Hazards.
    for (const h of level.hazards) {
      if (overlaps(playerBox(), h)) { damage(h.x + h.w / 2, false); break; }
    }
    if (state !== 'playing') return;

    updateEnemies(dt);
    updateCoins(dt);
    updatePowerups();
    updateCheckpoint();
    updateFlag();
    updateCamera(dt);
    updateParticles(dt);

    player.squash += ((player.grounded ? 1 : Math.max(0.9, Math.min(1.08, 1 - player.vy / 2600))) - player.squash) * Math.min(1, dt * 10);
  }

  function damage(fromX, fell) {
    if (state !== 'playing' || invuln > 0) return;
    if (!fell && shieldT > 0) {
      shieldT = 0;
      invuln = 0.9;
      player.vx = (player.x + player.w / 2 < fromX ? -1 : 1) * 120;
      player.vy = -120;
      sfx('shield');
      emit(player.x + player.w / 2, player.y + player.h / 2, '#3fb8ff', 18, 220, 0.5, 4);
      return;
    }
    lives -= 1;
    invuln = 0.6;
    sfx('hurt');
    emit(player.x + player.w / 2, player.y + player.h / 2, '#46e0ff', 22, 260, 0.7, 4);
    if (lives <= 0) gameOver();
    else respawn();
  }

  function walkEnemy(e, dir, dt) {
    if (!dir) return;
    const nx = e.x + dir * e.speed * dt;
    const probeX = nx + (dir > 0 ? e.w + 2 : -2);
    const groundRow = Math.floor((e.y + e.h + 6) / TILE);
    const groundCol = Math.floor(probeX / TILE);
    if (!isSolid(groundCol, groundRow)) { e.dir = -dir; return; }
    const wallRow = Math.floor((e.y + e.h * 0.45) / TILE);
    if (isSolid(groundCol, wallRow)) { e.dir = -dir; return; }
    e.x = nx;
    e.dir = dir;
  }

  function lineOfSight(e) {
    const ex = e.x + e.w / 2, ey = e.y + e.h / 2;
    const px = player.x + player.w / 2, py = player.y + player.h / 2;
    const steps = 14;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const x = ex + (px - ex) * t;
      const y = ey + (py - ey) * t;
      if (isSolid(Math.floor(x / TILE), Math.floor(y / TILE))) return false;
    }
    return true;
  }

  function updateEnemies(dt) {
    for (const e of level.enemies) {
      if (e.dead) continue;
      e.anim += dt;
      const ecx = e.x + e.w / 2;
      const ecy = e.y + e.h / 2;
      const pcx = player.x + player.w / 2;
      const pcy = player.y + player.h / 2;
      const dx = pcx - ecx;
      const dy = pcy - ecy;
      const near = Math.hypot(dx, dy) < 6.5 * TILE && Math.abs(dy) < 2.6 * TILE;

      if (e.kind === 'chaser') {
        if (near && lineOfSight(e)) { e.memory = 3.5; if (!e.alert) { e.alert = true; tone(1180, 0.06, 'square', 0.1); } }
        if (e.memory > 0) {
          e.memory -= dt;
          walkEnemy(e, Math.sign(dx) || e.dir, dt);
        } else {
          e.alert = false;
          const home = e.originX - ecx;
          if (Math.abs(home) > 26) walkEnemy(e, Math.sign(home), dt);
          else walkEnemy(e, e.dir, dt);
        }
      } else {
        walkEnemy(e, e.dir, dt);
      }

      // Contact.
      if (overlaps(playerBox(), { x: e.x, y: e.y, w: e.w, h: e.h })) {
        const stomp = player.vy > 60 && player.y + player.h < e.y + e.h * 0.7;
        if (stomp) {
          e.dead = true;
          player.vy = -JUMP * 0.82;
          player.jumpCut = true;
          score += 15;
          sfx('stomp');
          emit(e.x + e.w / 2, e.y + e.h / 2, e.kind === 'chaser' ? '#c05cff' : '#ff7a59', 12, 220, 0.5, 4);
        } else {
          damage(ecx, false);
        }
      }
    }
  }

  function updateCoins(dt) {
    const pcx = player.x + player.w / 2;
    const pcy = player.y + player.h / 2;
    for (const c of level.coins) {
      if (c.taken) continue;
      if (magnetT > 0) {
        const d = Math.hypot(c.x - pcx, c.y - pcy);
        if (d < 4.4 * TILE) {
          const pull = 380 + (4.4 * TILE - d) * 4;
          c.x += ((pcx - c.x) / (d || 1)) * pull * dt;
          c.y += ((pcy - c.y) / (d || 1)) * pull * dt;
        }
      }
      if (Math.hypot(c.x - pcx, c.y - pcy) < 24) {
        c.taken = true;
        coins += 1;
        runCoins += 1;
        score += 10;
        sfx('coin');
        emit(c.x, c.y, '#ffd76b', 8, 180, 0.45, 3);
      }
    }
  }

  function updatePowerups() {
    for (const p of level.powerups) {
      if (p.taken) continue;
      const box = { x: p.x - 13, y: p.y - 13, w: 26, h: 26 };
      if (!overlaps(playerBox(), box)) continue;
      p.taken = true;
      score += 5;
      sfx('power');
      const color = p.kind === 'b' ? '#3fb8ff' : p.kind === 'a' ? '#ff5c8a' : '#5ce0b0';
      emit(p.x, p.y, color, 14, 200, 0.55, 4);
      if (p.kind === 'b') shieldT = 12;
      if (p.kind === 'a') magnetT = 12;
      if (p.kind === 'f') { featherT = 14; airJumpUsed = false; }
    }
  }

  function updateCheckpoint() {
    const cp = level.checkpoint;
    if (!cp || cp.on) return;
    if (overlaps(playerBox(), cp)) {
      cp.on = true;
      sfx('check');
      emit(cp.x + 8, cp.y + 8, '#62c984', 12, 160, 0.5, 3);
    }
  }

  function updateFlag() {
    if (!level.flag) return;
    if (overlaps(playerBox(), level.flag)) {
      if (state !== 'playing') return;
      score += 50;
      state = 'clear';
      stateT = 1.1;
      sfx('clear');
      emit(player.x + player.w / 2, player.y, '#ffd76b', 22, 300, 0.8, 4);
      store.unlocked = Math.max(store.unlocked, levelIndex + 1);
      localStorage.setItem('skybound.unlocked', String(store.unlocked));
      store.best = Math.max(store.best, score);
      localStorage.setItem('skybound.best', String(store.best));
    }
  }

  function updateCamera(dt) {
    const targetX = player.x + player.w / 2 + player.facing * 40 - VW / 2;
    const levelW = level.w * TILE;
    const maxX = Math.max(0, levelW - VW);
    const target = Math.max(0, Math.min(maxX, targetX));
    camera.x += (target - camera.x) * Math.min(1, dt * 7);
    camera.y = level.h * TILE < VH ? (level.h * TILE - VH) / 2 : Math.max(0, Math.min(level.h * TILE - VH, (player.y + player.h / 2) - VH * 0.55));
  }

  function updateParticles(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      p.vy += 700 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
  }

  // ------------------------------------------------------------------
  // Render
  // ------------------------------------------------------------------

  function rr(x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  function draw() {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, VW, VH);

    if (state === 'menu') {
      drawMenu();
      drawParticles();
      return;
    }

    ctx.fillStyle = level.bg || '#0d1424';
    ctx.fillRect(0, 0, VW, VH);

    drawHills();

    ctx.save();
    ctx.translate(-Math.round(camera.x), -Math.round(camera.y));
    drawTiles();
    drawHazards();
    drawCheckpoint();
    drawFlag();
    drawCoins();
    drawPowerups();
    drawEnemies();
    if (state !== 'dead') drawPlayer();
    drawParticles();
    ctx.restore();

    drawHud();

    if (state === 'intro') drawIntroCard();
    if (state === 'paused') drawPause();
    if (state === 'over') drawGameOver();
    if (state === 'win') drawWin();
    if (state === 'clear') drawBanner('LEVEL CLEAR');
  }

  function drawHills() {
    const base = VH - 40;
    ctx.save();
    for (let i = 0; i < 9; i++) {
      const x = ((i * 260 - camera.x * 0.25) % (VW + 520)) - 260;
      ctx.fillStyle = i % 2 ? 'rgba(28,42,70,0.9)' : 'rgba(22,33,56,0.9)';
      ctx.beginPath();
      ctx.arc(x + 160, base + 40, 190, Math.PI, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawTiles() {
    const c0 = Math.max(0, Math.floor(camera.x / TILE));
    const c1 = Math.min(level.w - 1, Math.ceil((camera.x + VW) / TILE));
    for (let r = 0; r < level.h; r++) {
      for (let c = c0; c <= c1; c++) {
        const ch = level.grid[r][c];
        if (ch !== '#' && ch !== '=') continue;
        const x = c * TILE;
        const y = r * TILE;
        if (ch === '=') {
          ctx.fillStyle = '#8a633f';
          ctx.fillRect(x, y + 8, TILE, 18);
          ctx.fillStyle = '#a87c4f';
          ctx.fillRect(x, y + 8, TILE, 5);
          ctx.fillStyle = '#5c4028';
          ctx.fillRect(x, y + 24, TILE, 2);
          continue;
        }
        const above = r > 0 ? level.grid[r - 1][c] : '.';
        const openAbove = above !== '#' && above !== '=';
        ctx.fillStyle = '#6b4f37';
        ctx.fillRect(x, y, TILE, TILE);
        ctx.fillStyle = '#4e3927';
        ctx.fillRect(x, y + TILE - 5, TILE, 5);
        if (openAbove) {
          ctx.fillStyle = '#43a86b';
          ctx.fillRect(x, y, TILE, 9);
          ctx.fillStyle = '#62c984';
          ctx.fillRect(x, y, TILE, 4);
        }
        if ((c * 7 + r * 3) % 5 === 0) {
          ctx.fillStyle = 'rgba(255,255,255,0.05)';
          ctx.fillRect(x + 5, y + 14, 6, 4);
        }
      }
    }
  }

  function drawHazards() {
    for (const h of level.hazards) {
      if (h.x + h.w < camera.x - 40 || h.x > camera.x + VW + 40) continue;
      for (let i = 0; i < 3; i++) {
        const x = h.x - 3 + i * 10;
        ctx.fillStyle = '#9e362c';
        ctx.beginPath();
        ctx.moveTo(x, h.y + h.h);
        ctx.lineTo(x + 5, h.y - 8);
        ctx.lineTo(x + 10, h.y + h.h);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#f06a5a';
        ctx.beginPath();
        ctx.moveTo(x + 1, h.y + h.h);
        ctx.lineTo(x + 5, h.y - 5);
        ctx.lineTo(x + 9, h.y + h.h);
        ctx.closePath();
        ctx.fill();
      }
    }
  }

  function drawCheckpoint() {
    const cp = level.checkpoint;
    if (!cp) return;
    ctx.fillStyle = '#b9c4d4';
    ctx.fillRect(cp.x + 7, cp.y, 3, 30);
    ctx.fillStyle = cp.on ? '#62c984' : '#8c9bb4';
    ctx.beginPath();
    ctx.moveTo(cp.x + 10, cp.y + 3);
    ctx.lineTo(cp.x + 27, cp.y + 8);
    ctx.lineTo(cp.x + 10, cp.y + 14);
    ctx.closePath();
    ctx.fill();
  }

  function drawFlag() {
    const f = level.flag;
    if (!f) return;
    ctx.fillStyle = '#b9c4d4';
    ctx.fillRect(f.x + 8, f.y, 3, 40);
    const wave = Math.sin(performance.now() / 350) * 3;
    ctx.fillStyle = '#46e0ff';
    ctx.beginPath();
    ctx.moveTo(f.x + 11, f.y + 4);
    ctx.lineTo(f.x + 30, f.y + 9 + wave);
    ctx.lineTo(f.x + 11, f.y + 15);
    ctx.closePath();
    ctx.fill();
  }

  function drawCoins() {
    const t = performance.now() / 1000;
    for (const c of level.coins) {
      if (c.taken) continue;
      if (c.x < camera.x - 30 || c.x > camera.x + VW + 30) continue;
      const bob = Math.sin(t * 3 + c.phase) * 3;
      const w = 9 + Math.abs(Math.sin(t * 3 + c.phase)) * 5;
      ctx.fillStyle = '#b4821e';
      ctx.beginPath();
      ctx.ellipse(c.x, c.y + bob, w + 2, 13, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#e8b43c';
      ctx.beginPath();
      ctx.ellipse(c.x, c.y + bob, w, 11, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff2c0';
      ctx.beginPath();
      ctx.ellipse(c.x - w * 0.25, c.y + bob - 3, w * 0.3, 4, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawPowerups() {
    const t = performance.now() / 1000;
    for (const p of level.powerups) {
      if (p.taken) continue;
      if (p.x < camera.x - 30 || p.x > camera.x + VW + 30) continue;
      const bob = Math.sin(t * 2.6 + p.phase) * 4;
      const color = p.kind === 'b' ? '#3fb8ff' : p.kind === 'a' ? '#ff5c8a' : '#5ce0b0';
      const dark = p.kind === 'b' ? '#1e6fb0' : p.kind === 'a' ? '#a82b52' : '#1f8f6e';
      ctx.fillStyle = dark;
      rr(p.x - 15, p.y - 15 + bob, 30, 30, 9);
      ctx.fill();
      ctx.fillStyle = color;
      rr(p.x - 12, p.y - 12 + bob, 24, 24, 7);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      if (p.kind === 'b') {
        ctx.beginPath();
        ctx.moveTo(p.x, p.y - 9 + bob);
        ctx.lineTo(p.x + 7, p.y - 5 + bob);
        ctx.lineTo(p.x + 6, p.y + 5 + bob);
        ctx.lineTo(p.x, p.y + 9 + bob);
        ctx.lineTo(p.x - 6, p.y + 5 + bob);
        ctx.lineTo(p.x - 7, p.y - 5 + bob);
        ctx.closePath();
        ctx.fill();
      } else if (p.kind === 'a') {
        ctx.lineWidth = 4;
        ctx.strokeStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(p.x, p.y + bob + 2, 6, Math.PI, 0, true);
        ctx.stroke();
        ctx.fillStyle = '#ffd76b';
        ctx.fillRect(p.x - 9, p.y + 2 + bob, 5, 6);
        ctx.fillRect(p.x + 4, p.y + 2 + bob, 5, 6);
      } else {
        ctx.beginPath();
        ctx.moveTo(p.x, p.y - 10 + bob);
        ctx.quadraticCurveTo(p.x + 10, p.y + bob, p.x, p.y + 10 + bob);
        ctx.quadraticCurveTo(p.x - 10, p.y + bob, p.x, p.y - 10 + bob);
        ctx.fill();
        ctx.strokeStyle = dark;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y - 8 + bob);
        ctx.lineTo(p.x, p.y + 9 + bob);
        ctx.stroke();
      }
    }
  }

  function drawEnemies() {
    for (const e of level.enemies) {
      if (e.dead) continue;
      if (e.x + e.w < camera.x - 40 || e.x > camera.x + VW + 40) continue;
      const bob = Math.sin(e.anim * 6) * 2;
      const body = e.kind === 'chaser' ? (e.alert ? '#e06a9a' : '#c05cff') : '#ff7a59';
      const dark = e.kind === 'chaser' ? '#7b2cb8' : '#b4452c';
      ctx.fillStyle = dark;
      rr(e.x, e.y + bob, e.w, e.h, 9);
      ctx.fill();
      ctx.fillStyle = body;
      rr(e.x + 2, e.y + 2 + bob, e.w - 4, e.h - 6, 8);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(e.x + 9, e.y + 12 + bob, 4, 0, 6.28); ctx.fill();
      ctx.beginPath(); ctx.arc(e.x + 17, e.y + 12 + bob, 4, 0, 6.28); ctx.fill();
      ctx.fillStyle = '#0b111e';
      ctx.beginPath(); ctx.arc(e.x + 9 + (e.dir > 0 ? 1 : -1), e.y + 12 + bob, 2, 0, 6.28); ctx.fill();
      ctx.beginPath(); ctx.arc(e.x + 17 + (e.dir > 0 ? 1 : -1), e.y + 12 + bob, 2, 0, 6.28); ctx.fill();
      if (e.kind === 'chaser') {
        ctx.fillStyle = dark;
        ctx.beginPath(); ctx.moveTo(e.x + 4, e.y + 3 + bob); ctx.lineTo(e.x + 9, e.y - 6 + bob); ctx.lineTo(e.x + 13, e.y + 3 + bob); ctx.closePath(); ctx.fill();
        ctx.beginPath(); ctx.moveTo(e.x + 15, e.y + 3 + bob); ctx.lineTo(e.x + 20, e.y - 6 + bob); ctx.lineTo(e.x + 24, e.y + 3 + bob); ctx.closePath(); ctx.fill();
      } else {
        ctx.fillStyle = dark;
        for (let i = 0; i < 3; i++) {
          const x = e.x + 5 + i * 8;
          ctx.beginPath(); ctx.moveTo(x, e.y + 2 + bob); ctx.lineTo(x + 3, e.y - 5 + bob); ctx.lineTo(x + 6, e.y + 2 + bob); ctx.closePath(); ctx.fill();
        }
      }
    }
  }

  function drawPlayer() {
    const p = player;
    const flash = invuln > 0 && Math.floor(performance.now() / 60) % 2 === 0;
    if (flash) return;

    const sy = p.squash;
    const sx = 1 + (1 - sy) * 0.8;
    ctx.save();
    ctx.translate(p.x + p.w / 2, p.y + p.h);
    ctx.scale(p.facing < 0 ? -sx : sx, sy);

    if (shieldT > 0) {
      ctx.strokeStyle = 'rgba(63,184,255,0.85)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(0, -p.h / 2, p.w * 0.95, p.h * 0.78, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(63,184,255,0.10)';
      ctx.fill();
    }

    ctx.fillStyle = '#1f9cc6';
    rr(-p.w / 2, -p.h, p.w, p.h, 8);
    ctx.fill();
    ctx.fillStyle = '#46e0ff';
    rr(-p.w / 2 + 2, -p.h + 2, p.w - 4, p.h - 5, 7);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    rr(-p.w / 2 + 5, -p.h + 7, p.w - 10, 7, 3);
    ctx.fill();
    ctx.fillStyle = '#0b111e';
    ctx.fillRect(-p.w / 2 + 7, -p.h + 9, 3, 3);
    ctx.fillRect(-p.w / 2 + 13, -p.h + 9, 3, 3);

    ctx.fillStyle = '#1f9cc6';
    const leg = Math.sin(performance.now() / 90) * (p.grounded && Math.abs(p.vx) > 20 ? 3 : 0);
    ctx.fillRect(-8 + leg, -4, 6, 5);
    ctx.fillRect(2 - leg, -4, 6, 5);
    ctx.restore();
  }

  function drawParticles() {
    ctx.save();
    for (const p of particles) {
      ctx.globalAlpha = Math.max(0, Math.min(1, p.life / p.max));
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  // ------------------------------------------------------------------
  // HUD + screens
  // ------------------------------------------------------------------

  function text(str, x, y, size, color, align, weight) {
    ctx.fillStyle = color || '#ffffff';
    ctx.font = (weight || '700') + ' ' + size + 'px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
    ctx.textAlign = align || 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(str, x, y);
  }

  function drawHud() {
    if (!level) return;
    ctx.fillStyle = 'rgba(6,10,18,0.55)';
    ctx.fillRect(0, 0, 300, 96);

    text(level.def.name, 20, 26, 17, '#ffffff', 'left', '700');
    text(level.def.subtitle, 20, 46, 13, '#8c9bb4', 'left', '500');

    // Lives.
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = i < lives ? '#46e0ff' : 'rgba(255,255,255,0.15)';
      ctx.beginPath();
      ctx.arc(26 + i * 20, 68, 6, 0, 6.28);
      ctx.fill();
    }

    // Score / coins.
    text('SCORE ' + score, VW - 130, 26, 17, '#ffffff', 'right', '700');
    text('COINS ' + coins + '/' + totalCoins(), VW - 130, 48, 14, '#8c9bb4', 'right', '500');

    drawBuff(20, 96, 'SHIELD', shieldT, 12, '#3fb8ff');
    drawBuff(150, 96, 'MAGNET', magnetT, 12, '#ff5c8a');
    drawBuff(280, 96, 'FEATHER', featherT, 14, '#5ce0b0');

    // Pause button.
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    rr(pauseRect.x, pauseRect.y, pauseRect.w, pauseRect.h, 14);
    ctx.fill();
    text('II', pauseRect.x + pauseRect.w / 2, pauseRect.y + pauseRect.h / 2 + 1, 24, '#ffffff', 'center', '700');
  }

  let totalCoinsCache = null;
  function totalCoins() {
    if (!level) return 0;
    if (totalCoinsCache === null) totalCoinsCache = level.coins.length;
    return totalCoinsCache;
  }

  function drawBuff(x, y, label, remaining, duration, color) {
    if (remaining <= 0) return;
    ctx.fillStyle = 'rgba(8,13,21,0.82)';
    rr(x, y, 120, 30, 8);
    ctx.fill();
    ctx.fillStyle = color;
    rr(x + 6, y + 8, 14, 14, 4);
    ctx.fill();
    text(label, x + 26, y + 12, 11, '#ffffff', 'left', '700');
    text(Math.ceil(remaining) + 's', x + 26, y + 24, 10, '#8c9bb4', 'left', '600');
    ctx.fillStyle = 'rgba(255,255,255,0.15)';
    ctx.fillRect(x + 66, y + 22, 46, 3);
    ctx.fillStyle = color;
    ctx.fillRect(x + 66, y + 22, 46 * Math.max(0, Math.min(1, remaining / duration)), 3);
  }

  function drawIntroCard() {
    const a = Math.min(1, introT / 0.35);
    ctx.globalAlpha = a;
    ctx.fillStyle = 'rgba(9,14,24,0.85)';
    rr(VW / 2 - 230, 170, 460, 130, 14);
    ctx.fill();
    text(level.def.name.toUpperCase(), VW / 2, 212, 32, '#ffffff', 'center', '800');
    text('Reach the flag. Coins are optional.', VW / 2, 252, 17, '#8c9bb4', 'center', '500');
    text(level.def.subtitle, VW / 2, 278, 13, '#5f6e86', 'center', '500');
    ctx.globalAlpha = 1;
  }

  function drawBanner(label) {
    ctx.fillStyle = 'rgba(9,14,24,0.88)';
    rr(VW / 2 - 170, 200, 340, 76, 14);
    ctx.fill();
    text(label, VW / 2, 240, 28, '#ffffff', 'center', '800');
  }

  function buttonRect(x, y, w, h) { return { x, y, w, h }; }

  function drawButton(rect, label, primary) {
    ctx.fillStyle = primary ? '#46e0ff' : 'rgba(30,40,58,0.95)';
    rr(rect.x, rect.y, rect.w, rect.h, 10);
    ctx.fill();
    text(label, rect.x + rect.w / 2, rect.y + rect.h / 2 + 1, 19, primary ? '#0b111e' : '#ffffff', 'center', '700');
  }

  function menuButtons() {
    const list = [];
    list.push({ id: 'play', rect: buttonRect(VW / 2 - 130, 250, 260, 58), label: 'PLAY', primary: true });
    if (store.unlocked > 0) {
      list.push({ id: 'continue', rect: buttonRect(VW / 2 - 130, 318, 260, 46), label: 'CONTINUE  •  LV ' + Math.min(3, store.unlocked + 1) });
    }
    list.push({ id: 'mute', rect: buttonRect(VW / 2 - 130, 372, 260, 42), label: store.muted ? 'SOUND OFF' : 'SOUND ON' });
    return list;
  }

  function drawMenu() {
    const g = ctx.createLinearGradient(0, 0, 0, VH);
    g.addColorStop(0, '#101a2e');
    g.addColorStop(1, '#070b13');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, VW, VH);

    for (let i = 0; i < 7; i++) {
      ctx.fillStyle = i % 2 ? 'rgba(28,42,70,0.75)' : 'rgba(20,30,50,0.75)';
      ctx.beginPath();
      ctx.arc(120 + i * 190, VH - 30, 150, Math.PI, Math.PI * 2);
      ctx.fill();
    }

    text('SKYBOUND', VW / 2, 120, 78, '#ffffff', 'center', '800');
    text('Final capstone  •  browser demo', VW / 2, 180, 18, '#8c9bb4', 'center', '500');

    uiHit = menuButtons();
    for (const b of uiHit) drawButton(b.rect, b.label, b.primary);

    text('Best score ' + store.best, VW / 2, 440, 17, '#8c9bb4', 'center', '500');
    text('A/D or arrows to move  •  Space to jump  •  Esc to pause  •  M to mute', VW / 2, 480, 13, '#5f6e86', 'center', '500');
    text('On a phone: drag the left side to move, tap the right side to jump', VW / 2, 502, 13, '#5f6e86', 'center', '500');
    text('Browser demo of the Unity capstone build — same three levels and rules.', VW / 2, 528, 12, '#3f4c60', 'center', '500');
  }

  function overlayPage(title, lines, buttons) {
    ctx.fillStyle = 'rgba(3,6,11,0.82)';
    ctx.fillRect(0, 0, VW, VH);
    ctx.fillStyle = 'rgba(12,18,30,0.97)';
    rr(VW / 2 - 220, 150, 440, 250, 16);
    ctx.fill();
    text(title, VW / 2, 196, 30, '#ffffff', 'center', '800');
    lines.forEach((line, i) => text(line, VW / 2, 240 + i * 28, 17, '#8c9bb4', 'center', '500'));
    uiHit = buttons;
    for (const b of buttons) drawButton(b.rect, b.label, b.primary);
  }

  function drawPause() {
    overlayPage('PAUSED', [], [
      { id: 'resume', rect: buttonRect(VW / 2 - 130, 250, 260, 48), label: 'RESUME', primary: true },
      { id: 'restart', rect: buttonRect(VW / 2 - 130, 308, 260, 42), label: 'RESTART LEVEL' },
      { id: 'menu', rect: buttonRect(VW / 2 - 130, 358, 260, 42), label: 'MAIN MENU' }
    ]);
  }

  function drawGameOver() {
    overlayPage('OUT OF LIVES', ['Score ' + score + '     Best ' + Math.max(store.best, score)], [
      { id: 'retry', rect: buttonRect(VW / 2 - 130, 300, 260, 48), label: 'TRY AGAIN', primary: true },
      { id: 'menu', rect: buttonRect(VW / 2 - 130, 358, 260, 42), label: 'MAIN MENU' }
    ]);
  }

  function drawWin() {
    overlayPage('SKYBOUND COMPLETE', ['Final score ' + score + '     Best ' + store.best], [
      { id: 'again', rect: buttonRect(VW / 2 - 130, 300, 260, 48), label: 'PLAY AGAIN', primary: true },
      { id: 'menu', rect: buttonRect(VW / 2 - 130, 358, 260, 42), label: 'MAIN MENU' }
    ]);
  }

  function clickUI(x, y) {
    for (const b of uiHit) {
      if (x >= b.rect.x && x <= b.rect.x + b.rect.w && y >= b.rect.y && y <= b.rect.y + b.rect.h) {
        sfx('click');
        switch (b.id) {
          case 'play': startRun(0); break;
          case 'continue': startRun(Math.min(2, store.unlocked)); break;
          case 'mute': toggleMute(); break;
          case 'resume': resumeGame(); break;
          case 'restart': startLevel(levelIndex); break;
          case 'menu': state = 'menu'; uiHit = menuButtons(); break;
          case 'retry': lives = 3; startLevel(levelIndex); break;
          case 'again': startRun(0); break;
          default: break;
        }
        return;
      }
    }
  }

  function drawTouchHint() {
    if (!('ontouchstart' in window)) return;
    // Static hint only: the stick is drawn while dragging, below.
  }

  // Stick visual is drawn in screen space.
  function drawStick() {
    if (!input.stickActive) return;
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(input.stickOriginX, input.stickOriginY, 60, 0, 6.28);
    ctx.stroke();
    ctx.fillStyle = 'rgba(70,224,255,0.55)';
    ctx.beginPath();
    ctx.arc(input.stickX, input.stickY, 24, 0, 6.28);
    ctx.fill();
  }

  // ------------------------------------------------------------------
  // Loop
  // ------------------------------------------------------------------

  let last = performance.now();
  let acc = 0;

  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    acc += dt;
    const step = 1 / 120;
    let guard = 0;
    while (acc >= step && guard++ < 8) {
      update(step);
      acc -= step;
    }

    draw();
    if (state === 'playing' || state === 'intro') drawStick();
    drawTouchHint();

    requestAnimationFrame(frame);
  }

  // Public state for debugging from the console.
  window.skybound = { get state() { return state; }, get score() { return score; } };

  requestAnimationFrame((t) => { last = t; frame(t); });
})();
