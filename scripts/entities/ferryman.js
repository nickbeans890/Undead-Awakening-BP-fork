/* Barquero (udaw:zombie_ferryman): cruzaba gente por el rio. Sigue por el agua, con
 * media cara fuera, a quien camina por la orilla; de cerca pega un remazo que empuja
 * hacia el agua, y a quien va en bote se lo vuelca.
 *
 * Posturas (udaw:act): 1 nadar, 2 armar el remo, 3 remazo, 4 agarrar el bote, 5 aturdido */

import { world, system } from "@minecraft/server";
import { t } from "../i18n.js";
import { act, attempt, begin, dirTo, eachTick, expose, face, finish, flat, foesAround, herd, hurt, isHeld, knock, preyOf, riding, sees, shielded, sound } from "./zombie_kit.js";
import { bob, isWater, steer, timers, towardsWater, wet } from "./sea_kit.js";

const SWIM = 1, WIND = 2, SWEEP = 3, TIP = 4, DAZED = 5;

// ───────── Ajustes ─────────
const RANGE = 24;
const DEPTH = 1.45;                     // lo que lleva bajo el agua: asoman los ojos
const PACE = 0.15, CHASE = 0.24;        // bloques por tick: al acecho y tras alguien en el agua
const REACH = 3, HEIGHT = 2.2;
const WIND_TICKS = 15, SWEEP_TICKS = 11;
const OAR = 6, PUSH = 1.5;
const OAR_REST = 70;
const ASHORE = 4.5;                     // tan cerca del agua, sale a por ti
const ASHORE_TICKS = 220;
const TIP_TICKS = 30, TIP_HITS = 2, TIP_REACH = 2.8;
const TIP_DAMAGE = 2, TIP_MERCY = 240;
const STUNNED = 50;
const STALK_MAX = 400;
const TURNS = [0, 0.5, -0.5, 1, -1, 1.5, -1.5];

const BOAT = /^minecraft:(chest_)?boat$/;
const spared = timers();                // jugadores a los que acaban de volcar
const inReach = (a, b, reach) => flat(a, b) <= reach && Math.abs(a.y - b.y) < HEIGHT;
const boatOf = (prey) => {
  const boat = attempt(() => prey.getComponent("minecraft:riding")?.entityRidingOn);
  return boat?.isValid && BOAT.test(boat.typeId) ? boat : undefined;
};

function daze(s) {
  begin(s, "dazed", DAZED, STUNNED);
  expose(s.entity, STUNNED);
  sound(s.entity, "mob.zombie.hurt", 1.1, 0.75);
}

// ───────── Remazo ─────────
function sweep(s, prey, now) {
  const { entity } = s;
  s.oar = now + OAR_REST;
  const move = begin(s, "sweep", WIND);
  face(entity, prey.location);
  sound(entity, "mob.zombie.say", 1.2, 0.7);
  move.after(WIND_TICKS - 5, () => { if (prey.isValid) face(entity, prey.location); });
  move.after(WIND_TICKS, () => {
    act(entity, SWEEP);
    sound(entity, "item.trident.riptide_1", 0.5, 1.5);
  });
  move.after(WIND_TICKS + 2, () => {
    const at = entity.location, look = entity.getViewDirection();
    for (const foe of foesAround(entity.dimension, at, REACH + 1.5)) {
      const d = dirTo(at, foe.location);
      if (!inReach(at, foe.location, REACH + 0.4) || d.x * look.x + d.z * look.z < 0.3 || !sees(entity, foe)) continue;
      if (shielded(foe, at)) { daze(s); return; }
      hurt(foe, entity, OAR);
      sound(foe, "mob.zombie.wood", 0.8, 1.3);
      knock(foe, towardsWater(foe.dimension, foe.location) ?? d, PUSH, 0.38);
    }
  });
  move.after(WIND_TICKS + SWEEP_TICKS, () => finish(s));
}

// ───────── Volcar un bote ─────────
function tip(s, prey, boat) {
  const { entity } = s, move = begin(s, "tip", TIP);
  s.hits = 0;
  sound(entity, "mob.zombie.say", 1.4, 0.6);
  attempt(() => prey.onScreenDisplay?.setActionBar(t("udaw.shore.tipping")));
  eachTick((n) => {
    if (!move.on()) return false;
    if (!boat.isValid || !prey.isValid || boatOf(prey)?.id !== boat.id) { finish(s); return false; }
    const at = entity.location, b = boat.location;
    if (flat(at, b) > TIP_REACH + 2) { finish(s); return false; }
    if (s.hits >= TIP_HITS) { daze(s); return false; }
    // Se agarra al costado y va con el
    const far = flat(at, b), d = dirTo(at, b), k = Math.max(-0.2, Math.min(0.3, far - 1.5));
    steer(entity, { x: d.x * k, y: bob(entity, 1.1), z: d.z * k });
    face(entity, b);
    if (n % 7 === 3) {
      attempt(() => boat.applyImpulse({ x: -d.x * 0.05, y: 0.09, z: -d.z * 0.05 }));
      sound(boat, "random.splash", 0.7, 0.9 + Math.random() * 0.3);
      sound(boat, "mob.zombie.wood", 0.6, 1.1);
    }
    if (n < TIP_TICKS) return true;
    spared.set(prey.id, TIP_MERCY);
    attempt(() => boat.getComponent("minecraft:rideable").ejectRiders());
    attempt(() => boat.applyImpulse({ x: d.x * 0.7, y: 0.3, z: d.z * 0.7 }));
    hurt(prey, entity, TIP_DAMAGE);
    sound(entity, "random.splash", 1.4, 0.6);
    finish(s);
    return false;
  });
}

// ───────── Al acecho ─────────
/** Rumbo por el agua, lo mas recto posible hacia alli; nada si solo queda quedarse. */
function course(entity, goal) {
  const at = entity.location, base = Math.atan2(goal.z - at.z, goal.x - at.x), y = at.y + DEPTH - 0.4;
  for (const turn of TURNS) {
    const x = Math.cos(base + turn), z = Math.sin(base + turn);
    if (isWater(entity.dimension, at.x + x * 1.1, y, at.z + z * 1.1)) return { x, z };
  }
  return undefined;
}

function stalk(s, prey) {
  const { entity } = s, move = begin(s, "stalk", SWIM);
  let way;
  eachTick((n) => {
    if (!move.on()) return false;
    if (n > STALK_MAX || !prey.isValid || !wet(entity)) { finish(s); return false; }
    const at = entity.location, to = prey.location, far = flat(at, to);
    if (far > RANGE + 4) { finish(s); return false; }
    if (n % 4 === 0) {
      if (strike(s, prey, system.currentTick)) return false;
      const near = n % 20 === 0 && preyOf(s, RANGE);
      if (near) prey = near;
      way = course(entity, to);
      // Si ya no puede acercarse mas por el agua y estas a mano, sale
      if (!prey.isInWater && !riding(prey) && far < ASHORE && Math.abs(to.y - at.y) < 3.5) {
        s.ashore = system.currentTick + ASHORE_TICKS;
        finish(s);
        return false;
      }
    }
    const speed = !way || far < 2 ? 0 : prey.isInWater || riding(prey) ? CHASE : PACE;
    steer(entity, { x: (way?.x ?? 0) * speed, y: bob(entity, DEPTH), z: (way?.z ?? 0) * speed });
    face(entity, to);
    return true;
  });
}

/** Lo que puede hacer desde donde esta: volcar el bote o pegar con el remo. */
function strike(s, prey, now) {
  const { entity } = s, at = entity.location, boat = boatOf(prey);
  if (boat) {
    if (spared.has(prey.id) || !wet(entity) || flat(at, boat.location) > TIP_REACH) return false;
    tip(s, prey, boat);
    return true;
  }
  if (now < (s.oar ?? 0) || isHeld(prey) || !inReach(at, prey.location, REACH) || !sees(entity, prey)) return false;
  sweep(s, prey, now);
  return true;
}

const ferrymen = herd("udaw:zombie_ferryman", {
  every: 4,
  think(s, now) {
    const prey = preyOf(s, RANGE);
    if (!prey || strike(s, prey, now) || now < (s.ashore ?? 0) || !wet(s.entity, 0.9)) return;
    stalk(s, prey);
  }
});

try {
  world.afterEvents.entityHurt.subscribe((ev) => {
    const s = ferrymen.size && ferrymen.get(ev.hurtEntity.id);
    if (s && s.move?.name === "tip") s.hits++;
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to world.entityHurt: ${error}`);
}
