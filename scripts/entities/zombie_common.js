/* Clases del zombi comun (udaw:kind en udaw:zombiecomun):
 *   0 normal
 *   1 sin piernas: se arrastra, cabe por huecos de un bloque y su golpe frena
 *   2 se hace el muerto: se levanta cuando pasas de largo o te acercas mucho
 *   3 agarrador: te sujeta para que lleguen los demas; se suelta a golpes
 * Se sortea una vez, al aparecer. Los que ya estaban en el mundo siguen normales. */

import { world, system } from "@minecraft/server";
import { corpseLook } from "../corpse.js";
import { impactDust } from "../fx.js";
import { act, attempt, begin, cover, dirTo, eachTick, expose, face, finish, flat, foesAround, herd, hold, hurt, isHeld, isTarget, knock, preyOf, release, riding, sees, sound } from "./zombie_kit.js";

const COMMON = "udaw:zombiecomun";
const NORMAL = 0, CRAWLER = 1, FEIGNER = 2, GRABBER = 3;
const REST = { [NORMAL]: "udaw:free", [CRAWLER]: "udaw:crawl", [FEIGNER]: "udaw:play_dead", [GRABBER]: "udaw:free" };
const CHANCE = { [CRAWLER]: 0.12, [GRABBER]: 0.12, [FEIGNER]: 0.08 };

const FEIGN_ALONE = 14;                 // solo se hace el muerto si nadie lo ve aparecer
const WAKE_CLOSE = 2.4, WAKE_PASSED = 5, WAKE_OTHERS = 8;
const RISE_TICKS = 26;
const CRAWL_SLOW = 40;

const GRAB_REACH = 2, GRAB_TICKS = 70, GRAB_DAMAGE = 1;
const GRAB_BREAK = 5;                   // dano que tiene que recibir para soltar
const GRAB_COOLDOWN = 160, VICTIM_REST = 100;
const CALL_RANGE = 14;

const freeAgain = new Map();            // id de jugador -> tick en el que se le puede volver a agarrar

function setKind(s, kind) {
  const { entity } = s;
  s.kind = kind;
  s.rest = REST[kind];
  attempt(() => entity.setProperty("udaw:kind", kind));
  if (kind === CRAWLER) corpseLook.set(entity.id, "udaw:corpse_zombiecomun_legless");
  else if (kind === FEIGNER) corpseLook.set(entity.id, "udaw:corpse_zombiecomun_lying");
  else corpseLook.delete(entity.id);
}

function roll(entity) {
  let r = Math.random();
  for (const kind of [CRAWLER, GRABBER, FEIGNER]) {
    if ((r -= CHANCE[kind]) >= 0) continue;
    // En una oleada, o recien sacado del suelo delante de alguien, no tiene sentido tumbarse
    if (kind === FEIGNER && (entity.getTags().length || foesAround(entity.dimension, entity.location, FEIGN_ALONE).length)) return NORMAL;
    return kind;
  }
  return NORMAL;
}

// ───────── Hacerse el muerto ─────────
function rise(s) {
  if (s.kind !== FEIGNER) return;
  const { entity } = s;
  setKind(s, NORMAL);
  const move = begin(s, "rise", 1, RISE_TICKS);
  cover(entity);
  sound(entity, "mob.zombie.say", 1.6, 0.6);
  impactDust(entity.dimension, entity.location);
  move.after(RISE_TICKS - 2, () => { const prey = preyOf(s, 12); if (prey) face(entity, prey.location); });
  // Los de alrededor se levantan detras de el
  for (const other of herdOf.values()) {
    if (other.kind !== FEIGNER || !other.entity.isValid || other.entity.dimension.id !== entity.dimension.id || flat(other.entity.location, entity.location) > WAKE_OTHERS) continue;
    system.runTimeout(() => { if (other.entity.isValid) attempt(() => rise(other)); }, 6 + Math.floor(Math.random() * 16));
  }
}

function lieInWait(s) {
  const { entity } = s, at = entity.location;
  expose(entity, 40);                   // rematarlo en el suelo hace el doble
  for (const e of foesAround(entity.dimension, at, WAKE_PASSED)) {
    if (Math.abs(e.location.y - at.y) > 3) continue;
    const look = e.getViewDirection(), to = dirTo(e.location, at);
    if (flat(e.location, at) < WAKE_CLOSE || look.x * to.x + look.z * to.z < 0.1) { rise(s); return; }
  }
}

// ───────── Agarrar ─────────
function grab(s, victim) {
  const { entity } = s;
  const move = begin(s, "grab", 2);
  s.grabbed = { victim, taken: 0 };
  hold(victim, GRAB_TICKS);
  hurt(victim, entity, GRAB_DAMAGE);
  sound(entity, "mob.zombie.say", 1.8, 0.55);
  sound(victim, "armor.equip_leather", 1.2, 0.7);
  // Llama a los que tenga cerca
  for (const z of attempt(() => entity.dimension.getEntities({ families: ["zombie"], location: entity.location, maxDistance: CALL_RANGE })) ?? []) {
    if (z.id !== entity.id) attempt(() => z.addEffect("speed", 60, { amplifier: 1, showParticles: false }));
  }
  eachTick((n) => {
    const near = move.on() && victim.isValid && n < GRAB_TICKS && flat(victim.location, entity.location) < 3.2 && Math.abs(victim.location.y - entity.location.y) < 2 && isTarget(victim);
    if (!near || s.grabbed.taken >= GRAB_BREAK) { letGo(s, move); return false; }
    face(entity, victim.location);
    // Efecto corto y renovado: al soltar se va solo y no pisa otras pociones
    if (n % 5 === 0) attempt(() => victim.addEffect("slowness", 9, { amplifier: 5, showParticles: false }));
    if (n % 5 === 0 && flat(victim.location, entity.location) > 1.4) knock(victim, dirTo(victim.location, entity.location), 0.35, 0);
    if (n % 20 === 10) sound(entity, "mob.zombie.hurt", 0.7, 0.6);
    return true;
  });
}

function letGo(s, move) {
  const { victim } = s.grabbed;
  s.grabbed = undefined;
  s.next = system.currentTick + GRAB_COOLDOWN;
  release(victim);
  freeAgain.set(victim.id, system.currentTick + VICTIM_REST);
  if (!move.on()) return;
  if (victim.isValid) knock(s.entity, dirTo(victim.location, s.entity.location), 0.6, 0.15);
  act(s.entity, 0);
  move.after(14, () => finish(s));
}

// ───────── Registro ─────────
const herdOf = herd(COMMON, {
  every: 5,
  meet(s, spawned) {
    const saved = s.entity.getProperty("udaw:kind") ?? NORMAL;
    setKind(s, spawned && saved === NORMAL ? roll(s.entity) : saved);
  },
  think(s, now) {
    const { entity } = s;
    if (s.kind === FEIGNER) { lieInWait(s); return; }
    if (s.kind !== GRABBER || riding(entity)) return;
    const victim = entity.dimension.getPlayers({ location: entity.location, maxDistance: GRAB_REACH }).find(isTarget);
    if (!victim || isHeld(victim) || now < (freeAgain.get(victim.id) ?? 0) || !sees(entity, victim)) return;
    grab(s, victim);
  }
});

try {
  world.afterEvents.entityHurt.subscribe((ev) => {
    const s = herdOf.get(ev.hurtEntity.id);
    if (s) {
      // De un solo golpe se queda en el suelo, sin levantarse
      const alive = (attempt(() => ev.hurtEntity.getComponent("minecraft:health").currentValue) ?? 0) > 0;
      if (s.kind === FEIGNER && alive) attempt(() => rise(s));
      if (s.grabbed) s.grabbed.taken += ev.damage;
      return;
    }
    const by = ev.damageSource.damagingEntity, biter = by && herdOf.get(by.id);
    if (biter?.kind === CRAWLER) attempt(() => ev.hurtEntity.addEffect("slowness", CRAWL_SLOW, { amplifier: 1, showParticles: false }));
  });
  world.afterEvents.playerLeave.subscribe((ev) => { freeAgain.delete(ev.playerId); });
} catch (error) {
  console.warn(`[event] Could not subscribe to world.entityHurt: ${error}`);
}
