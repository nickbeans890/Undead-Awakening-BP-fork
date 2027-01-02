/* Naufrago (udaw:zombie_castaway): un cuerpo tirado en la playa junto a los restos de
 * un barco. Se levanta si te acercas, si le das la espalda o si abres la caja. Tumbado
 * recibe el doble. Algunos son solo un cuerpo y no se levantan nunca.
 *
 * Posturas (udaw:act): 1 tumbado, 2 levantandose
 * Para probarlo: /scriptevent udaw:wreck [still] deja uno cerca de ti */

import { world, system, Difficulty } from "@minecraft/server";
import { isSilent } from "../silence.js";
import { corpseLook } from "../corpse.js";
import { ground } from "./patrol.js";
import { act, attempt, begin, cover, dirTo, expose, flat, foesAround, herd, finish, isTarget, sound } from "./zombie_kit.js";
import { surfaceAt, towardsWater } from "./sea_kit.js";

const TYPE = "udaw:zombie_castaway", WRECK = "udaw:wreckage";
const UP = "udaw_risen", STILL = "udaw_still";      // ya se levanto / no se levanta
const NEXT = "udaw:wreck_next";                     // en el jugador: cuando puede encontrar otro
const LYING = 1, RISING = 2;
const LYING_CORPSE = "udaw:corpse_zombie_castaway_lying";

// ───────── Ajustes ─────────
const TOUCH = 1.9, TOUCH_SNEAKING = 1.1;
const NOTICED = 5.5, BEHIND = 8;        // tras pasar tan cerca, se levanta si le das la espalda
const TURNED = -0.25;
const RISE = 28, RUSH = 60;
const CRATE_NEAR = 5;
const ROLL_EVERY = 400, CHANCE = 0.45;
const REST = [7000, 14000];             // de unos 6 a 12 minutos
const PLACE_AT = [26, 42], TRIES = 12;
const STILL_CHANCE = 0.3, CRATE_CHANCE = 0.8;
const AWAY = 64;                        // sin otro a esta distancia
const SHORE = 7;

const between = ([a, b]) => a + Math.random() * (b - a);

/** Otro zombi lo saca ya de pie (la noche de marea). */
export const standing = (entity) => entity.addTag(UP);

function rise(s) {
  const { entity } = s;
  s.lying = false;
  s.rest = undefined;
  entity.addTag(UP);
  corpseLook.delete(entity.id);
  const move = begin(s, "rise", RISING);
  sound(entity, "mob.zombie.say", 1.3, 0.8);
  sound(entity, "step.sand", 1, 0.7);
  move.after(RISE, () => {
    cover(entity);
    finish(s);
    attempt(() => entity.addEffect("speed", RUSH, { amplifier: 1, showParticles: false }));
  });
}

/** ¿Le esta dando la espalda despues de haberlo tenido al lado? */
function turnedAway(s, p, d, at) {
  if (d < NOTICED) s.met = p.id;
  if (s.met !== p.id || d > BEHIND) return false;
  const look = p.getViewDirection(), to = dirTo(p.location, at);
  return look.x * to.x + look.z * to.z < TURNED;
}

const bodies = herd(TYPE, {
  every: 5,
  meet(s) {
    if (s.entity.hasTag(UP)) return;
    s.lying = true;
    s.rest = "udaw:ashore";
    act(s.entity, LYING);
    expose(s.entity, 1e9);
    corpseLook.set(s.entity.id, LYING_CORPSE);
  },
  think(s) {
    if (!s.lying || s.entity.hasTag(STILL)) return;
    const { entity } = s, at = entity.location;
    const near = foesAround(entity.dimension, at, BEHIND);
    if (!near.length) return;
    // La caja solo cuenta si ya la habia visto entera
    const crate = s.crate ?? entity.dimension.getEntities({ type: WRECK, location: at, maxDistance: CRATE_NEAR })[0];
    s.crate = crate;
    if (crate && !crate.isValid) { rise(s); return; }
    for (const foe of near) {
      const d = flat(foe.location, at);
      if (Math.abs(foe.location.y - at.y) > 3) continue;
      if (d < (foe.isSneaking ? TOUCH_SNEAKING : TOUCH) || (foe.typeId === "minecraft:player" && turnedAway(s, foe, d, at))) { rise(s); return; }
    }
  }
});

try {
  world.afterEvents.entityHurt.subscribe((ev) => {
    const s = bodies.size && bodies.get(ev.hurtEntity.id);
    if (!s || !s.lying || s.move) return;
    attempt(() => { if (!s.entity.hasTag(STILL) && s.entity.getComponent("minecraft:health").currentValue > 0) rise(s); });
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to world.entityHurt: ${error}`);
}

// ───────── Restos en la playa ─────────
const SAND = /sand|gravel/;

function beachNear(player) {
  const { dimension, location: at } = player, look = player.getViewDirection();
  for (let i = 0; i < TRIES; i++) {
    const a = Math.random() * Math.PI * 2, r = between(PLACE_AT), d = { x: Math.cos(a), z: Math.sin(a) };
    // Que no aparezca delante de sus ojos
    if (d.x * look.x + d.z * look.z > 0.5) continue;
    const x = at.x + d.x * r, z = at.z + d.z * r, top = surfaceAt(dimension, x, z);
    if (!top || top.water || Math.abs(top.y - at.y) > 20) continue;
    const spot = { x, y: top.y + 1, z };
    if (!/beach/.test(attempt(() => dimension.getBiome(spot).id) ?? "") || !SAND.test(dimension.getBlock({ x, y: top.y, z })?.typeId ?? "")) continue;
    if (towardsWater(dimension, spot, SHORE)) return spot;
  }
  return undefined;
}

function wash(dimension, spot, still) {
  const body = dimension.spawnEntity(TYPE, spot);
  if (still) body.addTag(STILL);
  body.setRotation({ x: 0, y: Math.random() * 360 - 180 });
  if (Math.random() >= CRATE_CHANCE) return;
  const a = Math.random() * Math.PI * 2, x = spot.x + Math.cos(a) * 2.2, z = spot.z + Math.sin(a) * 2.2, y = ground(dimension, x, z);
  if (y === undefined || Math.abs(y - spot.y) > 2) return;
  dimension.spawnEntity(WRECK, { x, y, z }).setRotation({ x: 0, y: Math.random() * 360 - 180 });
}

system.runInterval(() => {
  if (world.getDifficulty() === Difficulty.Peaceful || isSilent()) return;
  for (const player of world.getAllPlayers()) {
    try {
      if (player.dimension.id !== "minecraft:overworld" || !isTarget(player) || Math.random() >= CHANCE) continue;
      const now = world.getAbsoluteTime(), next = /** @type {number} */ (player.getDynamicProperty(NEXT) ?? 0);
      if (now < next && next - now <= REST[1]) continue;
      const spot = beachNear(player);
      if (!spot || player.dimension.getEntities({ type: TYPE, location: spot, maxDistance: AWAY, closest: 1 }).length) continue;
      player.setDynamicProperty(NEXT, now + between(REST));
      wash(player.dimension, spot, Math.random() < STILL_CHANCE);
    } catch (e) { console.warn(`[naufrago] ${e}`); }
  }
}, ROLL_EVERY);

try {
  system.afterEvents.scriptEventReceive.subscribe(({ id, message, sourceEntity: p }) => {
    if (id !== "udaw:wreck" || !p) return;
    attempt(() => {
      const look = p.getViewDirection(), l = p.location, x = l.x + look.x * 9, z = l.z + look.z * 9;
      wash(p.dimension, { x, y: ground(p.dimension, x, z) ?? l.y, z }, message.trim() === "still");
    });
  }, { namespaces: ["udaw"] });
} catch (error) {
  console.warn(`[event] Could not subscribe to scriptEventReceive: ${error}`);
}
