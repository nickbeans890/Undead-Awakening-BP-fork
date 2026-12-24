/* Mina (udaw:zombie_mine): un ahogado hinchado atado a un barril de polvora.
 * Flota y la corriente la lleva hacia el barco o el nadador mas cercano. Revienta
 * al tocarlo, y tambien poco despues de morir: mejor dispararle de lejos. */

import { world, system } from "@minecraft/server";
import { dangerRing, waterSplash } from "../fx.js";
import { act, attempt, foesAround, herd, isTarget, sound } from "./zombie_kit.js";
import { HOSTILE_SHIP, SHIP, bob, hullGap, steer, wet } from "./sea_kit.js";

// ───────── Ajustes ─────────
const EVERY = 2;
const FIND_SHIP = 40, FIND_PLAYER = 28;
const DRIFT = 0.05;                     // bloques por tick
const SUBMERGED = 0.4;
const TOUCH_SHIP = 1.1, TOUCH_FOE = 2.4;
const FUSE = 24, DEATH_FUSE = 12;
const POWER = 3.5;
const SHIP_DAMAGE = 45;                 // de los 400 del casco

const ships = (dimension, location, maxDistance) =>
  [SHIP, HOSTILE_SHIP].flatMap((type) => dimension.getEntities({ type, location, maxDistance }));

/** Hacia donde la lleva la corriente; sin nadie cerca, a la deriva. */
function current(s) {
  const { entity } = s, { dimension, location: at } = entity;
  const ship = ships(dimension, at, FIND_SHIP)[0];
  const goal = ship ?? dimension.getPlayers({ location: at, maxDistance: FIND_PLAYER, closest: 4 })
    .find((p) => isTarget(p) && Math.abs(p.location.y - at.y) < 6);
  if (!goal) { s.heading += (Math.random() - 0.5) * 0.6; return { x: Math.cos(s.heading), z: Math.sin(s.heading) }; }
  const x = goal.location.x - at.x, z = goal.location.z - at.z, l = Math.hypot(x, z) || 1;
  return { x: x / l, z: z / l };
}

const touches = ({ dimension, location: at }) =>
  ships(dimension, at, 14).some((ship) => hullGap(ship, at) < TOUCH_SHIP) || foesAround(dimension, at, TOUCH_FOE).length > 0;

function light(s) {
  s.fuse = FUSE;
  act(s.entity, 1);
  sound(s.entity, "random.fuse", 2, 1);
  dangerRing(s.entity.dimension, { ...s.entity.location, y: s.entity.location.y + SUBMERGED }, POWER, FUSE / 20);
}

function boom(dimension, at) {
  const near = ships(dimension, at, 14).filter((ship) => hullGap(ship, at) < POWER)
    .map((ship) => ({ ship, left: ship.getComponent("minecraft:health").currentValue - SHIP_DAMAGE }));
  attempt(() => dimension.createExplosion({ x: at.x, y: at.y + 0.6, z: at.z }, POWER, { breaksBlocks: world.gameRules.mobGriefing, causesFire: false }));
  waterSplash(dimension, at);
  // El casco pierde siempre lo mismo, le haya hecho lo que le haya hecho la explosion
  for (const { ship, left } of near) attempt(() => {
    const health = ship.getComponent("minecraft:health");
    if (health.currentValue <= left) return;
    if (left > 0) health.setCurrentValue(left); else ship.kill();
  });
}

const mines = herd("udaw:zombie_mine", {
  every: EVERY,
  meet(s) { s.heading = Math.random() * Math.PI * 2; s.beat = Math.floor(Math.random() * 20); },
  think(s) {
    const { entity } = s;
    s.beat++;
    if (s.fuse !== undefined && (s.fuse -= EVERY) <= 0) {
      const { dimension, location } = entity;
      entity.remove();
      boom(dimension, location);
      return;
    }
    const afloat = wet(entity, 0.1);
    if (afloat) {
      if (!s.way || s.beat % 10 === 0) s.way = current(s);
      steer(entity, { x: s.way.x * DRIFT, y: bob(entity, SUBMERGED), z: s.way.z * DRIFT });
    }
    if (s.fuse === undefined && s.beat % 4 === 0 && touches(entity)) light(s);
  }
});

try {
  world.afterEvents.entityDie.subscribe((ev) => {
    const dead = ev.deadEntity;
    if (attempt(() => dead.typeId) !== "udaw:zombie_mine") return;
    const { dimension, location } = dead;
    mines.delete(dead.id);
    // Por otra explosion salta casi a la vez: una arrastra a las demas
    const chained = /xplosion/.test(ev.damageSource.cause);
    const fuse = chained ? 3 + Math.floor(Math.random() * 6) : DEATH_FUSE;
    if (!chained) attempt(() => dimension.playSound("random.fuse", location, { volume: 2, pitch: 1.6 }));
    dangerRing(dimension, { ...location, y: location.y + SUBMERGED }, POWER, fuse / 20);
    system.runTimeout(() => attempt(() => boom(dimension, location)), fuse);
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to world.entityDie: ${error}`);
}
