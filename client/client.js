// - Input capture (WASD/Arrows/Space)
// - Canvas render with camera
// - High-DPI safe, resizes with window

// ---------------------- Canvas setup ----------------------
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d', { alpha: false });
ctx.imageSmoothingEnabled = false;

function resizeCanvasToDisplaySize() {
  const dpr = window.devicePixelRatio || 1;
  const r = canvas.getBoundingClientRect();
  const w = Math.max(1, Math.floor(r.width  * dpr));
  const h = Math.max(1, Math.floor(r.height * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w; canvas.height = h;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); // draw in CSS pixels
  }
}
resizeCanvasToDisplaySize();
addEventListener('resize', resizeCanvasToDisplaySize);

// ---------------------- Game State Management ----------------------
let gameStarted = false;
let ws = null;

let myId = null;
let map = null;         // {width,height,platforms[],spawn}
let seq = 0;            // local input sequence
let lastSnapshotTime = 0;

const hudNet = document.getElementById('net');
const hudFps = document.getElementById('fps');
const startScreen = document.getElementById('start-screen');
const startButton = document.getElementById('start-button');
const playerNameInput = document.getElementById('player-name');
const gameOverScreen = document.getElementById('game-over-screen');
const tryAgainButton = document.getElementById('try-again-button');

// Ping/latency
let rttMs = null;
let lastPingAt = 0;
const PING_EVERY_MS = 5000;

// ---------------------- Start Game Logic ----------------------
function startGame() {
  if (gameStarted) return;

  gameStarted = true;
  const playerName = playerNameInput.value.trim() || 'Player';

  // Hide start screen
  startScreen.classList.add('hidden');

  // Initialize WebSocket connection
  const wsUrl = `ws://${location.host}/ws`;
  ws = new WebSocket(wsUrl);

  // Setup WebSocket event handlers
  setupWebSocketHandlers(playerName);

  // Start the game loop
  requestAnimationFrame(pump);
}

function setupWebSocketHandlers(playerName) {
  ws.onopen = () => {
    console.log('🔗 WebSocket connected successfully');
    hudNet.textContent = 'connected';
    ws.send(JSON.stringify({ type: 'join', name: playerName }));
  };

  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);

    if (msg.type === 'welcome') {
      console.log('🎮 Received welcome message:', msg);
      console.log('🔍 NPCs in welcome message:', msg.npcs);
      myId = msg.id;
      map = msg.map;

      // seed my player
      upsertPlayer({ id: myId, n: playerName, x: msg.you.x, y: msg.you.y, vx:0, vy:0, a:0 });

      // Initialize NPCs from welcome message
      if (msg.npcs && msg.npcs.length > 0) {
        console.log('Initializing ${msg.npcs.length} NPCs from welcome message');
        for (const npcData of msg.npcs) {
          console.log(`Adding NPC: ${npcData.id} (${npcData.name}) at (${npcData.x}, ${npcData.y})`);
          const npc = { ...npcData, rx: npcData.x, ry: npcData.y };
          npcs.set(npcData.id, npc);

          // Create animator for new NPC based on its type
          if (typeof createAnimatorForEntity !== 'undefined') {
            console.log(`Creating animator for NPC ${npcData.id} of type ${npcData.type || npcData.id}`);
            npcAnimators.set(npcData.id, createAnimatorForEntity(npcData.type || npcData.id, npcData.id));
          }
        }
        console.log('Successfully initialized ${npcs.size} NPCs');
      } else {
        console.log('No NPCs found in welcome message');
      }

      return;
    }

    if (msg.type === 'snapshot') {
      lastSnapshotTime = msg.t;

      // upsert players
      const seen = new Set();
      for (const s of msg.players) {
        const p = upsertPlayer(s);
        seen.add(p.id);

        // simple smoothing for render position (others only)
        if (p.id !== myId) {
          p.rx = p.rx === undefined ? p.x : lerp(p.rx, p.x, 0.25);
          p.ry = p.ry === undefined ? p.y : lerp(p.ry, p.y, 0.25);
        }

        // Check if this is my player and if they died
        if (p.id === myId && p.isDead && !gameOverScreen.classList.contains('visible')) {
          showGameOverScreen();
        }
      }
      // remove disconnected
      for (const id of [...players.keys()]) {
        if (!seen.has(id)) {
          players.delete(id);
          playerAnimators.delete(id); // Clean up animator too
        }
      }

      // update NPCs
      if (msg.npcs && msg.npcs.length > 0) {
        console.log(`Received ${msg.npcs.length} NPCs in snapshot`);
        const seenNPCs = new Set();
        for (const npcData of msg.npcs) {
          let npc = npcs.get(npcData.id);
          if (!npc) {
            npc = { ...npcData, rx: npcData.x, ry: npcData.y };
            npcs.set(npcData.id, npc);

            // Create animator for new NPC based on its type
            if (typeof createAnimatorForEntity !== 'undefined') {
              console.log(`Creating animator for NPC ${npcData.id} of type ${npcData.type || npcData.id}`);
              npcAnimators.set(npcData.id, createAnimatorForEntity(npcData.type || npcData.id, npcData.id));
            }
          } else {
            // Update existing NPC with smooth interpolation
            npc.rx = npc.rx === undefined ? npcData.x : lerp(npc.rx, npcData.x, 0.25);
            npc.ry = npc.ry === undefined ? npcData.y : lerp(npc.ry, npcData.y, 0.25);
            Object.assign(npc, npcData);
          }
          seenNPCs.add(npcData.id);
        }

        // remove NPCs that are no longer in the snapshot
        for (const id of [...npcs.keys()]) {
          if (!seenNPCs.has(id)) {
            npcs.delete(id);
            npcAnimators.delete(id);
          }
        }
      }

      // update projectiles
      if (msg.projectiles && msg.projectiles.length > 0) {
        const seenProjectiles = new Set();
        for (const projData of msg.projectiles) {
          let proj = projectiles.get(projData.id);
          if (!proj) {
            proj = { ...projData };
            projectiles.set(projData.id, proj);
          } else {
            Object.assign(proj, projData);
          }
          seenProjectiles.add(projData.id);
        }

        // remove projectiles that are no longer in the snapshot
        for (const id of [...projectiles.keys()]) {
          if (!seenProjectiles.has(id)) {
            projectiles.delete(id);
          }
        }
      } else {
        // No projectiles in snapshot, clear all
        projectiles.clear();
      }

      // Reconciliation for my player
      const me = players.get(myId);
      if (me) {
        // Snap to server truth
        me.rx = me.x; me.ry = me.y;

        // Drop acked inputs
        while (pendingInputs.length && pendingInputs[0].seq <= me.a) pendingInputs.shift();

        // Re-apply unacked input locally (cheap approximation)
        // Use tiny dt replays to keep feel; we rely on the same collision routine.
        for (const i of pendingInputs) {
          // reconstruct intent -> velocity/jump
          me.vx = (i.left ? -MOVE_SPEED : 0) + (i.right ? MOVE_SPEED : 0);
          if (i.jump && me.onGround) me.vy = -JUMP_SPEED;
          resolveCollisions(me, map, clamp(i.dt, 0, 0.05));
        }
      }
      return;
    }

    if (msg.type === 'pong') {
      rttMs = Date.now() - lastPingAt;
      hudNet.textContent = `ping: ${rttMs} ms`;
    }
  };

  ws.onclose = () => {
    hudNet.textContent = 'disconnected';
    gameStarted = false;
  };

  ws.onerror = () => {
    hudNet.textContent = 'network error';
    gameStarted = false;
  };
}

// Add event listeners
startButton.addEventListener('click', startGame);
tryAgainButton.addEventListener('click', restartGame);
playerNameInput.addEventListener('keypress', (e) => {
  if (e.key === 'Enter') {
    startGame();
  }
});

// ---------------------- Input ----------------------
const keys = new Set();
let jumpEdge = false; // set on keydown Space, consumed next frame
let attackEdge = false; // set on left-click, consumed next frame
let isAttacking = false; // track if currently playing attack animation
let attackTimer = 0; // timer for attack animation duration

addEventListener('keydown', (e) => {
  if (!gameStarted) return;
  if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight',' '].includes(e.key)) e.preventDefault();
  switch (e.code) {
    case 'ArrowLeft': case 'KeyA': keys.add('left');  break;
    case 'ArrowRight': case 'KeyD': keys.add('right'); break;
    case 'ArrowUp': case 'KeyW': keys.add('up'); break;
    case 'ArrowDown': case 'KeyS': keys.add('down'); break;
    case 'Space': jumpEdge = true; break;
  }
});

addEventListener('keyup', (e) => {
  if (!gameStarted) return;
  switch (e.code) {
    case 'ArrowLeft': case 'KeyA': keys.delete('left');  break;
    case 'ArrowRight': case 'KeyD': keys.delete('right'); break;
    case 'ArrowUp': case 'KeyW': keys.delete('up'); break;
    case 'ArrowDown': case 'KeyS': keys.delete('down'); break;
  }
});

addEventListener('blur', () => { keys.clear(); });

// Mouse click for attack
addEventListener('mousedown', (e) => {
  if (!gameStarted) return;
  if (e.button === 0) { // Left mouse button
    e.preventDefault();
    attackEdge = true;
  }
});

// Helper consumed jump
function popJumpPressed() {
  const j = jumpEdge;
  jumpEdge = false;
  return j;
}

// Helper consumed attack
function popAttackPressed() {
  const a = attackEdge;
  attackEdge = false;
  return a;
}

// ---------------------- Client-side constants (match server) ----------------------
const MOVE_SPEED = 280;
const JUMP_SPEED = 900;
const GRAVITY = 1600;
const MAX_FALL_SPEED = 1200;
const PLAYER_W = 28;
const PLAYER_H = 40;

// ---------------------- Local sim (for reconciliation) ----------------------
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function aabb(ax, ay, aw, ah, bx, by, bw, bh) {
  return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
}

function resolveCollisions(p, mp, dt) {
  let {x,y,vx,vy,onGround} = p;
  onGround = false;
  vy = clamp(vy + GRAVITY * dt, -Infinity, MAX_FALL_SPEED);

  // vertical
  let ny = y + vy * dt;
  for (const t of mp.platforms) {
    if (aabb(x, ny, PLAYER_W, PLAYER_H, t.x,t.y,t.w,t.h)) {
      if (vy > 0) { ny = t.y - PLAYER_H; vy = 0; onGround = true; }
      else if (vy < 0) { ny = t.y + t.h; vy = 0; }
    }
  }
  y = ny;

  // horizontal
  let nx = x + vx * dt;
  for (const t of mp.platforms) {
    if (aabb(nx, y, PLAYER_W, PLAYER_H, t.x,t.y,t.w,t.h)) {
      if (vx > 0) nx = t.x - PLAYER_W;
      else if (vx < 0) nx = t.x + t.w;
      vx = 0;
    }
  }
  x = nx;

  x = clamp(x, 0, mp.width - PLAYER_W);
  y = clamp(y, 0, mp.height - PLAYER_H);

  p.x = x; p.y = y; p.vx = vx; p.vy = vy; p.onGround = onGround;
}

// ---------------------- Game state ----------------------
/**
 * players[id] = {
 *   id, n, x,y,vx,vy, a (ack seq from server),
 *   rx,ry : render pos (smooth),
 *   onGround,
 *   health: current health (max 100),
 *   maxHealth: maximum health (100),
 *   animator : SpriteAnimator instance
 * }
 */
const players = new Map();
const npcs = new Map(); // NPCs in the game
const projectiles = new Map(); // Projectiles in the game
const pendingInputs = []; // inputs sent but not yet acked for myId
const playerAnimators = new Map(); // sprite animators for each player
const npcAnimators = new Map(); // sprite animators for each NPC

// Health bar image
const healthBarImage = new Image();
healthBarImage.src = '/assets/health_bar.png';
let healthBarLoaded = false;
healthBarImage.onload = () => {
  healthBarLoaded = true;
  console.log('Health bar image loaded');
};
healthBarImage.onerror = () => {
  console.error('Failed to load health bar image');
};

function upsertPlayer(s) {
  let p = players.get(s.id);
  if (!p) {
    p = { ...s, rx: s.x, ry: s.y, onGround: false, health: s.health || 100, maxHealth: 100 };
    players.set(s.id, p);

    // Create animator for new player
    if (typeof createAnimatorForEntity !== 'undefined') {
      console.log(`Creating animator for player ${s.id}`);
      playerAnimators.set(s.id, createAnimatorForEntity('player', s.id));
    } else {
      console.error('createAnimatorForEntity function not found!');
    }
  } else {
    Object.assign(p, s);
  }
  return p;
}

// ---------------------- Input pump ----------------------
let last = performance.now();
function pump() {
  const now = performance.now();
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;

  // Only process input and networking if game has started
  if (gameStarted && ws) {
    // Handle attack input and timing
    if (popAttackPressed()) {
      isAttacking = true;
      attackTimer = 0; // Reset attack timer
    }

    // Update attack timer
    if (isAttacking) {
      attackTimer += dt * 1000; // Convert to milliseconds
      if (attackTimer >= 600) { // Attack animation duration (600ms = 4 frames * 150ms)
        isAttacking = false;
        attackTimer = 0;
      }
    }

    // Prepare one input per frame
    const input = {
      seq: ++seq,
      left: keys.has('left'),
      right: keys.has('right'),
      jump: popJumpPressed(),
      attack: popAttackPressed(),
      dt,
    };

    // Send if connected
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'input', inputs: [input] }));
      pendingInputs.push(input);
    }

    // Local prediction for my player (keeps you responsive between snapshots)
    const me = players.get(myId);
    if (me && map) {
      me.vx = (input.left ? -MOVE_SPEED : 0) + (input.right ? MOVE_SPEED : 0);
      if (input.jump && me.onGround) me.vy = -JUMP_SPEED;
      resolveCollisions(me, map, input.dt);
      me.rx = me.x; me.ry = me.y; // render at predicted position
    }

    // Update animations for all players
    for (const [playerId, player] of players.entries()) {
      const animator = playerAnimators.get(playerId);
      if (animator) {
        // Check if this is my player and I'm attacking
        const playerAttacking = (playerId === myId) ? isAttacking : false;

        animator.update(dt, {
          vx: player.vx,
          vy: player.vy,
          onGround: player.onGround,
          attacking: playerAttacking
        });
      }
    }

    // Update animations for all NPCs
    for (const [npcId, npc] of npcs.entries()) {
      const animator = npcAnimators.get(npcId);
      if (animator) {
        // NPCs don't attack or jump, just move based on their AI
        const npcVx = npc.facing === 'right' ? 50 : (npc.facing === 'left' ? -50 : 0);
        animator.update(dt, {
          vx: npcVx,
          vy: 0,
          onGround: true,
          attacking: false
        });
      }
    }

    // Ping
    if (ws.readyState === WebSocket.OPEN && (now - lastPingAt) > PING_EVERY_MS) {
      lastPingAt = Date.now();
      ws.send(JSON.stringify({ type: 'ping' }));
    }
  }

  render();
  requestAnimationFrame(pump);
}

// Start the render loop immediately (but game logic waits for start button)
requestAnimationFrame(pump);

// ---------------------- Pirate Beach Background ----------------------
function drawPirateBeachBackground(ctx, viewW, viewH, camX, camY) {
  // Sky gradient - tropical beach colors
  const skyGradient = ctx.createLinearGradient(0, 0, 0, viewH * 0.7);
  skyGradient.addColorStop(0, '#87CEEB'); // Sky blue
  skyGradient.addColorStop(0.3, '#FFE4B5'); // Moccasin
  skyGradient.addColorStop(0.6, '#FFA07A'); // Light salmon
  skyGradient.addColorStop(1, '#F0E68C'); // Khaki
  ctx.fillStyle = skyGradient;
  ctx.fillRect(0, 0, viewW, viewH);
  
  // Ocean/water in the background
  const waterGradient = ctx.createLinearGradient(0, viewH * 0.7, 0, viewH);
  waterGradient.addColorStop(0, '#4682B4'); // Steel blue
  waterGradient.addColorStop(0.5, '#1E90FF'); // Dodger blue
  waterGradient.addColorStop(1, '#0066CC'); // Deep blue
  ctx.fillStyle = waterGradient;
  ctx.fillRect(0, viewH * 0.7, viewW, viewH * 0.3);

  // Beach sand
  if (map) {
    const sandY = map.height - 200; // Sand level
    const beachGradient = ctx.createLinearGradient(0, sandY - camY, 0, map.height - camY);
    beachGradient.addColorStop(0, '#F4E4BC'); // Light sand
    beachGradient.addColorStop(0.5, '#D2B48C'); // Tan
    beachGradient.addColorStop(1, '#CD853F'); // Peru
    ctx.fillStyle = beachGradient;
    ctx.fillRect(-camX, sandY - camY, map.width, 200);

    // Draw pirate ships on both sides
    drawPirateShip(ctx, -camX + 50, viewH * 0.6, 'left'); // Left ship
    drawPirateShip(ctx, map.width - camX - 250, viewH * 0.6, 'right'); // Right ship

    // Add some tropical elements
    drawTropicalElements(ctx, camX, camY, viewW, viewH);
  }
}

function drawPirateShip(ctx, x, y, side) {
  ctx.save();

  // Ship hull
  ctx.fillStyle = '#8B4513'; // Saddle brown
  ctx.fillRect(x, y, 200, 80);

  // Ship bow/stern curve
  ctx.beginPath();
  if (side === 'left') {
    ctx.arc(x, y + 40, 40, Math.PI/2, -Math.PI/2, false);
  } else {
    ctx.arc(x + 200, y + 40, 40, Math.PI/2, 3*Math.PI/2, false);
  }
  ctx.fillStyle = '#654321'; // Dark brown
  ctx.fill();

  // Masts
  ctx.fillStyle = '#8B4513';
  ctx.fillRect(x + 50, y - 120, 8, 120); // Main mast
  ctx.fillRect(x + 120, y - 100, 6, 100); // Secondary mast

  // Sails
  ctx.fillStyle = '#F5F5DC'; // Beige
  ctx.fillRect(x + 25, y - 110, 50, 60); // Main sail
  ctx.fillRect(x + 105, y - 90, 35, 50); // Secondary sail

  // Pirate flag
  ctx.fillStyle = '#000000';
  ctx.fillRect(x + 54, y - 120, 20, 15);

  // Skull and crossbones on flag
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.arc(x + 60, y - 115, 3, 0, 2 * Math.PI);
  ctx.fill();
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x + 56, y - 108);
  ctx.lineTo(x + 64, y - 108);
  ctx.moveTo(x + 60, y - 112);
  ctx.lineTo(x + 60, y - 104);
  ctx.stroke();

  // Ship details - cannons
  ctx.fillStyle = '#2F4F4F'; // Dark slate gray
  for (let i = 0; i < 3; i++) {
    ctx.fillRect(x + 20 + i * 40, y + 30, 15, 8);
  }

  // Water splash around ship
  ctx.fillStyle = 'rgba(255, 255, 255, 0.7)';
  for (let i = 0; i < 5; i++) {
    ctx.beginPath();
    ctx.arc(x + Math.random() * 200, y + 80 + Math.random() * 20, 3, 0, 2 * Math.PI);
    ctx.fill();
  }

  ctx.restore();
}

const dialogueBoxImage = new Image();
dialogueBoxImage.src = '/assets/dialogue_box.png'; // adjust if your path differs
let dialogueBoxLoaded = false;
dialogueBoxImage.onload = () => dialogueBoxLoaded = true;

// Where to show the box (NPC world coords)
const DIALOGUE_NPC_POS = { x: 1180, y: 585 };
// Toggle if you want to show/hide it from code
let showDialogueBox = true;

function drawTropicalElements(ctx, camX, camY, viewW, viewH) {
  if (!map) return;

  // Palm trees
  drawPalmTree(ctx, 300 - camX, map.height - 300 - camY);
  drawPalmTree(ctx, 800 - camX, map.height - 280 - camY);
  drawPalmTree(ctx, 1400 - camX, map.height - 320 - camY);
  drawPalmTree(ctx, 1700 - camX, map.height - 290 - camY);

  // Seagulls in the sky
  for (let i = 0; i < 4; i++) {
    const birdX = (200 + i * 400 - camX * 0.1) % (viewW + 100) - 50;
    const birdY = 50 + Math.sin(Date.now() * 0.001 + i) * 20;
    drawSeagull(ctx, birdX, birdY);
  }

  // Clouds
  for (let i = 0; i < 3; i++) {
    const cloudX = (100 + i * 600 - camX * 0.05) % (viewW + 200) - 100;
    const cloudY = 40 + i * 30;
    drawCloud(ctx, cloudX, cloudY);
  }
}

function drawPalmTree(ctx, x, y) {
  if (x < -100 || x > ctx.canvas.width + 100) return; // Don't draw if off screen

  ctx.save();

  // Trunk
  ctx.fillStyle = '#8B4513';
  ctx.fillRect(x - 8, y, 16, 80);

  // Trunk texture
  ctx.strokeStyle = '#654321';
  ctx.lineWidth = 2;
  for (let i = 0; i < 4; i++) {
    ctx.beginPath();
    ctx.arc(x, y + 20 + i * 15, 10, 0, Math.PI);
    ctx.stroke();
  }

  // Palm fronds
  ctx.strokeStyle = '#228B22'; // Forest green
  ctx.lineWidth = 4;
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * 2 * Math.PI;
    const frondX = x + Math.cos(angle) * 40;
    const frondY = y - Math.sin(angle) * 30;

    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + Math.cos(angle) * 20, y - Math.sin(angle) * 15, frondX, frondY);
    ctx.stroke();
  }

  // Coconuts
  ctx.fillStyle = '#8B4513';
  for (let i = 0; i < 3; i++) {
    const coconutAngle = i * 0.8;
    const coconutX = x + Math.cos(coconutAngle) * 12;
    const coconutY = y - 10 + Math.sin(coconutAngle) * 8;
    ctx.beginPath();
    ctx.arc(coconutX, coconutY, 4, 0, 2 * Math.PI);
    ctx.fill();
  }

  ctx.restore();
}

function drawSeagull(ctx, x, y) {
  ctx.save();
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 2;

  // Simple seagull shape
  ctx.beginPath();
  ctx.moveTo(x - 8, y);
  ctx.quadraticCurveTo(x, y - 4, x + 8, y);
  ctx.moveTo(x - 6, y + 2);
  ctx.quadraticCurveTo(x, y - 2, x + 6, y + 2);
  ctx.stroke();

  ctx.restore();
}

function drawCloud(ctx, x, y) {
  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';

  // Cloud made of circles
  ctx.beginPath();
  ctx.arc(x, y, 20, 0, 2 * Math.PI);
  ctx.arc(x + 25, y, 25, 0, 2 * Math.PI);
  ctx.arc(x + 50, y, 20, 0, 2 * Math.PI);
  ctx.arc(x + 20, y - 15, 18, 0, 2 * Math.PI);
  ctx.arc(x + 35, y - 15, 22, 0, 2 * Math.PI);
  ctx.fill();

  ctx.restore();
}



// ---------------------- Health Bar Rendering ----------------------
function drawHealthBar(ctx, viewW, viewH) {
  const me = players.get(myId);
  if (!me) return;

  // Position in bottom left corner
  const healthBarX = 20;
  const healthBarY = viewH - 60;
  const healthBarWidth = 200;
  const healthBarHeight = 20;

  // Draw health bar background
  ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
  ctx.fillRect(healthBarX - 5, healthBarY - 5, healthBarWidth + 10, healthBarHeight + 10);

  // Draw health bar border
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  ctx.strokeRect(healthBarX, healthBarY, healthBarWidth, healthBarHeight);

  // Calculate health percentage
  const healthPercent = me.health / me.maxHealth;

  // Draw health fill
  const healthFillWidth = healthBarWidth * healthPercent;
  if (healthPercent > 0.6) {
    ctx.fillStyle = '#00ff00'; // Green
  } else if (healthPercent > 0.3) {
    ctx.fillStyle = '#ffff00'; // Yellow
  } else {
    ctx.fillStyle = '#ff0000'; // Red
  }
  ctx.fillRect(healthBarX + 1, healthBarY + 1, healthFillWidth - 2, healthBarHeight - 2);

  // Draw health text
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 14px ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Arial';
  ctx.textAlign = 'center';
  ctx.fillText(`${Math.ceil(me.health)} / ${me.maxHealth}`, healthBarX + healthBarWidth / 2, healthBarY + healthBarHeight / 2 + 5);

  // Draw health bar image overlay if available
  if (healthBarLoaded) {
    ctx.drawImage(healthBarImage, healthBarX - 10, healthBarY - 10, healthBarWidth + 20, healthBarHeight + 20);
  }
}

// ---------------------- Render ----------------------
function lerp(a, b, t) { return a + (b - a) * t; }

function render() {
  resizeCanvasToDisplaySize();
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const viewW = canvas.clientWidth;
  const viewH = canvas.clientHeight;

  // Camera follows player; clamps to map bounds
  const me = players.get(myId);
  let camX = 0, camY = 0;
  if (map) {
    if (me) {
      camX = clamp(me.rx + PLAYER_W/2 - viewW/2, 0, Math.max(0, map.width - viewW));
      camY = clamp(me.ry + PLAYER_H/2 - viewH/2, 0, Math.max(0, map.height - viewH));
    }
  }

  // Pirate Beach Background
  drawPirateBeachBackground(ctx, viewW, viewH, camX, camY);

  if (map) {
    // Draw platforms with beach theme - wooden docks/planks
    ctx.fillStyle = '#8B4513'; // Saddle brown for wooden platforms
    ctx.strokeStyle = '#654321'; // Dark brown for outlines
    ctx.lineWidth = 2;

    for (const t of map.platforms) {
      const platX = Math.round(t.x - camX);
      const platY = Math.round(t.y - camY);

      // Main platform
      ctx.fillRect(platX, platY, t.w, t.h);
      ctx.strokeRect(platX, platY, t.w, t.h);

      // Wood plank lines for texture
      ctx.strokeStyle = '#5D4037';
      ctx.lineWidth = 1;
      for (let i = 0; i < t.w; i += 20) {
        ctx.beginPath();
        ctx.moveTo(platX + i, platY);
        ctx.lineTo(platX + i, platY + t.h);
        ctx.stroke();
      }

      // Reset stroke style
      ctx.strokeStyle = '#654321';
      ctx.lineWidth = 2;
    }

    // Draw players
    for (const p of players.values()) {
      const rx = Math.round((p.rx ?? p.x) - camX);
      const ry = Math.round((p.ry ?? p.y) - camY);

      // Get the animator for this player
      const animator = playerAnimators.get(p.id);

      // Draw the collision box (smaller, for debugging)
      ctx.fillStyle = p.id === myId ? 'rgba(59, 130, 246, 0.3)' : 'rgba(16, 185, 129, 0.3)';
      ctx.fillRect(rx, ry, PLAYER_W, PLAYER_H);
      ctx.strokeStyle = p.id === myId ? '#3b82f6' : '#10b981';
      ctx.lineWidth = 1;
      ctx.strokeRect(rx, ry, PLAYER_W, PLAYER_H);

      if (animator) {
        // Draw animated sprite larger than collision box, centered on it
        animator.draw(ctx, rx, ry, 120, 160); // 120x160 sprite vs 28x40 collision box
      } else {
        // Fallback to a more visible colored rectangle if no animator
        console.log(`No animator found for player ${p.id}, using fallback`);
        ctx.fillStyle = p.id === myId ? '#3b82f6' : '#10b981';
        ctx.fillRect(rx, ry, PLAYER_W, PLAYER_H);
      }

      // Nameplate with better contrast, higher position and 14px font
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 14px ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Arial';
      ctx.textAlign = 'center';
      ctx.fillText(p.n || p.id, rx + PLAYER_W/2, ry - 40); // Increased from -28 to -40 (even higher above player)
    }

    // Draw NPCs
    console.log(`Drawing ${npcs.size} NPCs`);
    for (const npc of npcs.values()) {
      const rx = Math.round((npc.rx ?? npc.x) - camX);
      const ry = Math.round((npc.ry ?? npc.y) - camY);
      console.log(`Drawing NPC ${npc.id} at world pos (${npc.x}, ${npc.y}) screen pos (${rx}, ${ry}), camera (${camX}, ${camY})`);

      // Get the animator for this NPC
      const animator = npcAnimators.get(npc.id);

      // Draw NPC collision box with different colors based on type
      let npcColor = '#ff9500'; // Orange for default
      if (npc.type === 'merchant') npcColor = '#00ff00'; // Green for merchants
      else if (npc.type === 'guard') npcColor = '#ff0000'; // Red for guards
      else if (npc.type === 'pirate') npcColor = '#8B4513'; // Brown for pirates
      else if (npc.type === 'mob') npcColor = '#ff0000'; // Red for hostile mobs
      else if (npc.type === 'friendly_npc') npcColor = '#00bfff'; // Blue for friendly NPCs

      ctx.fillStyle = `${npcColor}40`; // Semi-transparent
      ctx.fillRect(rx, ry, PLAYER_W, PLAYER_H);
      ctx.strokeStyle = npcColor;
      ctx.lineWidth = 2;
      ctx.strokeRect(rx, ry, PLAYER_W, PLAYER_H);

      if (animator) {
        // Draw animated sprite for NPC
        animator.draw(ctx, rx, ry, 120, 160);
      } else {
        // Fallback to colored rectangle if no animator
        ctx.fillStyle = npcColor;
        ctx.fillRect(rx, ry, PLAYER_W, PLAYER_H);
      }

      // NPC nameplate with type indicator
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 12px ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Arial';
      ctx.textAlign = 'center';
      ctx.fillText(`${npc.name}`, rx + PLAYER_W/2, ry - 45);

      // Type label
      ctx.fillStyle = npcColor;
      ctx.font = '10px ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Arial';
      ctx.fillText(`[${npc.type.toUpperCase()}]`, rx + PLAYER_W/2, ry - 32);
    }

    // Draw projectiles and attacks
    for (const proj of projectiles.values()) {
      const rx = Math.round(proj.x - camX);
      const ry = Math.round(proj.y - camY);

      if (proj.type === 'melee') {
        // Draw melee attack as a semi-transparent orange block
        ctx.fillStyle = 'rgba(255, 165, 0, 0.7)'; // Orange with transparency
        ctx.fillRect(rx, ry, proj.width, proj.height);

        // Add border
        ctx.strokeStyle = '#ff8c00';
        ctx.lineWidth = 2;
        ctx.strokeRect(rx, ry, proj.width, proj.height);
      } else {
        // Draw projectile as a red moving block
        ctx.fillStyle = '#ff4444';
        ctx.fillRect(rx, ry, proj.width, proj.height);

        // Add border and glow effect
        ctx.strokeStyle = '#cc0000';
        ctx.lineWidth = 1;
        ctx.strokeRect(rx, ry, proj.width, proj.height);

        // Small glow effect
        ctx.shadowBlur = 4;
        ctx.shadowColor = '#ff4444';
        ctx.fillStyle = '#ff6666';
        ctx.fillRect(rx + 1, ry + 1, proj.width - 2, proj.height - 2);
        ctx.shadowBlur = 0;
      }
    }
  }

  // Draw health bar in bottom left corner
  drawHealthBar(ctx, viewW, viewH);

  // FPS
  fpsMeter();
}

let fpsLast = performance.now(), fpsAccum = 0, fpsCount = 0, fpsValue = '—';
function fpsMeter() {
  const now = performance.now();
  const dt = now - fpsLast; fpsLast = now;
  fpsAccum += dt; fpsCount++;
  if (fpsAccum > 500) {
    fpsValue = (1000 * fpsCount / fpsAccum).toFixed(0);
    fpsAccum = 0; fpsCount = 0;
    hudFps.textContent = `fps: ${fpsValue}`;
  }
}

// ---------------------- Game Over Screen ----------------------
function showGameOverScreen() {
  console.log('Player died! Showing game over screen.');
  gameOverScreen.classList.remove('hidden');
  gameOverScreen.classList.add('visible');
}

function hideGameOverScreen() {
  gameOverScreen.classList.remove('visible');
  gameOverScreen.classList.add('hidden');
}

function restartGame() {
  console.log('Restarting game...');

  // Hide game over screen
  hideGameOverScreen();

  // Send restart request to server
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'restart' }));
  }
}