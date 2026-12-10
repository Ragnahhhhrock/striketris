import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../public/src/game.js';
import { buildMap, SITES, SPAWNS } from '../public/src/map.js';
import { Nav } from '../public/src/nav.js';
import { orient, restHeight, findLines, clearCells, validPlacement, SHAPES } from '../public/src/pieces.js';
import { STATIC, EMPTY, FLOOR, BEDROCK } from '../public/src/grid.js';
import { WEAPONS, PIT, CELL as CELL_M, RESPAWN } from '../public/src/config.js';
import { TICK, MIN_LINE, MOVE, TEAM } from '../public/src/config.js';
import { makeActor, resetActor, stepMovement } from '../public/src/actor.js';

// Builds a hand-placed falling block that the director will not touch.
function mkPiece(game, shapeId, x, z, drop = 54, rot = 0, pose = 0, mirror = false) {
  const cells = orient(shapeId, rot, pose, mirror);
  const y = validPlacement(game.grid, cells, x, z, null);
  return { shapeId, rot, pose, mirror, cells, x, y, z, t: 0, drop, rev: 0, controlled: true, aiDone: true, fast: false };
}

test('every tetromino has four distinct cubes in every pose', () => {
  SHAPES.forEach((_, s) => { for (let r = 0; r < 4; r++) for (let p = 0; p < 3; p++) {
    const cells = orient(s, r, p);
    assert.equal(new Set(cells.map(c => `${c.x},${c.y},${c.z}`)).size, 4);
    assert.ok(cells.every(c => c.x >= 0 && c.y >= 0 && c.z >= 0));
  } });
});

test('all spawns reach both sites on the empty map', () => {
  const g = buildMap(), nav = new Nav(g);
  for (const team of Object.values(SPAWNS)) for (const [x, z] of team.cells) for (const s of Object.values(SITES)) {
    const p = nav.path({ x, y: 0, z }, { x: s.centre[0], y: 0, z: s.centre[1] });
    assert.ok(p && p.length > 3);
  }
});

test('a piece rests on the floor, then stacks on another', () => {
  const g = buildMap();
  const cells = orient(1, 0, 0);
  assert.equal(restHeight(g, cells, 14, 14), 0);
  for (const c of cells) g.set(14 + c.x, 0, 14 + c.z, 2);
  assert.equal(restHeight(g, cells, 14, 14), 1);
  assert.equal(restHeight(g, cells, 15, 15), 1, 'overlap stacks');
});

test('a full wall-to-wall run clears and things above it drop', () => {
  const g = buildMap();
  // The connector at x 8..12 spans z 14..18 between two lanes, so use mid: x 13..18 at z 15 is 6 wide but open to lanes.
  // Build an enclosed test row by walling either side.
  const z = 2, y = 0;
  for (let x = 2; x <= 2 + MIN_LINE + 1; x++) g.set(x, y, z, STATIC);
  for (let x = 3; x < 3 + MIN_LINE; x++) g.set(x, y, z, 1);
  g.set(4, 1, z, 3);
  const lines = findLines(g);
  assert.equal(lines.filter(c => c.z === z).length, MIN_LINE);
  clearCells(g, lines);
  assert.equal(g.get(3, 0, z), EMPTY);
  assert.equal(g.get(4, 0, z), 3, 'cube above drops one');
  assert.equal(g.get(4, 1, z), EMPTY);
});

test('a player can climb onto a one-cell block by mantling', () => {
  const g = buildMap();
  g.set(15, 0, 15, 1);
  const a = makeActor(0, 'attackers', 't', true); resetActor(a);
  a.pos = { x: 15.5 * 3, y: 0, z: 16.5 * 3 - 0.5 };
  a.yaw = 0; a.input.f = 1; a.input.jump = true;
  for (let i = 0; i < 90; i++) stepMovement(g, a, TICK);
  assert.ok(a.pos.y >= 3 - 0.01, `y=${a.pos.y}`);
});

test('piece crushes an actor standing under it', () => {
  const game = new Game({ seed: 3, human: false, teamSize: 2 });
  game.state = 'live'; game.timer = 100;
  const v = game.actors[0];
  v.pos = { x: 15.5 * 3, y: 0, z: 15.5 * 3 };
  game.piece = mkPiece(game, 1, 15, 15, 5);
  v.brain = null;
  for (let i = 0; i < 60; i++) game.stepPiece(TICK);
  assert.equal(v.alive, false);
  assert.equal(game.grid.get(15, 0, 15), 2);
});

for (const seed of [1, 2, 3, 4]) {
  test(`bots play a full match without breaking (seed ${seed})`, () => {
    const game = new Game({ seed, human: false, teamSize: 5 });
    const outcomes = {};
    let steps = 0, rounds = 0;
    while (!game.matchOver && steps < 60 * 60 * 90) {
      game.step(TICK); steps++;
      for (const e of game.drainEvents()) if (e.type === 'roundEnd') { outcomes[e.reason] = (outcomes[e.reason] || 0) + 1; rounds++; }
      if (steps % 60 === 0) for (const a of game.actors) {
        assert.ok(Number.isFinite(a.pos.x + a.pos.y + a.pos.z), 'position finite');
        assert.ok(a.pos.y >= -(PIT - 1) * CELL_M - 0.01, 'never falls out of the world');
      }
    }
    assert.ok(game.matchOver, 'match finishes');
    console.log(`seed ${seed}: ${rounds} rounds, ${(steps / 3600).toFixed(1)} sim-min, score ${game.score.attackers}-${game.score.defenders}, pieces ${game.piecesLanded}, lines ${game.linesCleared}`, outcomes);
  });
}

test('a human carrier plants on site and the defender side can defuse', () => {
  const game = new Game({ seed: 5, teamSize: 1, humanTeam: 'attackers', pieces: false, items: false, bomb: true });
  const h = game.human, bot = game.actors.find(a => !a.isHuman);
  game.state = 'live'; game.timer = 100;
  for (const a of game.actors) { a.hasBomb = false; }
  h.hasBomb = true; game.bomb.carrier = h;
  h.pos = { x: 6.5 * 3, y: 0, z: 7.5 * 3 };
  h.input.use = true;
  bot.pos = { x: 15 * 3, y: 0, z: 4 * 3 };
  bot.brain.post = [15, 3];
  let safety = 0;
  while (game.bomb.state === 'carried' && safety++ < 400) game.step(TICK);
  assert.equal(game.bomb.state, 'planted');
  assert.equal(game.bomb.site, 'A');
  h.input.use = false;
  h.hp = 1e9;
  bot.hp = 1e9; h.pos = { x: 45, y: 0, z: 45 };
  safety = 0;
  while (game.state === 'live' && safety++ < 60 * 45) { h.hp = 1e9; bot.hp = 1e9; game.step(TICK); }
  assert.equal(game.roundWinner, 'defenders', game.roundReason);
});

test('an invulnerable player survives a block landing on them and is lifted clear', () => {
  const game = new Game({ seed: 9, teamSize: 1, god: true, pieces: true });
  game.state = 'live'; game.timer = 100;
  const h = game.human;
  h.pos = { x: 15.5 * 3, y: 0, z: 15.5 * 3 };
  game.piece = mkPiece(game, 1, 15, 15, 5);
  for (let i = 0; i < 60; i++) game.stepPiece(TICK);
  assert.equal(h.alive, true);
  assert.ok(h.pos.y >= 3 - 0.01, `lifted to y=${h.pos.y}`);
});

test('flipping an S over gives a Z', () => {
  const key = cells => cells.map(c => `${c.x},${c.z}`).sort().join('|');
  const flipped = key(orient(3, 0, 0, true));
  assert.ok([0, 1, 2, 3].some(r => key(orient(4, r, 0, false)) === flipped));
});

test('a falling block can be moved, rotated, flipped and tumbled', () => {
  const game = new Game({ seed: 4, human: false, teamSize: 1 });
  game.state = 'live'; game.timer = 100;
  game.piece = mkPiece(game, 2, 15, 14, 40);
  game.piece.controlled = false;
  assert.ok(game.adjustPiece({ dx: 1 }));
  assert.equal(game.piece.x, 16);
  assert.equal(game.piece.controlled, true, 'steering stops the AI director');
  const before = game.piece.cells.map(c => `${c.x},${c.y},${c.z}`).join('|');
  assert.ok(game.adjustPiece({ rot: 1 }));
  assert.notEqual(game.piece.cells.map(c => `${c.x},${c.y},${c.z}`).join('|'), before);
  assert.ok(game.adjustPiece({ mirror: true }));
  assert.equal(game.piece.mirror, true);
  assert.ok(game.adjustPiece({ tumble: 1 }));
  assert.equal(game.piece.pose, 1);
  assert.ok(game.piece.rev >= 4);
  assert.ok(game.piece.drop > 30, 'altitude is preserved');
});

test('steering is refused near the ground and out of bounds', () => {
  const game = new Game({ seed: 4, human: false, teamSize: 1 });
  game.state = 'live'; game.timer = 100;
  game.piece = mkPiece(game, 1, 16, 14, 3);
  assert.equal(game.adjustPiece({ dx: 1 }), false, 'locked in the last stretch');
  game.piece = mkPiece(game, 1, 16, 14, 40);
  assert.equal(game.adjustPiece({ dx: -50 }), false);
  assert.equal(game.piece.x, 16);
});

test('a steered block lands where it was steered', () => {
  const game = new Game({ seed: 4, human: false, teamSize: 1 });
  game.state = 'live'; game.timer = 100;
  game.piece = mkPiece(game, 1, 16, 14, 40);
  game.adjustPiece({ dx: 1 });
  for (let i = 0; i < 60 * 5 && game.piece; i++) game.stepPiece(TICK);
  assert.equal(game.piece, null);
  assert.notEqual(game.grid.get(17, 0, 14), EMPTY);
  assert.equal(game.grid.get(16, 0, 14), EMPTY);
});

test('hard drop lands much faster than a normal fall', () => {
  const run = fast => {
    const game = new Game({ seed: 4, human: false, teamSize: 1 });
    game.state = 'live'; game.timer = 100;
    game.piece = mkPiece(game, 1, 16, 14, 40);
    if (fast) game.adjustPiece({ fast: true });
    let n = 0;
    while (game.piece && n < 2000) { game.stepPiece(TICK); n++; }
    return n;
  };
  assert.ok(run(true) * 2 < run(false));
});

test('the director steers an unattended block once', () => {
  const game = new Game({ seed: 8, human: false, teamSize: 1 });
  game.state = 'live'; game.timer = 100;
  game.piece = mkPiece(game, 0, 16, 14, 54);
  game.piece.controlled = false; game.piece.aiDone = false;
  for (let i = 0; i < 60; i++) game.stepPiece(TICK);
  assert.equal(game.piece.aiDone, true);
  assert.ok(game.piece.rev <= 1);
});

// An open arena with the shooter in the middle and everyone else parked in a corner.
function openRange(weapon) {
  const game = new Game({ seed: 9, teamSize: 1, human: false, pieces: false });
  game.grid.flatten(); game.grid.lifts = [];
  game.drainEvents();
  const [shooter, target] = [game.actors.find(a => a.team === 'attackers'), game.actors.find(a => a.team === 'defenders')];
  Object.assign(shooter.pos, { x: 48, y: 0, z: 70 }); shooter.yaw = 0; shooter.cur = weapon; shooter.isHuman = true;
  Object.assign(target.pos, { x: 6, y: 0, z: 6 });
  game.state = 'live';
  return { game, shooter, target };
}

test('raycastHit reports the face it struck', () => {
  const { game } = openRange('rifle');
  const down = game.grid.raycastHit(48, 1.6, 48, 0, -1, 0, 50);
  assert.ok(Math.abs(down.dist - 1.6) < 1e-6);
  assert.deepEqual([down.nx, down.ny, down.nz], [0, 1, 0]);
  game.grid.set(20, 0, 16, STATIC);
  const side = game.grid.raycastHit(30, 1, 50, 1, 0, 0, 100);
  assert.deepEqual([side.nx, side.ny, side.nz], [-1, 0, 0]);
  assert.ok(Math.abs(side.dist - 30) < 1e-6);
  const sky = game.grid.raycastHit(48, 10, 48, 0, 1, 0, 80);
  assert.equal(sky.dist, 80);
  assert.deepEqual([sky.nx, sky.ny, sky.nz], [0, 0, 0]);
});

test('a rifle round skips off the floor and hits a target downrange for reduced damage', () => {
  const { game, shooter, target } = openRange('rifle');
  const w = WEAPONS.rifle;
  // Aim at the floor 10m ahead; the round comes back up and meets a target 16.17m away at about waist height.
  shooter.pitch = -Math.atan(1.62 / 10);
  Object.assign(target.pos, { x: 48, y: 0, z: 70 - 16.17 });
  game.fire(shooter, w);
  const ev = game.drainEvents();
  assert.equal(ev.filter(e => e.type === 'ricochet').length, 1);
  const shot = ev.find(e => e.type === 'shot');
  assert.equal(shot.bounces, 1);
  assert.equal(shot.path.length, 3);
  assert.ok(shot.hit);
  const lost = 100 - target.hp;
  assert.ok(Math.abs(lost - w.damage * w.bounceKeep) < 0.01, `lost ${lost}`);
});

test('rounds stop bouncing at the weapon limit and a ricochet never gets the headshot bonus', () => {
  const { game, shooter } = openRange('pistol');
  shooter.pitch = -0.2;
  game.fire(shooter, WEAPONS.pistol);
  const ev = game.drainEvents();
  // Floor, then the far wall, then the round is spent on the next surface.
  assert.equal(ev.filter(e => e.type === 'ricochet').length, WEAPONS.pistol.bounces);
  const pistolShot = ev.find(e => e.type === 'shot');
  assert.equal(pistolShot.path.length, WEAPONS.pistol.bounces + 2);
  assert.ok(pistolShot.impact, 'the last wall leaves a mark');
  const rifle = openRange('rifle');
  rifle.shooter.pitch = -0.001;
  rifle.game.fire(rifle.shooter, WEAPONS.rifle);
  const shot = rifle.game.drainEvents().find(e => e.type === 'shot');
  assert.ok(shot.path.length <= WEAPONS.rifle.bounces + 2);
  // A target whose head sits on the bounced line takes body damage, not the head multiplier.
  const hs = openRange('rifle');
  hs.shooter.pitch = -Math.atan(1.62 / 10);
  Object.assign(hs.target.pos, { x: 48, y: 0, z: 70 - 17.5 });
  hs.game.fire(hs.shooter, WEAPONS.rifle);
  const hurt = hs.game.drainEvents().find(e => e.type === 'hurt');
  if (hurt) { assert.equal(hurt.head, false); assert.ok(hurt.amount <= WEAPONS.rifle.damage * WEAPONS.rifle.bounceKeep + 1e-6); }
});

test('firing kicks the view up and the kick settles back down', () => {
  for (const id of ['rifle', 'pistol']) {
    const { game, shooter } = openRange(id);
    game.fire(shooter, WEAPONS[id]);
    assert.ok(shooter.recoil >= WEAPONS[id].kick - 1e-9, `${id} kicks`);
    const kicked = shooter.recoil;
    for (let i = 0; i < 120; i++) game.step(TICK);
    assert.ok(shooter.recoil < kicked * 0.1, `${id} settles`);
  }
  assert.ok(WEAPONS.pistol.kick > WEAPONS.rifle.kick * 2, 'the pistol hits much harder than a rifle round');
});

// ---- elevator floor sections ----
import { liftTop, stepLifts, LIFT_SPOTS } from '../public/src/lifts.js';
import { LIFT } from '../public/src/config.js';

// One tick of lifts and movement for a single actor, without bots getting in the way.
function tick(game, a) { stepLifts(game, TICK); stepMovement(game.grid, a, TICK); }

// A game with one lift forced to a known phase and one actor standing on it.
function liftGame() {
  const game = new Game({ seed: 4, human: false, teamSize: 1, pieces: false });
  game.state = 'live'; game.timer = 100;
  const L = game.grid.lifts[0];
  L.offset = 0; game.liftT = 0;
  const a = game.actors[0];
  a.pos = { x: (L.x0 + L.x1) / 2, y: 0, z: (L.z0 + L.z1) / 2 };
  a.vel = { x: 0, y: 0, z: 0 }; a.onGround = true;
  a.input.f = a.input.r = 0;
  return { game, L, a };
}

test('a lift rests flush, rises to its full height, holds, then lowers', () => {
  assert.equal(liftTop(0, 0), 0);
  assert.equal(liftTop(LIFT.down + LIFT.travel + 0.1, 0), LIFT.rise);
  assert.equal(liftTop(LIFT.down + LIFT.travel + LIFT.up + LIFT.travel, 0), 0);
  const mid = liftTop(LIFT.down + LIFT.travel / 2, 0);
  assert.ok(mid > 0 && mid < LIFT.rise);
});

test('a lift carries a player up and back down', () => {
  const { game, L, a } = liftGame();
  let peak = 0;
  for (let i = 0; i < 60 * 15; i++) {
    tick(game, a);
    assert.ok(a.alive);
    if (Math.abs(a.pos.x - (L.x0 + L.x1) / 2) < 0.01) assert.ok(Math.abs(a.pos.y - L.y1) < 0.1, `rider stays on the platform at t=${game.liftT.toFixed(2)}`);
    peak = Math.max(peak, a.pos.y);
  }
  assert.ok(peak > LIFT.rise - 0.1, 'rider reached the top');
});

test('a raised lift blocks movement and shots, a lowered one does not', () => {
  const { game, L } = liftGame();
  const g = game.grid;
  const y = 1, x = L.x0 + 1.5;
  assert.equal(g.boxHits(x - 0.3, y, L.z0 + 1, x + 0.3, y + 1.8, L.z0 + 1.6), false, 'flush lift is walkable');
  L.y1 = LIFT.rise;
  assert.equal(g.boxHits(x - 0.3, y, L.z0 + 1, x + 0.3, y + 1.8, L.z0 + 1.6), true);
  const d = g.raycast(L.x0 - 5, 1, (L.z0 + L.z1) / 2, 1, 0, 0, 50);
  assert.ok(Math.abs(d - 5) < 0.01, 'rays stop at the raised lift');
  L.y1 = 0;
  assert.ok(g.raycast(L.x0 - 5, 1, (L.z0 + L.z1) / 2, 1, 0, 0, 50) > 10, 'rays pass over a flush lift');
});

test('a rising lift pushes up whoever is standing over it', () => {
  const { game, L, a } = liftGame();
  a.pos.y = 0.3; a.onGround = false; // mid-jump just above the floor
  game.liftT = LIFT.down - 0.01;
  for (let i = 0; i < 60; i++) tick(game, a);
  assert.ok(a.pos.y >= L.y1 - 0.01 && a.pos.y > 0.3, 'lifted onto the platform');
  assert.ok(a.alive);
});

test('pieces never land on a lift', () => {
  const game = new Game({ seed: 9, human: false, teamSize: 1 });
  for (const { rect: [x0, x1, z0, z1] } of LIFT_SPOTS) {
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      assert.equal(validPlacement(game.grid, orient(1, 0, 0), x, z, null) === null, true, `piece refused at ${x},${z}`);
    }
  }
});

test('lifts and floor tiles do not share a cell', () => {
  const g = buildMap();
  for (const L of g.lifts) for (let z = L.cz0; z <= L.cz1; z++) for (let x = L.cx0; x <= L.cx1; x++) assert.ok(g.liftAt(x, z) && g.get(x, 0, z) === EMPTY);
});

// ---- Quake 3 style pickups and the rocket launcher ----
import { PICKUP_SPOTS, makePickups, wants } from '../public/src/pickups.js';
import { KEEPOUT, inRect } from '../public/src/map.js';
import { PICKUP, PIECE } from '../public/src/config.js';
import { CELL } from '../public/src/config.js';

// Two attackers and two defenders on the real map, nobody thinking for themselves, round live.
function pickupGame(opts = {}) {
  const game = new Game({ seed: 11, human: false, teamSize: 2, pieces: false, ...opts });
  game.state = 'live'; game.timer = 100;
  for (const a of game.actors) { a.brain = null; a.input.f = a.input.r = 0; a.pos = { x: 3, y: 0, z: 3 }; }
  game.drainEvents();
  return game;
}
const stand = (a, p) => { a.pos = { x: p.x, y: 0, z: p.z }; };
const spot = (game, kind, n = 0) => game.pickups.filter(p => p.kind === kind)[n];

test('every pickup sits on open floor, off crates and lifts, and blocks keep off its column', () => {
  const g = buildMap(), nav = new Nav(g);
  assert.ok(PICKUP_SPOTS.some(s => s.kind === 'rocket') && PICKUP_SPOTS.some(s => s.kind === 'health') && PICKUP_SPOTS.some(s => s.kind === 'ammo'));
  for (const s of PICKUP_SPOTS) {
    assert.equal(g.get(s.x, 0, s.z), EMPTY, `${s.kind} at ${s.x},${s.z} is open`);
    assert.equal(g.get(s.x, 1, s.z), EMPTY);
    assert.ok(!g.crates.some(c => c.cx === s.x && c.cz === s.z), 'not under a crate');
    assert.ok(!g.liftAt(s.x, s.z), 'not on a lift');
    assert.ok(KEEPOUT.some(r => inRect(r, s.x, s.z)), 'blocks cannot bury it');
    for (const team of Object.values(SPAWNS)) {
      const [sx, sz] = team.cells[0];
      assert.ok(nav.path({ x: sx, y: 0, z: sz }, { x: s.x, y: 0, z: s.z }), `${s.kind} at ${s.x},${s.z} is reachable`);
    }
  }
});

test('pieces never land on a pickup spot', () => {
  const game = new Game({ seed: 9, human: false, teamSize: 1 });
  for (const s of PICKUP_SPOTS) assert.equal(validPlacement(game.grid, orient(1, 0, 0), s.x, s.z, null) === null, true, `refused at ${s.x},${s.z}`);
});

test('a health pack heals up to 100, is refused at full health, and comes back later', () => {
  const game = pickupGame();
  const a = game.actors[0], p = spot(game, 'health');
  stand(a, p); a.hp = 100;
  game.step(TICK);
  assert.equal(p.up, true, 'full health leaves it for someone else');
  a.hp = 50; game.step(TICK);
  assert.equal(a.hp, 50 + PICKUP.health.amount);
  assert.equal(p.up, false);
  assert.ok(game.drainEvents().some(e => e.type === 'pickup' && e.what === 'health' && e.actor === a));
  a.hp = 10; game.step(TICK);
  assert.equal(a.hp, 10, 'spent pack gives nothing');
  stand(a, { x: 3, z: 3 });
  for (let i = 0; i < PICKUP.health.respawn * 60 + 5; i++) game.step(TICK);
  assert.equal(p.up, true);
  assert.ok(game.drainEvents().some(e => e.type === 'pickupSpawn'));
  a.hp = 95; stand(a, p); game.step(TICK);
  assert.equal(a.hp, 100, 'never above 100');
});

test('only the nearest eligible player takes an item', () => {
  const game = pickupGame();
  const [a, b] = game.actors, p = spot(game, 'health');
  a.hp = b.hp = 40;
  a.pos = { x: p.x + 1.2, y: 0, z: p.z }; b.pos = { x: p.x + 0.3, y: 0, z: p.z };
  game.step(TICK);
  assert.equal(b.hp, 40 + PICKUP.health.amount);
  assert.equal(a.hp, 40);
});

test('the launcher is not carried at the start; picking it up gives rockets and puts it in your hands', () => {
  const game = pickupGame();
  const a = game.actors[0], p = spot(game, 'rocket');
  assert.equal(a.weapons.rocket, undefined);
  assert.equal(game.canSelect(a, 'rocket'), false);
  stand(a, p); game.step(TICK);
  assert.equal(a.weapons.rocket, WEAPONS.rocket.start);
  assert.equal(a.cur, 'rocket');
  assert.ok(game.drainEvents().some(e => e.type === 'pickup' && e.what === 'launcher'));
  // A second launcher only tops up the rockets, capped at the maximum.
  const q = spot(game, 'rocket', 1);
  a.weapons.rocket = WEAPONS.rocket.max - 2; a.cur = 'rifle';
  stand(a, q); game.step(TICK);
  assert.equal(a.weapons.rocket, WEAPONS.rocket.max);
  assert.equal(a.cur, 'rifle', 'a spare launcher does not change your weapon');
  const r = spot(game, 'rocket');
  r.up = true; stand(a, r); game.step(TICK);
  assert.equal(r.up, true, 'full of rockets, leave it');
});

test('ammo refills magazines and adds rockets only for someone who has the launcher', () => {
  const game = pickupGame();
  const [a, b] = game.actors, p = spot(game, 'ammo');
  assert.equal(wants(a, p), false, 'full magazines, no launcher');
  a.weapons.rifle = 3; a.weapons.pistol = 2;
  stand(a, p); game.step(TICK);
  assert.equal(a.weapons.rifle, WEAPONS.rifle.mag);
  assert.equal(a.weapons.pistol, WEAPONS.pistol.mag);
  assert.equal(a.weapons.rocket, undefined, 'ammo does not hand out a launcher');
  const q = spot(game, 'ammo', 1);
  b.weapons.rocket = 1; stand(b, q); game.step(TICK);
  assert.equal(b.weapons.rocket, 1 + PICKUP.ammo.rockets);
});

test('a new round puts every item back', () => {
  const game = pickupGame();
  for (const p of game.pickups) { p.up = false; p.timer = 99; }
  game.projectiles.push({ id: 99, owner: game.actors[0], pos: { x: 1, y: 1, z: 1 }, dir: { x: 1, y: 0, z: 0 }, speed: 20, age: 0 });
  game.startRound();
  assert.ok(game.pickups.every(p => p.up));
  assert.equal(game.projectiles.length, 0);
});

// An open arena for rocket tests: shooter at the south end facing north, a teammate and two enemies to place.
function rocketRange() {
  const game = new Game({ seed: 9, teamSize: 2, human: false, pieces: false });
  game.grid.flatten(); game.grid.lifts = [];
  game.state = 'live'; game.timer = 100;
  const [s, mate] = game.actors.filter(a => a.team === 'attackers'), [e1, e2] = game.actors.filter(a => a.team === 'defenders');
  for (const a of game.actors) { a.brain = null; a.pos = { x: 6, y: 0, z: 6 }; }
  s.isHuman = true; s.pos = { x: 48, y: 0, z: 80 }; s.yaw = 0; s.pitch = 0; s.cur = 'rocket'; s.weapons.rocket = 5;
  game.drainEvents();
  return { game, s, mate, e1, e2 };
}
const fly = (game, ticks = 600) => { for (let i = 0; i < ticks && game.projectiles.length; i++) game.stepProjectiles(TICK); };

test('firing the launcher spends a rocket and sends it forward at its own speed', () => {
  const { game, s } = rocketRange();
  s.input.fire = true; game.stepWeapon(s, TICK);
  assert.equal(s.weapons.rocket, 4);
  assert.equal(game.projectiles.length, 1);
  const p = game.projectiles[0], z0 = p.pos.z;
  for (let i = 0; i < 30; i++) game.stepProjectiles(TICK);
  assert.ok(Math.abs((z0 - p.pos.z) - WEAPONS.rocket.speed * 0.5) < 0.01, 'half a second of flight');
  s.input.fire = true; game.stepWeapon(s, TICK);
  assert.equal(game.projectiles.length, 1, 'refire is gated by the launcher interval');
  assert.ok(game.drainEvents().some(e => e.type === 'rocket'));
});

test('a rocket bursts on a wall and the blast fades with distance', () => {
  const { game, s, e1, e2 } = rocketRange();
  game.grid.set(16, 0, 10, STATIC); game.grid.set(16, 1, 10, STATIC);   // a wall at z 30..33 across the line of fire
  s.pos.x = 49.5;                       // fire down the middle of the wall's cell column
  e1.pos = { x: 51.9, y: 0, z: 34.5 };  // beside the line of fire, about 2 m from where the rocket lands
  e2.pos = { x: 56.5, y: 0, z: 33.5 };  // more than 5 m away
  s.input.fire = true; game.stepWeapon(s, TICK);
  fly(game);
  const ev = game.drainEvents().find(x => x.type === 'rocketExplode');
  assert.ok(ev, 'it exploded');
  assert.ok(Math.abs(ev.pos.z - 33) < 0.2 && ev.pos.z > 33, `burst at the wall face, z=${ev.pos.z}`);
  assert.ok(e1.hp < 100 - 40, `near target hurt, hp=${e1.hp}`);
  assert.equal(e2.hp, 100, 'far target untouched');
  // Closer takes more.
  const near = rocketRange();
  near.game.explodeRocket({ owner: near.s, id: 1 }, { x: 48, y: 1, z: 50 }, null);
  near.e1.pos = { x: 48, y: 0, z: 49 }; near.e2.pos = { x: 48, y: 0, z: 46 };
  near.game.explodeRocket({ owner: near.s, id: 2 }, { x: 48, y: 1, z: 50 }, null);
  assert.ok(near.e1.hp < near.e2.hp && near.e2.hp < 100);
});

test('a direct hit does extra damage and kills at full health', () => {
  const { game, s, e1 } = rocketRange();
  e1.pos = { x: 48, y: 0, z: 50 };
  s.input.fire = true; game.stepWeapon(s, TICK);
  fly(game);
  assert.equal(e1.alive, false);
  const ev = game.drainEvents();
  assert.ok(ev.some(e => e.type === 'feed' && /Rocket Launcher/.test(e.text)), 'kill feed names the launcher');
  assert.equal(s.kills, 1);
});

test('walls shield from the blast, teammates take no damage with friendly fire off, and your own damage is halved', () => {
  const { game, s, mate, e1 } = rocketRange();
  game.opts.friendlyFire = false;
  const at = { x: 48, y: 1, z: 50 };
  e1.pos = { x: 48, y: 0, z: 52 };
  game.grid.set(16, 0, 17, BEDROCK); game.grid.set(16, 1, 17, BEDROCK);   // wall between the blast and the target (bedrock, so the blast cannot take it down)
  game.grid.set(15, 0, 17, BEDROCK); game.grid.set(17, 0, 17, BEDROCK);
  game.explodeRocket({ owner: s, id: 1 }, { ...at, z: 50 }, null);
  assert.equal(e1.hp, 100, 'wall shields');
  game.grid.flatten();
  mate.pos = { x: 48, y: 0, z: 51 }; mate.vel = { x: 0, y: 0, z: 0 };
  game.explodeRocket({ owner: s, id: 2 }, at, null);
  assert.equal(mate.hp, 100, 'friendly fire off');
  assert.ok(Math.hypot(mate.vel.x, mate.vel.y, mate.vel.z) > 3, 'but teammates are shoved');
  game.opts.friendlyFire = true;
  game.explodeRocket({ owner: s, id: 4 }, at, null);
  assert.ok(mate.hp < 100, 'friendly fire on: teammates are hurt by the blast');
  s.pos = { x: 48, y: 0, z: 50 }; s.vel = { x: 0, y: 0, z: 0 };
  game.explodeRocket({ owner: s, id: 3 }, at, null);
  const lost = 100 - s.hp;
  assert.ok(lost > 20 && lost <= WEAPONS.rocket.splash * WEAPONS.rocket.selfScale + 1e-6, `self damage ${lost}`);
});

test('a rocket jump: firing at your feet launches you well above a normal jump', () => {
  const { game, s } = rocketRange();
  s.pitch = -Math.PI / 2; s.weapons.rocket = 5; s.hp = 100;
  s.input.fire = true; game.stepWeapon(s, TICK); s.input.fire = false;
  fly(game);
  assert.ok(s.vel.y > 8, `launched upward at ${s.vel.y.toFixed(1)} m/s`);
  assert.ok(s.hp < 100 && s.hp > 40, `it costs health, hp=${s.hp}`);
  let peak = 0;
  for (let i = 0; i < 180; i++) { stepMovement(game.grid, s, TICK); peak = Math.max(peak, s.pos.y); }
  const normalJump = MOVE_JUMP_HEIGHT();
  assert.ok(peak > normalJump * 2.5, `peak ${peak.toFixed(2)} m vs a normal jump ${normalJump.toFixed(2)} m`);
});
function MOVE_JUMP_HEIGHT() { return 5.2 * 5.2 / (2 * 14); }

test('the launcher falls back to the rifle when the last rocket is gone, and cannot be chosen empty', () => {
  const { game, s } = rocketRange();
  s.weapons.rocket = 1;
  s.input.fire = true; game.stepWeapon(s, TICK); s.input.fire = false;
  assert.equal(s.weapons.rocket, 0);
  for (let i = 0; i < 80; i++) game.stepWeapon(s, TICK);
  assert.equal(s.cur, 'rifle');
  s.input.weapon = 'rocket'; game.stepWeapon(s, TICK);
  assert.equal(s.cur, 'rifle', 'no rockets, no switch');
});

test('a rocket that hits no one and nothing eventually expires', () => {
  const { game, s } = rocketRange();
  s.pitch = 1.2;
  s.input.fire = true; game.stepWeapon(s, TICK); s.input.fire = false;
  for (let i = 0; i < 60 * 8; i++) game.stepProjectiles(TICK);
  assert.equal(game.projectiles.length, 0);
});

test('an injured bot near a health pack goes and takes it', () => {
  const game = new Game({ seed: 21, human: false, teamSize: 1, pieces: false });
  game.state = 'live'; game.timer = 100;
  const att = game.actors.find(a => a.team === 'attackers'), def = game.actors.find(a => a.team === 'defenders');
  att.hasBomb = false; game.bomb.carrier = null;
  const p = spot(game, 'health', 2);
  att.pos = { x: (p.cx - 1 + 0.5) * CELL, y: 0, z: (p.cz + 3 + 0.5) * CELL }; att.hp = 30;
  def.brain.post = [15, 3];
  for (let i = 0; i < 60 * 12 && att.hp === 30; i++) { def.hp = 1e9; game.step(TICK); }
  assert.ok(att.hp > 30, `bot healed to ${att.hp}`);
  assert.equal(p.up, false);
});

test('bots in a full match pick things up and fire rockets without breaking anything', () => {
  const game = new Game({ seed: 2, human: false, teamSize: 5 });
  const n = { rocket: 0, explode: 0, pickup: 0, launcher: 0 };
  let steps = 0;
  while (!game.matchOver && steps < 60 * 60 * 90) {
    game.step(TICK); steps++;
    for (const e of game.drainEvents()) { if (e.type === 'rocket') n.rocket++; if (e.type === 'rocketExplode') n.explode++; if (e.type === 'pickup') { n.pickup++; if (e.what === 'launcher') n.launcher++; } }
    if (steps % 60 === 0) for (const a of game.actors) {
      assert.ok(Number.isFinite(a.pos.x + a.pos.y + a.pos.z + a.vel.x + a.vel.y + a.vel.z), 'finite');
      assert.ok(a.hp <= 100 && a.hp >= 0);
      if (a.weapons.rocket !== undefined) assert.ok(a.weapons.rocket >= 0 && a.weapons.rocket <= WEAPONS.rocket.max);
    }
  }
  assert.ok(game.matchOver);
  assert.ok(n.pickup > 10 && n.launcher > 0 && n.rocket > 0, JSON.stringify(n));
  assert.equal(n.rocket, n.explode + game.projectiles.length, 'every rocket burst or is still flying');
});

// ---- rockets versus blocks ----
test('one rocket destroys the block it hits and cracks its neighbours; walls and crates stay', () => {
  const { game, s } = rocketRange();
  const g = game.grid;
  g.set(16, 0, 10, 3); g.set(16, 0, 9, 3);   // the cube that gets hit, and one directly behind it
  g.set(15, 0, 10, 3);                       // a neighbour beside it
  g.set(10, 0, 10, BEDROCK);
  const v0 = g.version;
  const at = { x: 49.5, y: 1.5, z: 33.06 };   // in open air against the face of the cube (z cell 10 spans 30..33)
  game.explodeRocket({ owner: s, id: 1 }, at, null);
  assert.ok(g.version > v0, 'grid changed so the renderer remeshes');
  assert.equal(g.get(16, 0, 10), EMPTY, 'a single rocket breaks the block it hits');
  assert.equal(g.get(15, 0, 10), 3, 'a neighbour survives the blast');
  assert.ok(g.dmg[g.idx(15, 0, 10)] > 30, 'but it is cracked');
  assert.equal(g.dmg[g.idx(16, 0, 9)], 0, 'cubes hidden behind others are not touched');
  assert.ok(game.drainEvents().some(e => e.type === 'blocksBroken' && e.cells.length > 0));
  assert.equal(g.get(10, 0, 10), BEDROCK, 'bedrock is permanent');
});

test('a rocket fired at a block wall opens a hole and breaks the real thing', () => {
  const { game, s } = rocketRange();
  const g = game.grid;
  g.set(16, 0, 10, 2); g.set(16, 1, 10, 2);
  for (let n = 0; n < 2; n++) {
    s.pos.x = 49.5; s.weapons.rocket = 5; s.fireCd = 0; s.input.fire = true; game.stepWeapon(s, TICK); s.input.fire = false;
    fly(game);
  }
  assert.ok(game.drainEvents().some(e => e.type === 'blocksBroken'));
  assert.ok(g.get(16, 0, 10) === EMPTY || g.get(16, 1, 10) === EMPTY, 'something broke');
});

test('block damage resets with the round, and a new block starts undamaged', () => {
  const game = new Game({ seed: 3, human: false, teamSize: 1, pieces: false });
  const g = game.grid;
  g.set(16, 0, 16, 2); g.dmg[g.idx(16, 0, 16)] = 100;
  g.reset();
  assert.equal(g.dmg[g.idx(16, 0, 16)], 0);
  g.set(5, 0, 5, 2); g.dmg[g.idx(5, 0, 5)] = 90; g.set(5, 0, 5, 4);
  assert.equal(g.dmg[g.idx(5, 0, 5)], 0, 'replacing a cube clears its damage');
});

test('a planted bomb whose block is destroyed drops to the floor', () => {
  const { game, s } = rocketRange();
  const g = game.grid;
  g.set(16, 0, 10, 2);
  game.bomb.state = 'planted'; game.bomb.pos = { x: 49.5, y: 3, z: 31.5 };   // on top of the cube
  g.dmg[g.idx(16, 0, 10)] = 119;
  game.explodeRocket({ owner: s, id: 1 }, { x: 49.5, y: 1.5, z: 33.5 }, null);
  assert.equal(g.get(16, 0, 10), EMPTY);
  assert.equal(game.bomb.pos.y, 0);
});

// ---- bullets versus blocks ----
function bulletRange(weapon) {
  const r = rocketRange();
  r.s.cur = weapon; r.s.pos = { x: 49.5, y: 0, z: 80 };
  r.game.grid.set(16, 0, 10, 3);
  return r;
}
function shootUntilBroken(game, s, key, max = 80) {
  const g = game.grid;
  let shots = 0;
  while (g.get(16, 0, 10) !== EMPTY && shots < max) { s.recoil = 0; s.recoilYaw = 0; s.shotStreak = 0; game.fire(s, WEAPONS[key]); shots++; }
  return shots;
}

test('a bullet only chips a block: it takes many rifle hits to break one', () => {
  const { game, s } = bulletRange('rifle');
  const g = game.grid, v0 = g.version, dv0 = g.dmgVersion;
  s.shotStreak = 0; game.fire(s, WEAPONS.rifle);
  assert.equal(g.get(16, 0, 10), 3, 'one bullet does not break it');
  assert.ok(g.dmg[g.idx(16, 0, 10)] > 0, 'but it is damaged');
  assert.ok(g.dmgVersion > dv0 && g.version === v0, 'a chip is reported as damage only, so the renderer and bots are not disturbed');
  game.drainEvents();
  const shots = 1 + shootUntilBroken(game, s, 'rifle');
  assert.ok(shots >= 15 && shots <= 40, `rifle took ${shots} shots`);
  assert.equal(g.get(16, 0, 10), EMPTY);
  assert.ok(game.drainEvents().some(e => e.type === 'blocksBroken' && e.cells.length === 1));
});

test('the pistol breaks a block faster than the rifle, and neither touches bedrock', () => {
  const rifle = bulletRange('rifle'), pistol = bulletRange('pistol');
  const nr = shootUntilBroken(rifle.game, rifle.s, 'rifle'), np = shootUntilBroken(pistol.game, pistol.s, 'pistol');
  assert.ok(np < nr, `pistol ${np} vs rifle ${nr}`);
  const { game, s } = bulletRange('rifle');
  game.grid.set(16, 0, 10, BEDROCK);
  for (let i = 0; i < 60; i++) { s.recoil = 0; s.recoilYaw = 0; s.shotStreak = 0; game.fire(s, WEAPONS.rifle); }
  assert.equal(game.grid.get(16, 0, 10), BEDROCK);
  assert.equal(game.grid.dmg[game.grid.idx(16, 0, 10)], 0);
});

test('a bullet that is blocked by a player hurts the player, not the block behind', () => {
  const { game, s, e1 } = bulletRange('rifle');
  e1.pos = { x: 49.5, y: 0, z: 60 };
  s.recoil = 0; s.shotStreak = 0; game.fire(s, WEAPONS.rifle);
  assert.equal(game.grid.dmg[game.grid.idx(16, 0, 10)], 0);
  assert.ok(e1.hp < 100);
});

// ---- shooting the falling block ----
function fallingRange(shape = 0, pose = 0, drop = 0.5) {
  const r = rocketRange();
  r.s.pos = { x: 49.5, y: 0, z: 80 }; r.s.cur = 'rifle';
  const p = mkPiece(r.game, shape, 16, 10, drop, 0, pose);
  p.ids = p.cells.map((_, i) => i); p.dmg = p.cells.map(() => 0); p.cubeRev = 0;
  r.game.piece = p;
  return r;
}
const shoot = (game, s, key) => { s.recoil = 0; s.recoilYaw = 0; s.shotStreak = 0; game.fire(s, WEAPONS[key]); };

test('bullets chip a falling block and eventually break a cube out of it', () => {
  const { game, s } = fallingRange();
  const p = game.piece;
  shoot(game, s, 'rifle');
  assert.ok(p.dmg[0] > 0 && p.cells.length === 4, 'one bullet damages but does not break');
  assert.ok(p.cubeRev > 0, 'renderer is told to redraw it');
  for (let i = 0; i < 40 && p.cells.length === 4; i++) shoot(game, s, 'rifle');
  assert.equal(p.cells.length, 3, 'a cube broke out');
  assert.equal(p.cells.length, p.dmg.length);
  assert.ok(game.drainEvents().some(e => e.type === 'blocksBroken' && e.falling));
});

test('a rocket destroys the falling cube it hits, cracks the next, and the block can be steered afterwards', () => {
  const { game, s } = fallingRange();
  const p = game.piece;
  game.explodeRocket({ owner: s, id: 1 }, { x: 49.5, y: 2, z: 33.06 }, null);
  assert.equal(p.cells.length, 3, 'one rocket breaks the cube it hit');
  assert.ok(p.dmg.some(d => d > 30), 'its neighbour is cracked');
  p.drop = 30;
  assert.ok(game.adjustPiece({ rot: 1 }), 'a damaged block still steers');
  assert.equal(game.piece.cells.length, 3, 'and keeps only its surviving cubes');
});

test('a rocket flying into a falling block bursts on it', () => {
  const { game, s } = fallingRange();
  s.cur = 'rocket'; s.weapons.rocket = 5; s.fireCd = 0; s.input.fire = true; game.stepWeapon(s, TICK); s.input.fire = false;
  fly(game);
  assert.equal(game.projectiles.length, 0);
  assert.ok(game.piece.cells.length < 4, 'something broke');
});

test('losing the lowest cube lets the rest fall further, at the same altitude', () => {
  const { game } = fallingRange(0, 0, 9);
  const p = game.piece;
  p.cells = [0, 1, 2, 3].map(y => ({ x: 0, y, z: 0 })); p.y = 0;   // four cubes stacked in a column
  const alt = p.y * 3 + p.drop;
  game.hitPieceCube(0, 1000, { x: 49.5, y: 10, z: 31 });
  assert.equal(p.cells.length, 3);
  assert.equal(p.y * 3 + p.drop, alt, 'altitude is unchanged');
  assert.equal(p.y, -1, 'the landing spot dropped a cell');
});

test('destroying every cube removes the block and the next one still comes', () => {
  const { game } = fallingRange();
  for (let i = 0; i < 4; i++) game.hitPieceCube(0, 1000, { x: 49.5, y: 2, z: 31 });
  assert.equal(game.piece, null);
  assert.ok(game.drainEvents().some(e => e.type === 'pieceDestroyed'));
  assert.ok(game.spawnPiece(), 'a fresh block can spawn');
});

test('a damaged block lands damaged', () => {
  const { game } = fallingRange(0, 0, 1);
  const p = game.piece;
  game.hitPieceCube(1, 50, { x: 52, y: 2, z: 31 });
  const cell = { x: p.x + p.cells[1].x, y: p.y + p.cells[1].y, z: p.z + p.cells[1].z };
  game.landPiece(p);
  assert.equal(game.grid.dmg[game.grid.idx(cell.x, cell.y, cell.z)], 50);
});

// ---- closing walls ----
import { stepWalls, wallInset, wallsIn } from '../public/src/walls.js';
import { CLOSE, ROUND } from '../public/src/config.js';

function wallGame(opts = {}) {
  const game = new Game({ seed: 5, human: false, teamSize: 2, pieces: false, items: false, ...opts });
  game.state = 'live'; game.timer = ROUND.time;
  for (const a of game.actors) a.brain = null;
  return game;
}
// Runs only the walls (no bots, no movement) for `secs` seconds.
function runWalls(game, secs) { for (let i = 0; i < secs * 60; i++) stepWalls(game, TICK); }

test('the walls sit still until CLOSE.start, then close to a gap narrower than a player', () => {
  assert.equal(wallInset(0), 0);
  assert.equal(wallInset(CLOSE.start), 0);
  assert.ok(wallInset(CLOSE.start + 10) > 0);
  assert.ok(wallInset((CLOSE.start + CLOSE.end) / 2) < wallInset(CLOSE.end));
  const game = wallGame();
  runWalls(game, CLOSE.end);
  const o = game.grid.openBounds();
  assert.ok(Math.abs((o.x1 - o.x0) - CLOSE.gap) < 1e-6 && Math.abs((o.z1 - o.z0) - CLOSE.gap) < 1e-6);
  assert.ok(CLOSE.end < ROUND.time, 'everything is over before the round clock runs out');
});

test('before they move the walls change nothing; once in, they block movement, shots and sight', () => {
  const game = wallGame(), g = game.grid;
  const spot = () => g.boxHits(9.65, 1, 48, 10.35, 2.8, 48.7);   // open floor in the west lane, just inside the edge wall
  const eye = { x: 20, y: 1, z: 48 }, far = { x: 10, y: 1, z: 48 };
  assert.equal(spot(), false);
  assert.equal(g.cellClosed(1, 10), false);
  assert.ok(g.los(eye, far), 'clear sight before the walls move');
  runWalls(game, CLOSE.start + 10);
  const o = g.openBounds();
  assert.ok(o.x0 > 10);
  assert.equal(spot(), true, 'that spot is now inside the slab');
  assert.ok(Math.abs(g.raycast(20, 1, 48, -1, 0, 0, 200) - (20 - o.x0)) < 1e-6, 'rays stop at the west slab');
  assert.equal(g.raycastHit(20, 1, 48, -1, 0, 0, 200).nx, 1, 'bullets bounce off the face that looks into the arena');
  assert.equal(g.cellClosed(1, 10), true);
  assert.ok(!g.los(eye, far), 'the slab blocks sight');
});

test('a wall shoves a player along instead of hurting them while there is room', () => {
  const game = wallGame(), a = game.actors[0];
  a.pos = { x: 44, y: 0, z: 48 };   // open mid lane
  runWalls(game, CLOSE.start + 55);
  const o = game.grid.openBounds();
  assert.ok(a.alive);
  assert.ok(a.pos.x > 44.2, 'moved east');
  assert.ok(a.pos.x - MOVE.radius >= o.x0 - 1e-6, `pushed clear of the slab (x=${a.pos.x}, edge ${o.x0})`);
});

test('anyone still standing when the walls meet is squashed', () => {
  const game = wallGame(), a = game.actors[0];
  a.pos = { x: 48, y: 0, z: 48 };
  runWalls(game, CLOSE.end - 5);
  assert.ok(a.alive, 'still room just before the end');
  runWalls(game, 10);
  assert.equal(a.alive, false);
  assert.ok(game.drainEvents().some(e => e.type === 'feed' && /squashed by the walls/.test(e.text)));
});

test('a player pinned between a wall and a solid block is squashed early', () => {
  const free = wallGame(), pinned = wallGame();
  for (const g of [free, pinned]) g.actors[0].pos = { x: 11.5, y: 0, z: 40.5 };   // west lane, cell (3, 13)
  for (let y = 0; y < 3; y++) pinned.grid.set(4, y, 13, STATIC);                   // solid block right behind them
  runWalls(free, CLOSE.start + 15); runWalls(pinned, CLOSE.start + 15);
  assert.equal(free.actors[0].alive, true, 'with room to go they are just pushed along');
  assert.equal(pinned.actors[0].alive, false, 'nowhere to be pushed');
  assert.ok(pinned.timer === ROUND.time);
});

test('a planted bomb goes off when the walls reach it; a dropped one is nudged ahead of them', () => {
  const game = wallGame();
  game.bomb = { state: 'planted', carrier: null, pos: { x: 6, y: 0, z: 20 }, fuse: 40, site: 'A' };
  runWalls(game, CLOSE.start + 8);
  assert.equal(game.bomb.fuse, 0);
  const g2 = wallGame();
  g2.bomb = { state: 'dropped', carrier: null, pos: { x: 6, y: 0, z: 20 }, fuse: 0, site: null };
  runWalls(g2, CLOSE.start + 20);
  assert.ok(g2.bomb.pos.x >= g2.grid.openBounds().x0);
});

test('if both teams are crushed with no bomb down, the defenders take the round', () => {
  const game = wallGame();
  for (const a of game.actors) a.pos = { x: 48, y: 0, z: 48 };
  for (let i = 0; i < 60 * (CLOSE.end + 5) && game.state === 'live'; i++) { stepWalls(game, TICK); game.checkRoundEnd(); }
  assert.equal(game.state, 'post');
  assert.equal(game.roundWinner, TEAM.DEF);
  assert.equal(game.roundReason, 'Everyone was crushed');
});

test('blocks are not dropped where the walls are about to be', () => {
  const game = wallGame(), g = game.grid;
  const cells = orient(1, 0, 0);
  const first = (xs, zs) => { for (const x of xs) for (const z of zs) if (validPlacement(g, cells, x, z, null) !== null) return [x, z]; return null; };
  const edge = first([3, 4], [16, 17, 18, 19, 20]), mid = first([14, 15, 16], [10, 11, 12, 13]);
  assert.ok(edge && mid, 'there are legal spots at the edge and in the middle');
  runWalls(game, CLOSE.start + 10);
  assert.equal(validPlacement(g, cells, edge[0], edge[1], null), null, 'too close to the slab now');
  assert.notEqual(validPlacement(g, cells, mid[0], mid[1], null), null, 'the middle is still fair game');
});

test('the countdown reaches zero when the walls start and the round resets them', () => {
  const game = wallGame();
  assert.equal(wallsIn(game), CLOSE.start);
  runWalls(game, CLOSE.start + 5);
  assert.equal(wallsIn(game), 0);
  game.startRound();
  assert.equal(game.grid.walls[0].inset, 0);
  assert.equal(game.grid.boxHits(9.65, 1, 48, 10.35, 2.8, 48.7), false);
});

// ---- a fully destructible arena: map walls, the floor, holes and pistons ----
import { BEDROCK_TOP, liftSpec } from '../public/src/lifts.js';

test('the world is a floor over open air over bedrock, with nothing else below', () => {
  const g = buildMap();
  assert.equal(g.get(10, -1, 10), FLOOR);
  assert.equal(g.get(10, -2, 10), EMPTY);
  assert.equal(g.get(10, -PIT, 10), BEDROCK);
  assert.equal(g.get(10, -PIT - 5, 10), BEDROCK);
  assert.equal(BEDROCK_TOP, -(PIT - 1) * CELL_M);
});

test('map walls take bullets like any block and eventually break; bedrock never does', () => {
  const { game, s } = bulletRange('rifle');
  const g = game.grid;
  g.set(16, 0, 10, STATIC);
  const shots = shootUntilBroken(game, s, 'rifle');
  assert.ok(shots >= 15 && shots <= 40, `a map wall took ${shots} rifle shots`);
  assert.equal(g.get(16, 0, 10), EMPTY);
  assert.ok(game.drainEvents().some(e => e.type === 'blocksBroken' && e.cells.some(c => c.v === STATIC)));
});

test('a rocket blows a hole through the floor and the blocks around it', () => {
  const { game, s } = rocketRange();
  const g = game.grid;
  g.set(16, 0, 10, STATIC);
  const at = { x: 49.5, y: 0.2, z: 61.5 };   // low over floor cell (16, 20)
  game.explodeRocket({ owner: s, id: 1 }, at, null);
  assert.equal(g.get(16, -1, 20), EMPTY, 'the floor under the blast is gone');
  assert.equal(g.get(16, -PIT, 20), BEDROCK, 'but the bedrock below it is not');
  assert.ok(g.get(30, -1, 30) === FLOOR, 'floor well away from the blast is untouched');
  game.explodeRocket({ owner: s, id: 2 }, { x: 49.5, y: 1.5, z: 33.06 }, null);
  assert.equal(g.get(16, 0, 10), EMPTY, 'map walls break to rockets as well');
});

test('floor cells can be shot out and bedrock cannot', () => {
  const { game, s } = bulletRange('rifle');
  const g = game.grid;
  s.pos = { x: 49.5, y: 0, z: 70 }; s.pitch = -Math.atan(1.62 / 10);   // aim at the floor 10 m ahead
  g.set(16, 0, 10, EMPTY);
  let n = 0;
  while (g.get(16, -1, 20) === FLOOR && n++ < 400) { s.recoil = 0; s.recoilYaw = 0; s.shotStreak = 0; s.pitch = -Math.atan2(1.62, 70 - 61.5); game.fire(s, WEAPONS.rifle); }
  assert.equal(g.get(16, -1, 20), EMPTY, `floor broke after ${n} shots`);
  assert.equal(g.get(16, -PIT, 20), BEDROCK);
});

test('walking into a hole means falling to the bedrock, taking fall damage, and the world stops you there', () => {
  const game = new Game({ seed: 4, human: false, teamSize: 1, pieces: false, items: false });
  game.grid.flatten(); game.grid.lifts = [];
  game.state = 'live'; game.timer = 100;
  for (const x of game.actors) x.brain = null;
  const a = game.actors[0]; a.hasBomb = false; game.bomb.carrier = null;
  const hole = { x: 21, z: 17 };
  game.grid.set(hole.x, -1, hole.z, EMPTY);
  a.pos = { x: (hole.x + 0.5) * CELL_M, y: 0, z: (hole.z + 0.5) * CELL_M }; a.vel = { x: 0, y: 0, z: 0 }; a.onGround = true;
  for (let i = 0; i < 240; i++) game.step(TICK);
  assert.ok(Math.abs(a.pos.y - BEDROCK_TOP) < 0.05, `landed on the bedrock at y=${a.pos.y}`);
  assert.ok(a.alive && a.hp < 100 && a.hp > 40, `took fall damage, hp=${a.hp}`);
  assert.ok(a.onGround);
});

test('a short drop onto a lower block is safe', () => {
  const game = new Game({ seed: 4, human: false, teamSize: 1, pieces: false, items: false });
  game.grid.flatten(); game.grid.lifts = []; game.state = 'live'; game.timer = 100;
  for (const x of game.actors) x.brain = null;
  const a = game.actors[0];
  a.pos = { x: 48, y: 4, z: 48 }; a.vel = { x: 0, y: 0, z: 0 }; a.onGround = false;
  for (let i = 0; i < 120; i++) game.step(TICK);
  assert.equal(a.hp, 100);
});

test('a falling block drops into a hole in the floor and rests on the bedrock', () => {
  const game = new Game({ seed: 4, human: false, teamSize: 1 });
  game.grid.flatten(); game.state = 'live'; game.timer = 100;
  for (let dz = 0; dz < 2; dz++) for (let dx = 0; dx < 2; dx++) game.grid.set(16 + dx, -1, 14 + dz, EMPTY);
  const cells = orient(1, 0, 0);
  assert.equal(restHeight(game.grid, cells, 16, 14), -PIT + 1, 'an O over a 2x2 hole falls to the bedrock');
  assert.equal(restHeight(game.grid, cells, 20, 14), 0, 'elsewhere it still lands on the floor');
  game.piece = { shapeId: 1, rot: 0, pose: 0, mirror: false, cells, x: 16, y: -PIT + 1, z: 14, t: 0, drop: 54, rev: 0, controlled: true, aiDone: true, fast: false };
  for (let i = 0; i < 60 * 12 && game.piece; i++) game.stepPiece(TICK);
  assert.equal(game.piece, null);
  assert.equal(game.grid.get(16, -PIT + 1, 14), 2);
});

test('pistons sink into the floor, leaving an open shaft, and rise through it again', () => {
  const game = new Game({ seed: 4, human: false, teamSize: 1, pieces: false, items: false });
  const deep = game.grid.lifts.filter(L => L.deep);
  assert.ok(deep.length >= 4, 'several pistons');
  assert.ok(game.grid.lifts.length >= 12, 'plenty of lifts');
  const L = deep[0], spec = L.spec;
  for (let z = L.cz0; z <= L.cz1; z++) for (let x = L.cx0; x <= L.cx1; x++) {
    assert.equal(game.grid.get(x, -1, z), EMPTY, 'the shaft is a hole in the floor');
    assert.equal(game.grid.get(x, -PIT, z), BEDROCK);
  }
  assert.equal(L.y0, BEDROCK_TOP);
  assert.equal(liftTop(spec.down - 0.1, 0, spec), BEDROCK_TOP, 'rests on the bedrock');
  assert.equal(liftTop(spec.down + spec.travel + 0.1, 0, spec), spec.rise, 'tops out above the floor');
  let min = Infinity, max = -Infinity;
  for (let t = 0; t < 40; t += 0.1) { const y = liftTop(t, L.offset, spec); min = Math.min(min, y); max = Math.max(max, y); }
  assert.ok(min <= BEDROCK_TOP + 1e-9 && max >= spec.rise - 1e-9, 'sinks all the way down and comes all the way up');
  assert.ok(liftSpec({ rise: 6 }).rise === 6 && liftSpec({}).rise === LIFT.rise);
});

test('someone who falls down a shaft can ride the piston back up', () => {
  const game = new Game({ seed: 4, human: false, teamSize: 1, pieces: false, items: false });
  game.state = 'live'; game.timer = 100;
  const L = game.grid.lifts.find(l => l.deep);
  for (const x of game.actors) x.brain = null;
  const a = game.actors[0]; a.hasBomb = false; game.bomb.carrier = null;
  // Park the piston at the bottom and start its rise on the next tick.
  game.liftT = 0; L.offset = L.spec.down - 0.02; L.y1 = BEDROCK_TOP;
  a.pos = { x: (L.x0 + L.x1) / 2, y: BEDROCK_TOP, z: (L.z0 + L.z1) / 2 }; a.vel = { x: 0, y: 0, z: 0 }; a.onGround = true;
  let peak = -Infinity;
  for (let i = 0; i < 60 * 9; i++) { game.step(TICK); peak = Math.max(peak, a.pos.y); assert.ok(a.alive); }
  assert.ok(peak > 0, `carried up through the floor, peak y=${peak.toFixed(1)}`);
});

test('a bot that has fallen into the pit walks to a piston and rides back up', () => {
  const game = new Game({ seed: 6, human: false, teamSize: 1, pieces: false, items: false });
  game.state = 'live'; game.timer = 100;
  const att = game.actors.find(a => a.team === 'attackers'), def = game.actors.find(a => a.team === 'defenders');
  att.hasBomb = false; game.bomb.carrier = null;
  const L = game.grid.lifts.find(l => l.deep);
  att.pos = { x: (L.x0 + L.x1) / 2 + 7, y: BEDROCK_TOP, z: (L.z0 + L.z1) / 2 }; att.vel = { x: 0, y: 0, z: 0 }; att.onGround = true;
  def.pos = { x: 45, y: 0, z: 90 };
  let out = false;
  for (let i = 0; i < 60 * 70 && !out; i++) { def.hp = 1e9; att.hp = 1e9; game.step(TICK); out = att.pos.y > -0.5; }
  assert.ok(out, `bot is still down at y=${att.pos.y.toFixed(1)}`);
});

test('crates break to bullets and rockets', () => {
  const { game, s } = bulletRange('rifle');
  const g = game.grid;
  g.set(16, 0, 10, EMPTY);
  g.crates.push({ cx: 16, cy: 0, cz: 10, x0: 48.7, x1: 50.3, y0: 0, y1: 1.2, z0: 30.7, z1: 32.3 });
  let n = 0;
  s.pitch = -Math.atan(0.3 / 48);
  while (g.crates.length && n++ < 60) { s.recoil = 0; s.recoilYaw = 0; s.shotStreak = 0; game.fire(s, WEAPONS.rifle); }
  assert.equal(g.crates.length, 0, `crate broke after ${n} shots`);
  assert.ok(n > 3, 'but not at once');
  g.crates.push({ cx: 16, cy: 0, cz: 10, x0: 48.7, x1: 50.3, y0: 0, y1: 1.2, z0: 30.7, z1: 32.3 });
  game.explodeRocket({ owner: s, id: 9 }, { x: 49.5, y: 1.5, z: 33.5 }, null);
  assert.equal(g.crates.length, 0, 'a rocket takes a crate out');
});

test('the bomb dropped on a floor that is shot away ends up in the pit', () => {
  const { game, s } = rocketRange();
  game.bomb.state = 'dropped'; game.bomb.pos = { x: 49.5, y: 0, z: 61.5 };
  game.explodeRocket({ owner: s, id: 1 }, { x: 49.5, y: 0.3, z: 61.5 }, null);
  assert.equal(game.bomb.pos.y, BEDROCK_TOP);
});

test('a new round puts the walls, floor and pistons back', () => {
  const game = new Game({ seed: 3, human: false, teamSize: 1, pieces: false });
  game.grid.set(10, -1, 10, EMPTY); game.grid.set(16, 0, 16, STATIC); game.grid.version++;
  const wall = [...game.grid.cells.keys()].length;
  game.grid.set(1, 0, 1, EMPTY);
  game.startRound();
  assert.equal(game.grid.get(10, -1, 10), FLOOR);
  assert.equal(game.grid.get(1, 0, 1), STATIC);
  assert.ok(wall > 0);
});

// ---- fall damage and the death cam ----
import { fallDamage } from '../public/src/actor.js';
import { deathView, DEATH_CAM } from '../public/src/deathcam.js';
import { cellCentre } from '../public/src/grid.js';

// A lone human over open floor, dropped from `height` metres. Runs until they land or die.
function dropFrom(height) {
  const game = new Game({ seed: 3, human: true, pieces: false, items: false, teamSize: 1 });
  game.state = 'live';
  for (const b of game.actors) if (b !== game.human) b.alive = false;
  const a = game.human, [cx, cz] = SPAWNS[a.team].cells[0], p = cellCentre(cx, 0, cz);
  a.pos = { x: p.x, y: height, z: p.z }; a.onGround = false;
  for (let i = 0; i < 900 && a.alive && !(a.onGround && i > 5); i++) game.step(TICK);
  return { game, a, events: game.drainEvents() };
}

test('a small drop costs nothing, a bigger one takes health, a huge one kills', () => {
  for (const h of [2, 4.5, 5.5]) assert.equal(dropFrom(h).a.hp, 100, `${h} m is free`);
  const mid = dropFrom(15).a;
  assert.ok(mid.alive && mid.hp < 100 && mid.hp > 40, `15 m hurts but does not kill (hp ${mid.hp})`);
  const high = dropFrom(24).a;
  assert.ok(high.alive && high.hp < mid.hp, 'a higher fall hurts more');
  const dead = dropFrom(34);
  assert.equal(dead.a.alive, false);
  assert.equal(dead.a.hp, 0);
});

test('damage climbs in a straight line from the safe drop to the lethal one', () => {
  assert.equal(fallDamage(MOVE.fallSafe), null);
  assert.ok(Math.abs(fallDamage((MOVE.fallSafe + MOVE.fallLethal) / 2) - 50) < 1e-9);
  assert.ok(fallDamage(MOVE.fallLethal) >= 100, 'the lethal height always kills from full health');
  assert.ok(fallDamage(1000) >= 100);
});

test('the full 15 m drop into the pit hurts without killing', () => {
  const dmg = fallDamage(5 * CELL_M);
  assert.ok(Math.abs(dmg - 37.5) < 1e-9 && dmg < 100);
});

test('a landing announces itself, hurts the player and a fatal one says why', () => {
  const hit = dropFrom(15);
  assert.ok(hit.events.some(e => e.type === 'fall' && e.actor === hit.a && e.damage > 0));
  assert.ok(hit.events.some(e => e.type === 'hurt' && e.actor === hit.a && e.cause === 'fall'));
  assert.ok(!dropFrom(3).events.some(e => e.type === 'fall'), 'a safe landing is silent');
  const fatal = dropFrom(40);
  const d = fatal.events.find(e => e.type === 'death');
  assert.equal(d.actor, fatal.a);
  assert.equal(d.cause, 'fall');
  assert.equal(d.reason, 'You fell too far');
  assert.ok(fatal.events.some(e => e.type === 'feed' && e.text === 'You fell too far'));
});

test('feed and death messages use the right grammar for the human', () => {
  const g = new Game({ seed: 4, human: true, pieces: false, items: false, teamSize: 1 });
  g.state = 'live';
  g.kill(g.human, null, 'piece');
  const ev = g.drainEvents();
  assert.ok(ev.some(e => e.type === 'feed' && e.text === 'You were crushed'));
  assert.equal(ev.find(e => e.type === 'death').reason, 'You were crushed');
});

test('rocket jumps and lift rides stay inside the free drop', () => {
  assert.ok(MOVE.fallSafe >= 4.5, 'a lift ride (LIFT.rise 4.5 m) is free');
  const apex = WEAPONS.rocket.knock * WEAPONS.rocket.knock / (2 * MOVE.gravity);
  assert.ok(apex < MOVE.fallSafe, 'the top of a rocket jump is free to land from');
});

test('the death cam starts at the eyes, circles the body, and stays out of walls', () => {
  const { game, a } = dropFrom(40);
  const eye = { x: a.pos.x, y: a.pos.y + 1.62, z: a.pos.z };
  const v0 = deathView(game.grid, a, 0);
  assert.equal(v0.mode, 'death');
  assert.ok(Math.hypot(v0.x - eye.x, v0.y - eye.y, v0.z - eye.z) < 0.01, 'begins exactly at the eyes');
  for (let t = 0; t <= DEATH_CAM; t += 0.1) {
    const v = deathView(game.grid, a, t);
    assert.ok(Number.isFinite(v.x + v.y + v.z + v.yaw + v.pitch));
    assert.ok(!game.grid.boxHits(v.x - 0.1, v.y - 0.1, v.z - 0.1, v.x + 0.1, v.y + 0.1, v.z + 0.1), `camera is in open air at t=${t.toFixed(1)}`);
  }
  const far = deathView(game.grid, a, 1.5), d = Math.hypot(far.x - a.pos.x, far.z - a.pos.z);
  assert.ok(d > 1 && d < 4.5, `orbits close to the body (${d.toFixed(2)} m)`);
});

test('levels: stairwells, lower cover and mezzanines are built and keep clear of lifts and crates', async () => {
  const { STAIRWELLS, MEZZANINES } = await import('../public/src/levels.js');
  const { LIFT_SPOTS } = await import('../public/src/lifts.js');
  const g = buildMap();
  const inR = (r, x, z) => x >= r[0] && x <= r[1] && z >= r[2] && z <= r[3];
  for (const w of STAIRWELLS) {
    assert.equal(g.get(w.rect[0], -1, w.rect[2]), EMPTY);
    assert.ok(LIFT_SPOTS.every(l => l.rect[1] < w.rect[0] || l.rect[0] > w.rect[1] || l.rect[3] < w.rect[2] || l.rect[2] > w.rect[3]));
    assert.ok(g.crates.every(c => !inR(w.rect, c.cx, c.cz)));
  }
  for (const m of MEZZANINES) {
    assert.equal(g.get(m.deck[0], 2, m.deck[2]), STATIC);
    assert.equal(g.get(m.deck[0], 1, m.deck[2]), EMPTY);
    assert.ok(g.crates.every(c => !inR(m.deck, c.cx, c.cz) && m.steps.every(s => !inR(s, c.cx, c.cz))));
  }
  const nav = new Nav(g);
  const deck = MEZZANINES[0].deck, from = { x: 6, y: 0, z: 11 };
  const p = nav.path(from, { x: deck[0], y: 3, z: deck[2] });
  assert.ok(p && p.length > 2, 'bots can climb the stairs to the mezzanine');
});

test('falling pieces can land in a stairwell and on a mezzanine deck', async () => {
  const { STAIRWELLS, MEZZANINES } = await import('../public/src/levels.js');
  const g = buildMap();
  const cells = orient(1, 0, 0);   // flat O piece, 2x2
  const w = STAIRWELLS[0].rect;
  const yw = validPlacement(g, cells, w[0], w[2], null);
  assert.ok(yw !== null && yw < 0, 'a piece over a stairwell falls to the lower level');
  const d = MEZZANINES[0].deck;
  const yd = validPlacement(g, cells, d[0], d[2], null);
  assert.equal(yd, 3, 'a piece over a mezzanine deck rests on the deck');
});

test('with no bomb, nobody carries one and time goes to the side with more players left', () => {
  const game = new Game({ seed: 4, human: false, teamSize: 2, pieces: false });
  assert.ok(!game.actors.some(a => a.hasBomb), 'no bomb carrier');
  game.state = 'live';
  game.actors.find(a => a.team === TEAM.DEF).alive = false;
  game.timer = 0;
  game.checkRoundEnd();
  assert.equal(game.roundWinner, TEAM.ATT);
  const g2 = new Game({ seed: 4, human: false, teamSize: 2, pieces: false });
  g2.state = 'live'; g2.timer = 0; g2.checkRoundEnd();
  assert.equal(g2.roundWinner, TEAM.DEF, 'a tie on time goes to the defenders');
});

test('respawn mode: the dead come back protected, and the first team to the kill target takes the round', () => {
  const game = new Game({ seed: 4, human: false, teamSize: 2, pieces: false, respawn: true });
  game.state = 'live'; game.timer = 100;
  const v = game.actors.find(a => a.team === TEAM.DEF), k = game.actors.find(a => a.team === TEAM.ATT);
  game.kill(v, k, 'rifle');
  assert.equal(game.kills.attackers, 1);
  for (let i = 0; i < 60 * 3.2; i++) game.stepRespawns(TICK);
  assert.ok(v.alive, 'back after the delay');
  assert.ok(v.protectT > 0);
  const hp = v.hp; game.damage(v, 50, k, 'rifle');
  assert.equal(v.hp, hp, 'spawn protection blocks damage');
  game.kills.attackers = RESPAWN.kills; game.checkRoundEnd();
  assert.equal(game.roundWinner, TEAM.ATT);
});
