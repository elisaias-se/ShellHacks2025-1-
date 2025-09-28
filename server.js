// server connect: 
// server.js
require('dotenv').config();

const http = require('http');
const express = require('express');
const WebSocket = require('ws');
const { nanoid } = require('nanoid');

// ---------------------- Config ----------------------
const PORT = Number(process.env.PORT || 8080);
const TICK_RATE = Number(process.env.TICK_RATE || 60);        // physics/logic Hz
const SNAPSHOT_RATE = Number(process.env.SNAPSHOT_RATE || 60); // broadcast Hz
const MAX_PLAYERS_PER_ROOM = 2;
const GRAVITY = 1600;     // px/s^2
const MOVE_SPEED = 280;   // px/s
const JUMP_SPEED = 900;   // px/s
const MAX_FALL_SPEED = 1200;
const PLAYER_W = 28;
const PLAYER_H = 40;

const path = require('path');

// ---------------------- World/Map ----------------------
// Simple axis-aligned platforms (x, y, w, h)
const MAPS = {
  level1: {
    width: 2000,
    height: 1200,
    spawn: { x: 100, y: 200 },
    platforms: [
      { x: 0, y: 1140, w: 2000, h: 60 },   // ground
      { x: 40, y: 1000, w: 100, h: 20 },
      { x: 120, y: 900,  w: 220,  h: 20 },
      { x: 420, y: 800,  w: 180,  h: 20 },
      { x: 700, y: 700,  w: 260,  h: 20 },
      { x: 1050, y: 625, w: 240,  h: 20 },
      { x: 1400, y: 420, w: 300,  h: 20 },
      { x: 1650, y: 10, w: 220, h: 20 },
    ],
    npcs: [
      { id: 'sword_skeleton_mob', type: 'sword_skeleton_mob', x: 200, y: 1100, name: 'Skeleton Pirate', movePattern: 'patrol', partolStart:450, patrolEnd:1140 },
      { id: 'gun_skeleton_mob', type: 'gun_skeleton_mob', x: 500, y: 760, name: 'Skeleton Gunner', movePattern: 'patrol', patrolStart: 450, patrolEnd: 550 },
      { id: 'skeleton_boss', type: 'skeleton_boss', x: 800, y: 660, name: 'Bonsy: Skeleton Boss', movePattern: 'wander' },
      { id: 'captain_scurvy', type: 'friendly_npc', x: 1180, y: 585, name: 'Captain Scurvy', movePattern: 'stationary' },
    ]
  }
};

// ---------------------- Attacking System ----------------------
class Projectile {
  constructor(id, x, y, vx, vy, damage = 20, ownerId = null) {
    this.id = id;
    this.x = x;
    this.y = y;
    this.vx = vx; // velocity x
    this.vy = vy; // velocity y
    this.width = 12; // Bigger block for better visibility
    this.height = 8;
    this.damage = damage;
    this.ownerId = ownerId; // who shot this projectile
    this.lifetime = 3000; // 3 seconds max lifetime
    this.createdAt = Date.now();
    this.type = 'projectile';
  }

  update(dt) {
    // Update position
    this.x += this.vx * dt;
    this.y += this.vy * dt;

    // Check if projectile has expired
    return (Date.now() - this.createdAt) < this.lifetime;
  }

  // Check collision with a rectangular entity
  collidesWith(entity) {
    return this.x < entity.x + entity.width &&
           this.x + this.width > entity.x &&
           this.y < entity.y + entity.height &&
           this.y + this.height > entity.y;
  }
}

class MeleeAttack {
  constructor(id, x, y, width, height, damage = 20, ownerId = null) {
    this.id = id;
    this.x = x;
    this.y = y;
    this.width = width;
    this.height = height;
    this.damage = damage;
    this.ownerId = ownerId;
    this.lifetime = 300; // 300ms melee attack duration
    this.createdAt = Date.now();
    this.type = 'melee';
  }

  update(dt) {
    // Melee attacks don't move, they just exist for their duration
    return (Date.now() - this.createdAt) < this.lifetime;
  }

  // Check collision with player
  collidesWith(entity) {
    return this.x < entity.x + PLAYER_W &&
           this.x + this.width > entity.x &&
           this.y < entity.y + PLAYER_H &&
           this.y + this.height > entity.y;
  }
}

// ---------------------- NPC System ----------------------
class NPC {
  constructor(id, type, x, y, name = 'NPC') {
    this.id = id;
    this.type = type; // 'merchant', 'guard', 'pirate', etc.
    this.name = name;
    this.x = x;
    this.y = y;
    this.width = 28;
    this.height = 40;
    this.health = 100;
    this.maxHealth = 100;
    this.facing = 'right'; // 'left' or 'right'
    this.lastMovement = Date.now();
    this.movePattern = 'stationary'; // 'stationary', 'patrol', 'wander'
    this.patrolStart = x;
    this.patrolEnd = x + 100;
    this.moveSpeed = 50; // slower than players

    // Attack properties
    this.canAttack = true;
    this.lastAttackTime = 0;
    this.attackCooldown = 2000; // 2 seconds between attacks
    this.attackRange = 150; // range to detect and attack players
    this.meleeRange = 40; // range for melee attacks
    this.attackType = this.type === 'gun_skeleton_mob' ? 'ranged' : 'melee'; // gun skeletons shoot, others melee
  }

  update(dt) {
    // Simple AI movement patterns
    switch (this.movePattern) {
      case 'patrol':
        this.patrol(dt);
        break;
      case 'wander':
        this.wander(dt);
        break;
      // 'stationary' - do nothing
    }
  }

  patrol(dt) {
    const now = Date.now();
    if (now - this.lastMovement > 1000) { // Change direction every second
      if (this.x <= this.patrolStart) {
        this.facing = 'right';
      } else if (this.x >= this.patrolEnd) {
        this.facing = 'left';
      }
      this.lastMovement = now;
    }

    if (this.facing === 'right' && this.x < this.patrolEnd) {
      this.x += this.moveSpeed * dt;
    } else if (this.facing === 'left' && this.x > this.patrolStart) {
      this.x -= this.moveSpeed * dt;
    }
  }

  wander(dt) {
    const now = Date.now();
    if (now - this.lastMovement > 2000) { // Change direction every 2 seconds
      this.facing = Math.random() > 0.5 ? 'right' : 'left';
      this.lastMovement = now;
    }

    if (this.facing === 'right') {
      this.x += this.moveSpeed * dt * 0.5; // Slower wandering
    } else {
      this.x -= this.moveSpeed * dt * 0.5;
    }

    // Keep NPCs within reasonable bounds
    this.x = clamp(this.x, this.patrolStart - 50, this.patrolEnd + 50);
  }

  // Check if NPC can attack a target player
  canAttackTarget(player) {
    if (!this.canAttack) return false;
    if (this.type === 'friendly_npc') return false; // Captain Scurvy doesn't attack

    const now = Date.now();
    if (now - this.lastAttackTime < this.attackCooldown) return false;

    const distance = Math.hypot(player.x - this.x, player.y - this.y);

    // Debug logging occasionally
    if (Math.random() < 0.001) { // Log 0.1% of the time
      console.log(`🎯 ${this.name} checking attack: distance=${distance.toFixed(1)}, range=${this.attackRange}, player at (${player.x.toFixed(1)}, ${player.y.toFixed(1)}), NPC at (${this.x.toFixed(1)}, ${this.y.toFixed(1)})`);
    }

    return distance <= this.attackRange;
  }

  // Perform attack on target player
  attack(player, room) {
    const now = Date.now();
    this.lastAttackTime = now;

    if (this.attackType === 'ranged') {
      // Create projectile
      return this.createProjectile(player, room);
    } else {
      // Melee attack - create melee attack block
      return this.createMeleeAttack(player, room);
    }
    return null;
  }

  // Create a projectile aimed at the target
  createProjectile(player, room) {
    // Calculate direction to player
    const dx = player.x - this.x;
    const dy = player.y - this.y;
    const distance = Math.hypot(dx, dy);

    // Normalize direction and set projectile speed
    const speed = 200; // pixels per second
    const vx = (dx / distance) * speed;
    const vy = (dy / distance) * speed;

    // Create projectile starting from NPC center
    const projectileId = `proj_${this.id}_${Date.now()}`;
    const projectile = new Projectile(
      projectileId,
      this.x + this.width / 2,
      this.y + this.height / 2,
      vx,
      vy,
      20, // damage
      this.id
    );

    room.projectiles.set(projectileId, projectile);
    console.log(`🏹 ${this.name} fired projectile at ${player.n}`);

    return { type: 'ranged', projectileId: projectileId };
  }

  // Create a melee attack block that extends from NPC hitbox
  createMeleeAttack(player, room) {
    // Calculate direction to player for attack block placement
    const dx = player.x - this.x;
    const dy = player.y - this.y;
    const distance = Math.hypot(dx, dy);

    // Normalize direction
    const dirX = dx / distance;
    const dirY = dy / distance;

    // Create melee attack block extending from NPC towards player
    const meleeWidth = 40;
    const meleeHeight = 30;
    const meleeRange = 50; // How far the attack extends

    const meleeX = this.x + (dirX * meleeRange);
    const meleeY = this.y + (dirY * meleeRange);

    const meleeId = `melee_${this.id}_${Date.now()}`;
    const meleeAttack = new MeleeAttack(
      meleeId,
      meleeX,
      meleeY,
      meleeWidth,
      meleeHeight,
      20, // damage
      this.id
    );

    room.projectiles.set(meleeId, meleeAttack);
    console.log(`⚔️ ${this.name} created melee attack at ${player.n}`);

    return { type: 'melee', meleeId: meleeId };
  }
}

// ---------------------- Game Physics ----------------------
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function aabbIntersect(ax, ay, aw, ah, bx, by, bw, bh) {
  return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
}

function resolveCollisions(player, map, dt) {
  // We’ll perform a simple two-phase resolution: vertical then horizontal.
  let { x, y, vx, vy, onGround } = player;
  onGround = false;

  // Clamp fall speed
  vy = clamp(vy + GRAVITY * dt, -Infinity, MAX_FALL_SPEED);

  // Vertical move
  let nextY = y + vy * dt;
  for (const p of map.platforms) {
    if (aabbIntersect(x, nextY, PLAYER_W, PLAYER_H, p.x, p.y, p.w, p.h)) {
      if (vy > 0) {
        // landing on top
        nextY = p.y - PLAYER_H;
        vy = 0;
        onGround = true;
      } else if (vy < 0) {
        // head bump
        nextY = p.y + p.h;
        vy = 0;
      }
    }
  }
  y = nextY;

  // Horizontal move
  let nextX = x + vx * dt;
  for (const p of map.platforms) {
    if (aabbIntersect(nextX, y, PLAYER_W, PLAYER_H, p.x, p.y, p.w, p.h)) {
      if (vx > 0) {
        nextX = p.x - PLAYER_W;
      } else if (vx < 0) {
        nextX = p.x + p.w;
      }
      vx = 0;
    }
  }
  x = nextX;

  // Keep in bounds
  x = clamp(x, 0, map.width - PLAYER_W);
  y = clamp(y, 0, map.height - PLAYER_H);

  player.x = x; player.y = y; player.vx = vx; player.vy = vy; player.onGround = onGround;
}


// ---------------------- Rooms & State ----------------------
class Player {
  constructor(id, name, spawn) {
    this.id = id;
    this.name = name;
    this.x = spawn.x;
    this.y = spawn.y;
    this.vx = 0;
    this.vy = 0;
    this.onGround = false;
    this.seqAck = 0; // last processed input seq (for client reconciliation)
    this.lastHeard = Date.now();
    this.health = 100; // player starts with 100 health
    this.maxHealth = 100;
    this.lastAttackTime = 0;
    this.attackCooldown = 1000; // 1 second between player attacks
    this.isDead = false; // track if player is dead
  }
}

class Room {
  constructor(id, mapKey) {
    this.id = id;
    this.map = MAPS[mapKey];
    this.players = new Map(); // id -> Player
    this.clientSockets = new Map(); // id -> ws
    this.inputQueues = new Map(); // id -> array of inputs
    this.npcs = new Map(); // id -> NPC
    this.projectiles = new Map(); // id -> Projectile
    this.tickInterval = null;
    this.snapshotInterval = null;

    // Initialize NPCs from map
    this.initializeNPCs();
  }

  initializeNPCs() {
    
    console.log('=== INITIALIZING NPCs ===');
    console.log('Map object:', this.map);
    console.log('Map NPCs:', this.map.npcs);

    if (this.map.npcs && this.map.npcs.length > 0) {
      console.log(`✓ Found ${this.map.npcs.length} NPCs to initialize`);

      for (const npcData of this.map.npcs) {
        console.log(`Creating NPC: ${npcData.id} (${npcData.name}) at (${npcData.x}, ${npcData.y})`);
        const npc = new NPC(npcData.id, npcData.type, npcData.x, npcData.y, npcData.name);
        npc.movePattern = npcData.movePattern || 'stationary';
        if (npcData.patrolStart !== undefined) npc.patrolStart = npcData.patrolStart;
        if (npcData.patrolEnd !== undefined) npc.patrolEnd = npcData.patrolEnd;
        this.npcs.set(npcData.id, npc);
        console.log(`✓ NPC ${npc.id} successfully added to room`);
      }

      console.log(`SUCCESSFULLY INITIALIZED ${this.npcs.size} NPCs for room ${this.id}`);
      console.log('NPC IDs in room:', Array.from(this.npcs.keys()));

    } else {
      console.log('No NPCs found in map definition or NPCs array is empty');
      console.log('Map keys:', Object.keys(this.map));
    }
  }

  addClient(ws, name) {
    const id = nanoid(8);
    const p = new Player(id, name || `p_${id}`, this.map.spawn);
    this.players.set(id, p);
    this.clientSockets.set(id, ws);
    this.inputQueues.set(id, []);
    return id;
  }

  removeClient(id) {
    this.players.delete(id);
    this.clientSockets.delete(id);
    this.inputQueues.delete(id);
  }

  start() {
    if (this.tickInterval) return;
    const tickMs = 1000 / TICK_RATE;
    const snapMs = 1000 / SNAPSHOT_RATE;

    this.tickInterval = setInterval(() => this.tick(tickMs / 1000), tickMs);
    this.snapshotInterval = setInterval(() => this.broadcastSnapshot(), snapMs);
  }

  stop() {
    clearInterval(this.tickInterval);
    clearInterval(this.snapshotInterval);
    this.tickInterval = null;
    this.snapshotInterval = null;
  }

  // Apply all queued inputs then simulate physics
  tick(dt) {
    const now = Date.now();

    // Update NPCs
    for (const [id, npc] of this.npcs) {
      npc.update(dt);
    }

    // Update projectiles
    for (const [id, projectile] of this.projectiles) {
      const isAlive = projectile.update(dt);
      if (!isAlive) {
        this.projectiles.delete(id);
        continue;
      }

      // Check collision with players
      for (const [playerId, player] of this.players) {
        if (projectile.ownerId !== playerId && projectile.collidesWith(player)) {
          // Hit! Deal damage
          player.health = Math.max(0, player.health - projectile.damage);
          console.log(`🎯 Projectile hit ${player.n}! Damage: ${projectile.damage}, Health: ${player.health}`);

          // Check if player died
          if (player.health <= 0 && !player.isDead) {
            player.isDead = true;
            console.log(`Player ${player.name} has died!`);
          }

          // Remove projectile
          this.projectiles.delete(id);
          break;
        }
      }

      // Check collision with NPCs (for player attacks)
      if (projectile.ownerId) {
        const attacker = this.players.get(projectile.ownerId);
        if (attacker) { // This is a player attack
          for (const [npcId, npc] of this.npcs) {
            if (projectile.collidesWith(npc)) {
              // Hit! Deal damage to NPC
              npc.health = Math.max(0, npc.health - projectile.damage);
              console.log(`⚔️ Player ${attacker.name} hit ${npc.name}! Damage: ${projectile.damage}, NPC Health: ${npc.health}`);

              // Remove dead NPCs
              if (npc.health <= 0) {
                this.npcs.delete(npcId);
                console.log(`💀 ${npc.name} defeated!`);
              }

              // Remove projectile/melee attack
              this.projectiles.delete(id);
              break;
            }
          }
        }
      }
    }

    // NPC combat AI -  NPCs should attack players
    if (Math.random() < 0.001) { // Debug log occasionally
      console.log(`🔍 Combat check: ${this.npcs.size} NPCs, ${this.players.size} players`);
    }

    for (const [npcId, npc] of this.npcs) {
      for (const [playerId, player] of this.players) {
        if (npc.canAttackTarget(player)) {
          const attackResult = npc.attack(player, this);
          if (attackResult) {
            // Attack successful - could broadcast attack animation or effects
            console.log(`⚔️ ${npc.name} attacked ${player.n}: ${attackResult.type} attack`);
          }
          break; // Only attack one player per tick
        }
      }
    }

    for (const [id, p] of this.players) {
      const q = this.inputQueues.get(id) || [];

      // Skip input processing if player is dead
      if (p.isDead) {
        continue;
      }

      // Process all pending inputs in order
      for (const input of q) {
        // Input format: { seq, left, right, jump, dt }
        // Apply horizontal
        let vx = 0;
        if (input.left) vx -= MOVE_SPEED;
        if (input.right) vx += MOVE_SPEED;
        p.vx = vx;

        // Jump
        if (input.jump && p.onGround) {
          p.vy = -JUMP_SPEED;
          p.onGround = false;
        }

        // Player attack
        if (input.attack) {
          const now = Date.now();
          if (now - p.lastAttackTime >= p.attackCooldown) {
            this.createPlayerMeleeAttack(p);
            p.lastAttackTime = now;
          }
        }

        // Advance using *client-reported* dt to keep similar feel,
        // but clamp to sanity range to reduce abuse.
        const idt = clamp(Number(input.dt) || dt, 0, 0.05);
        resolveCollisions(p, this.map, idt);
        p.seqAck = input.seq;
      }
      // Clear queue after processing
      this.inputQueues.set(id, []);

      // Safety: if no inputs came in, still integrate gravity/idle friction
      resolveCollisions(p, this.map, dt * 0.5);

      // Drop stale clients
      if (now - p.lastHeard > 15_000) {
        const ws = this.clientSockets.get(id);
        try { ws && ws.close(4000, 'timeout'); } catch {}
        this.removeClient(id);
      }
    }
  }

  broadcastSnapshot() {
    if (this.players.size === 0) return;

    const snapshot = {
      t: Date.now(),
      type: 'snapshot',
      players: [...this.players.values()].map(p => ({
        id: p.id,
        n: p.name,
        x: Math.round(p.x * 100) / 100,
        y: Math.round(p.y * 100) / 100,
        vx: Math.round(p.vx * 100) / 100,
        vy: Math.round(p.vy * 100) / 100,
        a: p.seqAck,
        health: p.health,
        maxHealth: p.maxHealth,
        isDead: p.isDead,
      })),
      npcs: [...this.npcs.values()].map(npc => ({
        id: npc.id,
        type: npc.type,
        name: npc.name,
        x: Math.round(npc.x * 100) / 100,
        y: Math.round(npc.y * 100) / 100,
        facing: npc.facing,
        health: npc.health,
        maxHealth: npc.maxHealth
      })),
      projectiles: [...this.projectiles.values()].map(proj => ({
        id: proj.id,
        x: Math.round(proj.x * 100) / 100,
        y: Math.round(proj.y * 100) / 100,
        vx: proj.vx ? Math.round(proj.vx * 100) / 100 : 0,
        vy: proj.vy ? Math.round(proj.vy * 100) / 100 : 0,
        width: proj.width,
        height: proj.height,
        damage: proj.damage,
        ownerId: proj.ownerId,
        type: proj.type
      })),
      map: { key: 'level1', w: this.map.width, h: this.map.height },
    };

    if (this.npcs.size > 0) {
      console.log(`📡 Sending ${snapshot.npcs.length} NPCs in snapshot to ${this.clientSockets.size} clients`);
      console.log('NPCs being sent:', snapshot.npcs.map(npc => `${npc.id} at (${npc.x}, ${npc.y})`));
    }

    const msg = JSON.stringify(snapshot);
    console.log("📡 Broadcasting snapshot:", snapshot);

    for (const ws of this.clientSockets.values()) {
      if (ws.readyState === WebSocket.OPEN){
        ws.send(msg);
        console.log("Snapshot sent to client");
      }
    }
  }

  // Create a melee attack for a player
  createPlayerMeleeAttack(player) {
    // Create melee attack block in front of player
    const meleeWidth = 35;
    const meleeHeight = 25;
    const meleeRange = 40; // How far the attack extends

    // Default to right direction, but could be enhanced to use player facing direction
    const meleeX = player.x + PLAYER_W; // Attack extends to the right of player
    const meleeY = player.y + (PLAYER_H / 2) - (meleeHeight / 2); // Center vertically

    const meleeId = `player_melee_${player.id}_${Date.now()}`;
    const meleeAttack = new MeleeAttack(
      meleeId,
      meleeX,
      meleeY,
      meleeWidth,
      meleeHeight,
      15, // Player attacks do 15 damage
      player.id
    );

    this.projectiles.set(meleeId, meleeAttack);
    console.log(`⚔️ Player ${player.name} created melee attack`);
  }
}

// ---------------------- Room Manager ----------------------
class RoomManager {
  constructor() {
    this.rooms = new Map(); // id -> Room
  }
  getOrCreateRoom(mapKey = 'level1') {
    // single public room for simplicity; if project scaleable, scale out to multiple rooms
    let r = this.rooms.get(mapKey);
    if (!r) {
      r = new Room(mapKey, mapKey);
      r.start();
      this.rooms.set(mapKey, r);
    }
    return r;
  }
}

const rooms = new RoomManager();

// ---------------------- Web Server & WebSocket ----------------------
const app = express();

// Serve the client folder (so /index.html works)
app.use(express.static(path.join(__dirname, 'client')));
// Serve assets folder for sprites
app.use('/assets', express.static(path.join(__dirname, 'assets')));
// Serve animations folder
app.use('/animations', express.static(path.join(__dirname, 'animations')));

// Optionally host a minimal client or health endpoint
app.get('/health', (_, res) => res.json({ ok: true, ts: Date.now() }));

const server = http.createServer(app);
const wss = new WebSocket.Server({ server, path: '/ws' });

// Basic JSON guard
function safeParse(str) {
  try { return JSON.parse(str); } catch { return null; }
}

wss.on('connection', (ws, req) => {
  const room = rooms.getOrCreateRoom('level1');
  let playerId = null;

  // On open: expect a "join" message
  ws.on('message', (data) => {
    const msg = safeParse(data);
    if (!msg || typeof msg !== 'object') return;

    // JOIN
    if (msg.type === 'join' && !playerId) {
      if (room.players.size >= MAX_PLAYERS_PER_ROOM) {
        ws.send(JSON.stringify({ type: 'error', code: 'ROOM_FULL' }));
        ws.close(4001, 'room full');
        return;
      }
      playerId = room.addClient(ws, msg.name);
      const you = room.players.get(playerId);

      ws.send(JSON.stringify({
        type: 'welcome',
        id: playerId,
        map: room.map,
        t: Date.now(),
        you: { id: you.id, x: you.x, y: you.y, w: PLAYER_W, h: PLAYER_H },
        tickRate: TICK_RATE,
        snapshotRate: SNAPSHOT_RATE,
        npcs: [...room.npcs.values()].map(npc => ({
        id: npc.id,
        type: npc.type,
        name: npc.name,
        x: Math.round(npc.x * 100) / 100,
        y: Math.round(npc.y * 100) / 100,
        facing: npc.facing,
        health: npc.health,
        maxHealth: npc.maxHealth,
 })),
      }));
      return;
    }

    // INPUT
    if (msg.type === 'input' && playerId) {
      const p = room.players.get(playerId);
      if (!p) return;

      p.lastHeard = Date.now();

      // Basic anti-spam: cap bundle size
      const bundle = Array.isArray(msg.inputs) ? msg.inputs.slice(0, 20) : [];
      const q = room.inputQueues.get(playerId);

      for (const i of bundle) {
        // Log input for debugging
        if (i.left || i.right || i.jump) {
          console.log(`🎮 Input from ${playerId}: left:${i.left} right:${i.right} jump:${i.jump}`);
        }

        // sanitize (security for malicious code)
        q.push({
          seq: Number(i.seq) | 0,
          left: !!i.left,
          right: !!i.right,
          jump: !!i.jump,
          dt: Number(i.dt) || 0,
        });
      }
      return;
    }

    // RESTART GAME (Reset player health and status)
    if (msg.type === 'restart' && playerId) {
      const p = room.players.get(playerId);
      if (p && p.isDead) {
        p.health = 100;
        p.isDead = false;
        console.log(`🔄 Player ${p.name} restarted game. Health reset to 100.`);
      }
      return;
    }

    // HEARTBEAT / PING (Make sure player recieves/transmits data while playing)
    if (msg.type === 'ping' && playerId) {
      const p = room.players.get(playerId);
      if (p) p.lastHeard = Date.now();
      ws.send(JSON.stringify({ type: 'pong', t: Date.now() }));
      return;
    }
  });

  ws.on('close', () => {
    if (playerId) {
      room.removeClient(playerId);
      playerId = null;
    }
  });

  ws.on('error', () => {
    if (playerId) {
      room.removeClient(playerId);
      playerId = null;
    }
  });
});

server.listen(PORT, () => {
  console.log(`Platformer server listening on http://127.0.0.1:${PORT}`);
  console.log(`WebSocket endpoint: ws://127.0.0.1:${PORT}/ws`);
});
