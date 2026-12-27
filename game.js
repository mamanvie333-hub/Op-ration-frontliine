
(() => {
  'use strict';

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const radarCanvas = document.getElementById('radar');
  const radarCtx = radarCanvas.getContext('2d');
  const $ = (id) => document.getElementById(id);

  const WORLD = { w: 2400, h: 1800 };
  const PLAYER_RADIUS = 17;
  const TAU = Math.PI * 2;
  const rand = (min, max) => min + Math.random() * (max - min);
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const dist2 = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
  const angleTo = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);

  let viewW = innerWidth, viewH = innerHeight, dpr = 1;
  let camera = { x: 0, y: 0 };
  let running = false, paused = false, gameOver = false;
  let lastTime = 0, elapsed = 0, level = 1, kills = 0, waveRemaining = 0;
  let nextWaveTimer = 0, toastTimer = 0, muzzleTimer = 0, shake = 0;
  let enemies = [], bullets = [], particles = [], obstacles = [], decals = [];
  let player = { x: WORLD.w / 2, y: WORLD.h / 2, angle: 0, health: 100, maxHealth: 100, speed: 245, fireCooldown: 0, invulnerable: 0 };
  let input = { x: 0, y: 0, keys: new Set(), firing: false, mouseX: viewW / 2, mouseY: viewH / 2, mouseActive: false };
  let joystickPointer = null;
  let autoTarget = null;
  const AUTO_AIM_RANGE = 1550;
  let toast = 'ÉLIMINEZ LES HOSTILES';
  let audioCtx = null;

  function resize() {
    viewW = innerWidth; viewH = innerHeight; dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.floor(viewW * dpr); canvas.height = Math.floor(viewH * dpr);
    canvas.style.width = `${viewW}px`; canvas.style.height = `${viewH}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    camera.x = clamp(player.x - viewW / 2, 0, Math.max(0, WORLD.w - viewW));
    camera.y = clamp(player.y - viewH / 2, 0, Math.max(0, WORLD.h - viewH));
  }
  addEventListener('resize', resize, { passive: true });

  function makeWorld() {
    obstacles = [];
    decals = [];
    // Ruined compounds and supply crates provide visual cover and help define the arena.
    for (let i = 0; i < 27; i++) {
      const w = rand(70, 150), h = rand(55, 125);
      const x = rand(90, WORLD.w - w - 90), y = rand(100, WORLD.h - h - 100);
      if (Math.hypot(x + w / 2 - WORLD.w / 2, y + h / 2 - WORLD.h / 2) < 210) continue;
      obstacles.push({ x, y, w, h, type: Math.random() < .6 ? 'building' : 'debris', tone: Math.floor(rand(0, 3)) });
    }
    for (let i = 0; i < 350; i++) decals.push({ x: rand(0, WORLD.w), y: rand(0, WORLD.h), r: rand(1, 3), a: rand(.04, .13), type: Math.random() < .5 ? 0 : 1 });
  }

  function resetGame() {
    // Reset every piece of run state so a retry is identical to a fresh launch.
    level = 1; kills = 0; elapsed = 0; waveRemaining = 0;
    nextWaveTimer = 0; toastTimer = 0; muzzleTimer = 0; shake = 0;
    player = { x: WORLD.w / 2, y: WORLD.h / 2, angle: -Math.PI / 2, health: 100, maxHealth: 100, speed: 245, fireCooldown: 0, invulnerable: 0 };
    enemies = []; bullets = []; particles = []; autoTarget = null;
    input.x = 0; input.y = 0; input.firing = false; input.keys.clear();
    input.mouseX = viewW / 2; input.mouseY = viewH / 2; input.mouseActive = false;
    joystickPointer = null;
    $('stick-knob').style.left = '50%'; $('stick-knob').style.top = '50%';
    $('pause-btn').textContent = 'Ⅱ';
    $('level-flash').classList.add('hidden');
    $('mission-toast').style.opacity = '1';
    $('crosshair').classList.remove('locked');
    $('aim-status').classList.remove('locked');
    $('aim-status').querySelector('strong').textContent = 'RECHERCHE';
    makeWorld(); resize(); spawnWave(); updateHUD();
  }

  function spawnWave() {
    const count = Math.min(5 + (level - 1) * 2, 26);
    waveRemaining = count;
    for (let i = 0; i < count; i++) {
      const edge = Math.floor(Math.random() * 4);
      let x = edge === 0 ? rand(50, WORLD.w - 50) : edge === 1 ? 65 : edge === 2 ? rand(50, WORLD.w - 50) : WORLD.w - 65;
      let y = edge === 1 ? rand(50, WORLD.h - 50) : edge === 3 ? rand(50, WORLD.h - 50) : edge === 0 ? 65 : WORLD.h - 65;
      if (Math.hypot(x - player.x, y - player.y) < 470) { x = clamp(x + (x < player.x ? -500 : 500), 45, WORLD.w - 45); y = clamp(y + (y < player.y ? -350 : 350), 45, WORLD.h - 45); }
      const roll = Math.random();
      let type = 'grunt';
      if (level >= 2 && roll > .73) type = 'scout';
      if (level >= 3 && roll > .82) type = 'heavy';
      if (level >= 4 && roll > .89) type = 'sniper';
      if (level >= 6 && roll > .64) type = ['scout', 'heavy', 'sniper'][Math.floor(Math.random() * 3)];
      const specs = {
        grunt: { hp: 42, speed: 92, range: 300, rate: 1.55, damage: 7, radius: 14, color: '#d18b58' },
        scout: { hp: 28, speed: 155, range: 215, rate: 1.2, damage: 5, radius: 11, color: '#e6c66d' },
        heavy: { hp: 105, speed: 57, range: 350, rate: 1.9, damage: 13, radius: 19, color: '#b86a55' },
        sniper: { hp: 38, speed: 68, range: 570, rate: 2.4, damage: 16, radius: 13, color: '#b7a1d8' }
      }[type];
      const scale = 1 + (level - 1) * .16;
      enemies.push({ x, y, type, hp: specs.hp * scale, maxHp: specs.hp * scale, speed: specs.speed * (1 + (level - 1) * .035), range: specs.range, rate: Math.max(.72, specs.rate - (level - 1) * .035), damage: specs.damage * (1 + (level - 1) * .13), radius: specs.radius, color: specs.color, angle: 0, cooldown: rand(.5, 1.8), hitFlash: 0, strafe: Math.random() < .5 ? -1 : 1 });
    }
    toast = level === 1 ? 'ÉLIMINEZ LES HOSTILES' : 'NOUVELLE VAGUE · HOSTILES RENFORCÉS';
    $('objective-text').textContent = toast;
    $('wave-text').textContent = `VAGUE ${String(level).padStart(2, '0')} · ${String(count).padStart(2, '0')} HOSTILES`;
    toastTimer = 3.2;
    updateHUD();
  }

  function addParticles(x, y, color, amount = 5, speed = 100) {
    for (let i = 0; i < amount; i++) {
      const a = rand(0, TAU), v = rand(speed * .3, speed);
      particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: rand(.2, .5), maxLife: .5, size: rand(1.5, 3.5), color });
    }
  }

  function soundShot(enemy = false) {
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const osc = audioCtx.createOscillator(), gain = audioCtx.createGain();
      osc.type = 'triangle'; osc.frequency.setValueAtTime(enemy ? 180 : 380, audioCtx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(enemy ? 70 : 130, audioCtx.currentTime + .065);
      gain.gain.setValueAtTime(enemy ? .025 : .018, audioCtx.currentTime); gain.gain.exponentialRampToValueAtTime(.001, audioCtx.currentTime + .07);
      osc.connect(gain); gain.connect(audioCtx.destination); osc.start(); osc.stop(audioCtx.currentTime + .075);
    } catch (_) { /* Audio is optional; the game remains playable without it. */ }
  }

  function selectAutoTarget() {
    // Lock onto the nearest living enemy inside the tactical auto-aim radius.
    let best = null;
    let bestDistance = AUTO_AIM_RANGE * AUTO_AIM_RANGE;
    for (const enemy of enemies) {
      const d2 = dist2(enemy, player);
      if (d2 < bestDistance) { bestDistance = d2; best = enemy; }
    }
    // A small amount of target hysteresis avoids flickering between two nearby enemies.
    if (autoTarget && enemies.includes(autoTarget) && dist2(autoTarget, player) <= bestDistance * 1.18) {
      return autoTarget;
    }
    return best;
  }

  function firePlayer() {
    if (player.fireCooldown > 0 || !running || paused || gameOver) return;
    const a = player.angle + rand(-.025, .025);
    const sx = player.x + Math.cos(a) * 22, sy = player.y + Math.sin(a) * 22;
    bullets.push({ x: sx, y: sy, vx: Math.cos(a) * 790, vy: Math.sin(a) * 790, life: 1.15, owner: 'player', damage: 27 + Math.min(9, level * .4), radius: 3 });
    player.fireCooldown = .14; muzzleTimer = .055;
    addParticles(sx, sy, '#f2d988', 2, 65); soundShot(false);
  }

  function fireEnemy(enemy) {
    const a = angleTo(enemy, player) + rand(-.045, .045) * (enemy.type === 'sniper' ? .35 : 1);
    const speed = enemy.type === 'sniper' ? 520 : enemy.type === 'heavy' ? 320 : 390;
    const sx = enemy.x + Math.cos(a) * (enemy.radius + 7), sy = enemy.y + Math.sin(a) * (enemy.radius + 7);
    bullets.push({ x: sx, y: sy, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, life: 2.2, owner: 'enemy', damage: enemy.damage, radius: enemy.type === 'heavy' ? 4 : 3 });
    addParticles(sx, sy, '#ff9b75', 2, 45); soundShot(true);
  }

  function update(dt) {
    elapsed += dt;
    player.fireCooldown = Math.max(0, player.fireCooldown - dt);
    player.invulnerable = Math.max(0, player.invulnerable - dt);
    muzzleTimer = Math.max(0, muzzleTimer - dt);
    toastTimer = Math.max(0, toastTimer - dt);
    shake = Math.max(0, shake - dt * 18);

    let mx = input.x, my = input.y;
    if (input.keys.has('w') || input.keys.has('arrowup') || input.keys.has('z')) my -= 1;
    if (input.keys.has('s') || input.keys.has('arrowdown')) my += 1;
    if (input.keys.has('a') || input.keys.has('arrowleft') || input.keys.has('q')) mx -= 1;
    if (input.keys.has('d') || input.keys.has('arrowright')) mx += 1;
    const mag = Math.hypot(mx, my);
    if (mag > 1) { mx /= mag; my /= mag; }
    const oldX = player.x, oldY = player.y;
    player.x = clamp(player.x + mx * player.speed * dt, PLAYER_RADIUS, WORLD.w - PLAYER_RADIUS);
    player.y = clamp(player.y + my * player.speed * dt, PLAYER_RADIUS, WORLD.h - PLAYER_RADIUS);
    for (const o of obstacles) {
      if (player.x + PLAYER_RADIUS > o.x && player.x - PLAYER_RADIUS < o.x + o.w && player.y + PLAYER_RADIUS > o.y && player.y - PLAYER_RADIUS < o.y + o.h) {
        player.x = oldX; player.y = oldY; break;
      }
    }

    autoTarget = selectAutoTarget();
    if (autoTarget) {
      const desiredAngle = angleTo(player, autoTarget);
      const angleDelta = Math.atan2(Math.sin(desiredAngle - player.angle), Math.cos(desiredAngle - player.angle));
      player.angle += angleDelta * Math.min(1, dt * 22);
    } else if (input.mouseActive && !('ontouchstart' in window)) {
      player.angle = Math.atan2(input.mouseY - (player.y - camera.y), input.mouseX - (player.x - camera.x));
    } else if (Math.hypot(mx, my) > .12 && !input.firing) {
      player.angle = Math.atan2(my, mx);
    }
    const aimStatus = $('aim-status');
    aimStatus.classList.toggle('locked', Boolean(autoTarget));
    aimStatus.querySelector('strong').textContent = autoTarget ? 'CIBLE' : 'RECHERCHE';
    if (input.firing || input.keys.has(' ') || input.keys.has('enter')) firePlayer();

    camera.x = clamp(player.x - viewW / 2, 0, Math.max(0, WORLD.w - viewW));
    camera.y = clamp(player.y - viewH / 2, 0, Math.max(0, WORLD.h - viewH));

    for (let i = enemies.length - 1; i >= 0; i--) {
      const e = enemies[i], d = Math.sqrt(dist2(e, player));
      e.angle = angleTo(e, player); e.cooldown -= dt; e.hitFlash = Math.max(0, e.hitFlash - dt);
      let move = 0;
      if (e.type === 'scout') move = 1;
      else if (e.type === 'heavy') move = d > e.range * .72 ? 1 : .15;
      else if (e.type === 'sniper') move = d > e.range * .84 ? 1 : d < e.range * .55 ? -1 : 0;
      else move = d > e.range * .72 ? 1 : d < e.range * .43 ? -1 : 0;
      let vx = Math.cos(e.angle) * move, vy = Math.sin(e.angle) * move;
      if (e.type !== 'scout' && Math.abs(move) < .5) { vx += Math.cos(e.angle + Math.PI / 2) * e.strafe * .22; vy += Math.sin(e.angle + Math.PI / 2) * e.strafe * .22; }
      const nx = e.x + vx * e.speed * dt, ny = e.y + vy * e.speed * dt;
      e.x = clamp(nx, 20, WORLD.w - 20); e.y = clamp(ny, 20, WORLD.h - 20);
      if (e.cooldown <= 0 && d < e.range * 1.25) { fireEnemy(e); e.cooldown = e.rate * rand(.78, 1.2); }
      if (d < e.radius + PLAYER_RADIUS + 2 && player.invulnerable <= 0) damagePlayer(e.type === 'scout' ? 12 : 8);
    }

    for (let i = bullets.length - 1; i >= 0; i--) {
      const b = bullets[i]; b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
      let remove = b.life <= 0 || b.x < 0 || b.y < 0 || b.x > WORLD.w || b.y > WORLD.h;
      if (!remove && b.owner === 'player') {
        for (let j = enemies.length - 1; j >= 0; j--) {
          const e = enemies[j];
          if (Math.hypot(e.x - b.x, e.y - b.y) < e.radius + b.radius + 2) {
            e.hp -= b.damage; e.hitFlash = .09; addParticles(b.x, b.y, '#f2d988', 3, 55); remove = true;
            if (e.hp <= 0) { addParticles(e.x, e.y, e.color, 13, 145); enemies.splice(j, 1); kills++; updateHUD(); }
            break;
          }
        }
      } else if (!remove && b.owner === 'enemy' && Math.hypot(player.x - b.x, player.y - b.y) < PLAYER_RADIUS + b.radius + 2) {
        damagePlayer(b.damage); addParticles(b.x, b.y, '#ff886b', 5, 80); remove = true;
      }
      if (remove) bullets.splice(i, 1);
    }

    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i]; p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= .97; p.vy *= .97; p.life -= dt;
      if (p.life <= 0) particles.splice(i, 1);
    }

    if (enemies.length === 0 && nextWaveTimer <= 0) {
      nextWaveTimer = 2.2;
      toast = 'ZONE SÉCURISÉE'; $('objective-text').textContent = toast; $('wave-text').textContent = 'PRÉPAREZ-VOUS À LA SUITE'; toastTimer = 2.2;
    }
    if (nextWaveTimer > 0) {
      nextWaveTimer -= dt;
      if (nextWaveTimer <= 0 && running && !gameOver) {
        level++; player.health = Math.min(100, player.health + 12); spawnWave();
        $('level-flash-value').textContent = String(level).padStart(2, '0');
        $('level-flash').classList.remove('hidden');
        setTimeout(() => $('level-flash').classList.add('hidden'), 1050);
      }
    }
  }

  function damagePlayer(amount) {
    if (player.invulnerable > 0 || gameOver) return;
    player.health = Math.max(0, player.health - amount); player.invulnerable = .42; shake = 5;
    addParticles(player.x, player.y, '#fa7867', 8, 95); updateHUD();
    if (player.health <= 0) endGame();
  }

  function updateHUD() {
    $('level-value').textContent = String(level).padStart(2, '0');
    $('kills-value').textContent = kills;
    $('health-value').textContent = `${Math.ceil(player.health)}%`;
    $('health-fill').style.width = `${player.health}%`;
    $('health-fill').style.background = player.health < 30 ? '#ff665b' : 'var(--lime)';
  }

  function endGame() {
    gameOver = true; running = false; paused = false;
    stopFire();
    input.keys.clear();
    resetJoystick();
    $('pause-screen').classList.add('hidden');
    $('final-stats').textContent = `Niveau atteint : ${level} · Éliminations : ${kills}`;
    $('gameover-screen').classList.remove('hidden');
  }

  function drawGround() {
    ctx.fillStyle = '#27362c'; ctx.fillRect(0, 0, WORLD.w, WORLD.h);
    // Broad dirt bands and subtle tactical grid.
    for (let y = 0; y < WORLD.h; y += 120) {
      ctx.fillStyle = (y / 120) % 2 ? '#2b392e' : '#29372d'; ctx.fillRect(0, y, WORLD.w, 60);
    }
    ctx.strokeStyle = '#b6c99b0a'; ctx.lineWidth = 1;
    for (let x = 0; x <= WORLD.w; x += 100) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, WORLD.h); ctx.stroke(); }
    for (let y = 0; y <= WORLD.h; y += 100) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(WORLD.w, y); ctx.stroke(); }
    for (const d of decals) { ctx.globalAlpha = d.a; ctx.fillStyle = d.type ? '#a8a887' : '#101b16'; ctx.beginPath(); ctx.arc(d.x, d.y, d.r, 0, TAU); ctx.fill(); }
    ctx.globalAlpha = 1;
    // Worn paths.
    ctx.strokeStyle = '#b9a8780b'; ctx.lineWidth = 42; ctx.setLineDash([70, 60]);
    ctx.beginPath(); ctx.moveTo(100, 1320); ctx.bezierCurveTo(700, 1150, 900, 650, 1500, 680); ctx.bezierCurveTo(1850, 700, 1900, 300, 2280, 180); ctx.stroke(); ctx.setLineDash([]);
    // World boundary.
    ctx.strokeStyle = '#d8f36a55'; ctx.lineWidth = 5; ctx.strokeRect(2, 2, WORLD.w - 4, WORLD.h - 4);
  }

  function drawObstacles() {
    for (const o of obstacles) {
      if (o.x + o.w < camera.x - 50 || o.x > camera.x + viewW + 50 || o.y + o.h < camera.y - 50 || o.y > camera.y + viewH + 50) continue;
      if (o.type === 'building') {
        ctx.fillStyle = '#17231d'; ctx.fillRect(o.x + 7, o.y + 9, o.w, o.h);
        ctx.fillStyle = ['#59604b', '#66634e', '#4f5d4d'][o.tone]; ctx.fillRect(o.x, o.y, o.w, o.h);
        ctx.fillStyle = '#77806a'; ctx.fillRect(o.x + 5, o.y + 5, o.w - 10, 8);
        ctx.fillStyle = '#38463a'; ctx.fillRect(o.x + 12, o.y + 18, o.w - 24, o.h - 30);
        ctx.strokeStyle = '#9c9b7455'; ctx.lineWidth = 2; ctx.strokeRect(o.x + 5, o.y + 5, o.w - 10, o.h - 10);
        ctx.fillStyle = '#1b2820'; ctx.fillRect(o.x + o.w * .42, o.y + o.h - 14, o.w * .2, 14);
        // rooftop details
        ctx.fillStyle = '#8b8b6d'; ctx.fillRect(o.x + o.w * .18, o.y + o.h * .28, 13, 13);
        ctx.fillRect(o.x + o.w * .7, o.y + o.h * .58, 17, 7);
      } else {
        ctx.fillStyle = '#18231c'; ctx.fillRect(o.x + 5, o.y + 7, o.w, o.h);
        ctx.fillStyle = '#555a49'; ctx.fillRect(o.x, o.y, o.w, o.h);
        ctx.fillStyle = '#77775e'; ctx.fillRect(o.x + 8, o.y + 7, o.w * .42, 7);
        ctx.fillStyle = '#343e32'; ctx.fillRect(o.x + o.w * .56, o.y + o.h * .45, o.w * .3, o.h * .35);
      }
      ctx.fillStyle = '#d2d6a0'; ctx.globalAlpha = .16; ctx.fillRect(o.x - 2, o.y + o.h + 2, o.w + 5, 3); ctx.globalAlpha = 1;
    }
  }

  function drawSoldier(x, y, angle, color, radius, isPlayer, flash = false, type = 'grunt', hpRatio = 1) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(angle);
    // Ground shadow
    ctx.fillStyle = '#0b120f99'; ctx.beginPath(); ctx.ellipse(1, 5, radius * 1.35, radius * .95, 0, 0, TAU); ctx.fill();
    // Legs / backpack
    ctx.fillStyle = isPlayer ? '#3e5940' : '#3c4036'; ctx.fillRect(-radius * .78, -radius * .72, radius * 1.5, radius * 1.44);
    ctx.fillStyle = isPlayer ? '#273d31' : '#34372f'; ctx.fillRect(-radius * .9, -radius * .5, radius * .48, radius);
    // Body
    ctx.fillStyle = flash ? '#fff6ce' : color; ctx.beginPath(); ctx.ellipse(0, 0, radius * .92, radius * .72, 0, 0, TAU); ctx.fill();
    ctx.strokeStyle = '#0b1510aa'; ctx.lineWidth = 2; ctx.stroke();
    // Helmet
    ctx.fillStyle = isPlayer ? '#d8f36a' : (type === 'heavy' ? '#6e4f43' : '#77775b');
    ctx.beginPath(); ctx.arc(radius * .38, 0, radius * .47, -Math.PI / 2, Math.PI / 2); ctx.fill();
    ctx.fillStyle = '#17231c'; ctx.fillRect(radius * .45, -radius * .19, radius * .37, radius * .38);
    // Rifle
    ctx.fillStyle = '#202923'; ctx.fillRect(radius * .55, -2.4, radius * 1.22, 4.8);
    ctx.fillStyle = '#9da18a'; ctx.fillRect(radius * 1.3, -1, radius * .35, 2);
    if (isPlayer && muzzleTimer > 0) { ctx.fillStyle = '#fff0ae'; ctx.beginPath(); ctx.moveTo(radius * 1.85, 0); ctx.lineTo(radius * 2.5, -5); ctx.lineTo(radius * 2.35, 0); ctx.lineTo(radius * 2.5, 5); ctx.closePath(); ctx.fill(); }
    if (type === 'heavy') { ctx.fillStyle = '#725548'; ctx.fillRect(-radius * .5, -radius * .94, radius * 1.45, 5); }
    ctx.restore();
    if (!isPlayer && type === 'heavy') {
      const w = 30, pct = clamp(hpRatio, 0, 1);
      ctx.fillStyle = '#17231d'; ctx.fillRect(x - w / 2, y - radius - 10, w, 3);
      ctx.fillStyle = '#d8f36a'; ctx.fillRect(x - w / 2, y - radius - 10, w * pct, 3);
    }
  }

  function drawEntities() {
    for (const b of bullets) {
      ctx.strokeStyle = b.owner === 'player' ? '#fff0a2' : '#ff8269'; ctx.lineWidth = b.owner === 'player' ? 2.4 : 2.8;
      ctx.globalAlpha = .85; ctx.beginPath(); ctx.moveTo(b.x - b.vx * .018, b.y - b.vy * .018); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.globalAlpha = 1;
      ctx.fillStyle = b.owner === 'player' ? '#fff4bc' : '#ff8c70'; ctx.beginPath(); ctx.arc(b.x, b.y, b.radius, 0, TAU); ctx.fill();
    }
    for (const e of enemies) {
      drawSoldier(e.x, e.y, e.angle, e.color, e.radius, false, e.hitFlash > 0, e.type, e.hp / e.maxHp);
      if (e.type === 'grunt' || e.type === 'scout' || e.type === 'sniper') {
        ctx.fillStyle = '#111b16aa'; ctx.fillRect(e.x - 12, e.y - e.radius - 9, 24, 2);
        ctx.fillStyle = '#ed9a68'; ctx.fillRect(e.x - 12, e.y - e.radius - 9, 24 * clamp(e.hp / e.maxHp, 0, 1), 2);
      }
    }
    if (autoTarget && enemies.includes(autoTarget)) {
      const pulse = 2 + Math.sin(elapsed * 9) * 2;
      ctx.save();
      ctx.strokeStyle = '#d8f36a'; ctx.lineWidth = 2; ctx.setLineDash([5, 4]);
      ctx.beginPath(); ctx.arc(autoTarget.x, autoTarget.y, autoTarget.radius + 10 + pulse, 0, TAU); ctx.stroke();
      ctx.setLineDash([]); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(autoTarget.x - 5, autoTarget.y); ctx.lineTo(autoTarget.x + 5, autoTarget.y);
      ctx.moveTo(autoTarget.x, autoTarget.y - 5); ctx.lineTo(autoTarget.x, autoTarget.y + 5); ctx.stroke();
      ctx.restore();
    }
    for (const p of particles) { ctx.globalAlpha = clamp(p.life / p.maxLife, 0, 1); ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, TAU); ctx.fill(); }
    ctx.globalAlpha = 1;
    if (player.invulnerable <= 0 || Math.floor(elapsed * 18) % 2 === 0) drawSoldier(player.x, player.y, player.angle, '#637c51', PLAYER_RADIUS, true);
  }

  function drawRadar() {
    const w = radarCanvas.width, h = radarCanvas.height;
    radarCtx.clearRect(0, 0, w, h); radarCtx.fillStyle = '#14221b'; radarCtx.fillRect(0, 0, w, h);
    radarCtx.strokeStyle = '#d8f36a13'; radarCtx.lineWidth = 1;
    for (let i = 0; i <= 6; i++) { const p = i * w / 6; radarCtx.beginPath(); radarCtx.moveTo(p, 0); radarCtx.lineTo(p, h); radarCtx.stroke(); radarCtx.beginPath(); radarCtx.moveTo(0, p); radarCtx.lineTo(w, p); radarCtx.stroke(); }
    const sx = w / WORLD.w, sy = h / WORLD.h;
    radarCtx.fillStyle = '#69735b';
    for (const o of obstacles) radarCtx.fillRect(o.x * sx, o.y * sy, Math.max(1, o.w * sx), Math.max(1, o.h * sy));
    // Radar sweep
    const sweep = (elapsed * .55) % TAU;
    radarCtx.strokeStyle = '#d8f36a55'; radarCtx.lineWidth = 1; radarCtx.beginPath(); radarCtx.moveTo(player.x * sx, player.y * sy); radarCtx.lineTo((player.x + Math.cos(sweep) * 300) * sx, (player.y + Math.sin(sweep) * 300) * sy); radarCtx.stroke();
    for (const e of enemies) { radarCtx.fillStyle = '#ff6258'; radarCtx.beginPath(); radarCtx.arc(e.x * sx, e.y * sy, e.type === 'heavy' ? 3.5 : 2.5, 0, TAU); radarCtx.fill(); }
    radarCtx.fillStyle = '#eaff7c'; radarCtx.beginPath(); radarCtx.arc(player.x * sx, player.y * sy, 4, 0, TAU); radarCtx.fill();
    radarCtx.strokeStyle = '#eaff7c'; radarCtx.lineWidth = 1.2; radarCtx.beginPath(); radarCtx.moveTo(player.x * sx, player.y * sy); radarCtx.lineTo((player.x + Math.cos(player.angle) * 58) * sx, (player.y + Math.sin(player.angle) * 58) * sy); radarCtx.stroke();
    // Current camera frame
    radarCtx.strokeStyle = '#eaff7c77'; radarCtx.lineWidth = 1; radarCtx.strokeRect(camera.x * sx, camera.y * sy, viewW * sx, viewH * sy);
    radarCtx.strokeStyle = '#b8cc9d55'; radarCtx.strokeRect(.5, .5, w - 1, h - 1);
  }

  function render() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, viewW, viewH);
    const sx = shake ? rand(-shake, shake) : 0, sy = shake ? rand(-shake, shake) : 0;
    ctx.save(); ctx.translate(-camera.x + sx, -camera.y + sy);
    drawGround(); drawObstacles(); drawEntities();
    ctx.restore();
    drawRadar();
    if (toastTimer <= 0 && $('mission-toast').style.opacity !== '0') $('mission-toast').style.opacity = '.55';
    else $('mission-toast').style.opacity = '1';
    if (autoTarget && enemies.includes(autoTarget)) {
      $('crosshair').style.left = `${autoTarget.x - camera.x}px`;
      $('crosshair').style.top = `${autoTarget.y - camera.y}px`;
      $('crosshair').classList.add('locked');
    } else {
      $('crosshair').style.left = `${viewW / 2 + Math.cos(player.angle) * 90}px`;
      $('crosshair').style.top = `${viewH / 2 + Math.sin(player.angle) * 90}px`;
      $('crosshair').classList.remove('locked');
    }
  }

  function frame(time) {
    const dt = Math.min((time - lastTime) / 1000 || 0, .033); lastTime = time;
    if (running && !paused && !gameOver) update(dt);
    render();
    requestAnimationFrame(frame);
  }

  function setJoystick(clientX, clientY) {
    const rect = $('joystick').getBoundingClientRect();
    const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
    let dx = clientX - cx, dy = clientY - cy;
    const max = rect.width * .32, len = Math.hypot(dx, dy);
    if (len > max) { dx = dx / len * max; dy = dy / len * max; }
    $('stick-knob').style.left = `calc(50% + ${dx}px)`;
    $('stick-knob').style.top = `calc(50% + ${dy}px)`;
    input.x = dx / max; input.y = dy / max;
  }
  function resetJoystick() { joystickPointer = null; input.x = 0; input.y = 0; $('stick-knob').style.left = '50%'; $('stick-knob').style.top = '50%'; }

  const joystick = $('joystick');
  joystick.addEventListener('pointerdown', (e) => { e.preventDefault(); joystickPointer = e.pointerId; joystick.setPointerCapture(e.pointerId); setJoystick(e.clientX, e.clientY); });
  joystick.addEventListener('pointermove', (e) => { if (e.pointerId === joystickPointer) setJoystick(e.clientX, e.clientY); });
  joystick.addEventListener('pointerup', (e) => { if (e.pointerId === joystickPointer) resetJoystick(); });
  joystick.addEventListener('pointercancel', resetJoystick);

  const fireBtn = $('fire-btn');
  fireBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); input.firing = true; fireBtn.classList.add('firing'); fireBtn.setPointerCapture(e.pointerId); });
  const stopFire = () => { input.firing = false; fireBtn.classList.remove('firing'); };
  fireBtn.addEventListener('pointerup', stopFire); fireBtn.addEventListener('pointercancel', stopFire); fireBtn.addEventListener('lostpointercapture', stopFire);

  addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    if (!running && (k === 'enter' || k === ' ')) { e.preventDefault(); startGame(); return; }
    if ([' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) e.preventDefault();
    input.keys.add(k);
    if (k === 'escape' && running && !gameOver) togglePause();
  });
  addEventListener('keyup', (e) => input.keys.delete(e.key.toLowerCase()));
  addEventListener('blur', () => { input.keys.clear(); stopFire(); if (joystickPointer !== null) resetJoystick(); });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse') { input.mouseActive = true; input.mouseX = e.clientX; input.mouseY = e.clientY; }
  });
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button === 0) { input.firing = true; input.mouseActive = true; input.mouseX = e.clientX; input.mouseY = e.clientY; }
  });
  addEventListener('pointerup', (e) => { if (e.pointerType === 'mouse') input.firing = false; });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  function togglePause() {
    if (!running || gameOver) return;
    paused = !paused;
    $('pause-screen').classList.toggle('hidden', !paused);
    $('pause-btn').textContent = paused ? '▶' : 'Ⅱ';
    if (paused) stopFire();
  }
  $('pause-btn').addEventListener('click', togglePause);
  $('resume-btn').addEventListener('click', togglePause);
  $('fullscreen-btn').addEventListener('click', async () => {
    try {
      if (!document.fullscreenElement) await $('game-shell').requestFullscreen?.();
      else await document.exitFullscreen?.();
    } catch (_) { /* Fullscreen may be unavailable in some mobile browsers. */ }
  });
  function beginNewRun(forceRestart = false) {
    // A restart is allowed after game over; an accidental extra click during play is ignored.
    if (!forceRestart && running && !paused && !gameOver) return;

    stopFire();
    resetJoystick();
    running = false; paused = false; gameOver = false;
    input.keys.clear(); input.firing = false;
    $('start-screen').classList.add('hidden');
    $('pause-screen').classList.add('hidden');
    $('gameover-screen').classList.add('hidden');

    resetGame();
    running = true;
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    // Fullscreen is optional: browsers may reject it when not directly user-triggered.
    if (document.documentElement.requestFullscreen && !document.fullscreenElement && matchMedia('(pointer: coarse)').matches) {
      document.documentElement.requestFullscreen().catch(() => {});
    }
  }
  function startGame() { beginNewRun(false); }
  function restartGame() { beginNewRun(true); }
  function bindStartButton(button, action) {
    // Native click covers mouse, touch-generated clicks, keyboard and assistive input.
    // Avoid combining pointerup and click: some mobile browsers dispatch both for one tap.
    button.type = 'button';
    button.addEventListener('click', (e) => { e.preventDefault(); action(); });
  }
  bindStartButton($('start-btn'), startGame);
  bindStartButton($('restart-btn'), restartGame);

  makeWorld(); resize(); updateHUD(); requestAnimationFrame((t) => { lastTime = t; frame(t); });
})();

  