/* Calafate (udaw:zombie_caulker): reparaba cascos y ahora los abre. Se mete
 * debajo del barco y lo golpea; a bordo se oye. No lo hunde el solo: para cuando
 * el casco esta a punto de ceder. Pegarle lo interrumpe unos segundos. */

import { world, system } from "@minecraft/server";
import { woodSplinters } from "../fx.js";
import { warnCrew } from "./big_ship.js";
import { act, attempt, begin, eachTick, face, finish, flat, herd, sound } from "./zombie_kit.js";
import { SHIP, clamp, onShip, steer, timers, wet } from "./sea_kit.js";

// ───────── Ajustes ─────────
const FIND = 44;                        // a que distancia nota un barco
const CREW_NEAR = 24;                   // solo va a por barcos con alguien cerca
const PER_SHIP = 2;
const SWIM = 0.2, SWIM_TICKS = 500;
const DEPTH = -3.3;                     // sus pies, respecto al barco: el mazo llega a la quilla
const SWING = 40, HIT = 23;             // la animacion dura SWING y el golpe cae en HIT
const DAMAGE = 5;                       // de los 400 del casco, por golpe
const SAFE_HULL = 0.2;                  // de aqui no lo baja
const FLINCH = 30;
const REST = 600;
const WARN_EVERY = 600;

const warned = timers();
const healthOf = (ship) => ship.getComponent("minecraft:health");
const crewed = (ship) => ship.dimension.getPlayers({ location: ship.location, maxDistance: CREW_NEAR }).length > 0;
const soundHull = (ship) => { const h = healthOf(ship); return h.currentValue > h.effectiveMax * SAFE_HULL; };

function findShip(entity) {
  const near = entity.dimension.getEntities({ type: SHIP, location: entity.location, maxDistance: FIND });
  return near.find((ship) => attempt(() => crewed(ship) && soundHull(ship) && workers(ship) < PER_SHIP));
}
function workers(ship) {
  let n = 0;
  for (const s of caulkers.values()) if (s.ship === ship.id && s.move) n++;
  return n;
}

function approach(s, ship) {
  const { entity } = s;
  s.ship = ship.id;
  s.spot = [Math.random() * 9 - 6.5, Math.random() < 0.5 ? -0.8 : 0.8];
  const move = begin(s, "approach", 1);
  eachTick((n) => {
    if (!move.on()) return false;
    if (n > SWIM_TICKS || !ship.isValid || !wet(entity)) { leave(s); return false; }
    const goal = onShip(ship, ...s.spot, DEPTH), at = entity.location;
    const far = flat(at, goal), dy = goal.y - at.y;
    if (far < 0.8 && Math.abs(dy) < 0.8) { hammer(s, ship); return false; }
    // Primero baja: si no, se topa con el costado
    const speed = far < 7 && dy < -0.8 ? 0.05 : Math.min(SWIM, far), k = far ? speed / far : 0;
    steer(entity, { x: (goal.x - at.x) * k, y: clamp(dy, -0.18, 0.18), z: (goal.z - at.z) * k });
    if (far > 1) face(entity, goal);
    return true;
  });
}

function hammer(s, ship) {
  const { entity } = s;
  const move = begin(s, "hammer", 2);
  const turn = Math.random() * 360;
  let swing = 0;
  s.flinch = 0;
  eachTick((n) => {
    if (!move.on()) return false;
    if (!ship.isValid || (n % 20 === 0 && !crewed(ship))) { leave(s); return false; }
    // El barco se mueve: va pegado a el
    entity.teleport(onShip(ship, ...s.spot, DEPTH), { rotation: { x: 0, y: ((ship.getRotation().y + turn + 180) % 360) - 180 }, checkForBlocks: false });
    if (n % 10 === 0 && !wet(entity)) { leave(s); return false; }
    if (s.flinch > 0) {
      if (s.flinch === FLINCH) act(entity, 3);
      if (--s.flinch === 0) { act(entity, 2); swing = 0; }
      return true;
    }
    if (swing++ % SWING !== HIT) return true;
    return blow(s, ship);
  });
}

function blow(s, ship) {
  const { entity } = s, { dimension } = ship;
  const health = healthOf(ship), least = health.effectiveMax * SAFE_HULL;
  health.setCurrentValue(Math.max(least, health.currentValue - DAMAGE));
  const at = onShip(ship, ...s.spot, -1.4), deck = onShip(ship, ...s.spot, 2);
  woodSplinters(dimension, at, { x: 0, y: -1, z: 0 });
  attempt(() => dimension.spawnParticle("minecraft:basic_bubble_particle", at));
  attempt(() => dimension.playSound("mob.zombie.wood", deck, { volume: 1.8, pitch: 0.55 + Math.random() * 0.1 }));
  if (health.currentValue <= least) {
    attempt(() => dimension.playSound("mob.zombie.woodbreak", deck, { volume: 1.6, pitch: 0.6 }));
    warnCrew(ship, "udaw.sea.failing");
    leave(s);
    return false;
  }
  if (!warned.has(ship.id)) {
    warned.set(ship.id, WARN_EVERY);
    warnCrew(ship, "udaw.sea.knock");
  }
  sound(entity, "mob.zombie.say", 0.7, 0.8);
  return true;
}

function leave(s) {
  s.ship = undefined;
  s.next = system.currentTick + REST;
  finish(s);
}

const caulkers = herd("udaw:zombie_caulker", {
  every: 20,
  think(s) {
    if (!wet(s.entity)) return;
    const ship = findShip(s.entity);
    if (ship) approach(s, ship);
  }
});

try {
  world.afterEvents.entityHurt.subscribe((ev) => {
    const s = caulkers.get(ev.hurtEntity.id);
    if (s?.move?.name === "hammer") s.flinch = FLINCH;
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to world.entityHurt: ${error}`);
}
