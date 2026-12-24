/* Lastre (udaw:zombie_ballast): lo tiraron al mar con piedras atadas y no puede
 * nadar. Camina por el fondo y, cuando pasas nadando por encima, se impulsa, te
 * agarra de las piernas y te hunde. Suelta si le pegas lo bastante. */

import { world, system } from "@minecraft/server";
import { t } from "../i18n.js";
import { act, attempt, begin, eachTick, expose, face, finish, flat, herd, hold, hurt, isHeld, isTarget, release, riding, sees, sound } from "./zombie_kit.js";
import { clamp, steer, timers, wet } from "./sea_kit.js";

// ───────── Ajustes ─────────
const REACH = 3.5, HEIGHT = [1, 9];     // de lejos y de alto a lo que se lanza
const CROUCH = 14, RISE = 28, RISE_SPEED = 0.42;
const ARMS = 1.95;                      // las piernas quedan a la altura de sus manos
const GRIP = 150;                       // lo que aguanta agarrado, en ticks
const PULL = 0.14;                      // velocidad a la que hunde
const LET_GO_HITS = 3, LET_GO_DAMAGE = 9;
const BITE_EVERY = 35, BITE = 2;
const DAZED = 45;
const REST = [100, 170];
const MERCY = 140;                      // despues de soltarte, ningun otro te agarra
const WEIGHT = 0.05;

const spared = timers();
const swimming = (p) => isTarget(p) && p.isInWater && !riding(p);
const alive = (p) => p.isValid && (attempt(() => p.getComponent("minecraft:health").currentValue) ?? 1) > 0;

function lunge(s, target, now) {
  const { entity } = s;
  s.ready = now + REST[0] + CROUCH + RISE;
  const move = begin(s, "lunge", 1);
  face(entity, target.location);
  sound(entity, "mob.zombie.say", 1.4, 0.5);
  move.after(CROUCH, () => {
    act(entity, 2);
    sound(entity, "random.splash", 1, 0.6);
    eachTick((n) => {
      if (!move.on()) return false;
      if (n > RISE || !alive(target) || !swimming(target) || isHeld(target) || !wet(entity)) { finish(s); return false; }
      const a = entity.location, b = target.location;
      const v = { x: b.x - a.x, y: b.y - ARMS - a.y, z: b.z - a.z }, d = Math.hypot(v.x, v.y, v.z);
      if (d < 1.1) { grab(s, target); return false; }
      const k = Math.min(RISE_SPEED, d) / d;
      steer(entity, { x: v.x * k, y: v.y * k, z: v.z * k });
      face(entity, b);
      return true;
    });
  });
}

function grab(s, target) {
  const { entity } = s;
  const move = begin(s, "grab", 3);
  s.grip = { hits: 0, damage: 0 };
  sound(entity, "mob.zombie.hurt", 1.2, 0.5);
  attempt(() => target.onScreenDisplay.setActionBar(t("udaw.sea.grabbed")));
  const letGo = (beaten) => {
    s.grip = undefined;
    release(target);
    attempt(() => spared.set(target.id, MERCY));
    if (!move.on()) return false;
    s.ready = system.currentTick + REST[1];
    if (!beaten) { finish(s); return false; }
    act(entity, 4);
    expose(entity, DAZED);
    sound(entity, "mob.zombie.hurt", 1.2, 0.7);
    move.after(DAZED, () => finish(s));
    return false;
  };
  eachTick((n) => {
    if (!move.on() || !alive(target)) return letGo();
    if (s.grip.hits >= LET_GO_HITS || s.grip.damage >= LET_GO_DAMAGE) return letGo(true);
    const a = entity.location, b = target.location;
    if (n > GRIP || !swimming(target) || flat(a, b) > 3 || Math.abs(b.y - a.y) > 5) return letGo();
    hold(target, 6);                    // si algo lo corta, caduca solo
    if (n % 2 === 0) {
      const v = target.getVelocity();
      attempt(() => target.applyImpulse({ x: -v.x * 0.5, y: Math.min(0, -PULL - v.y), z: -v.z * 0.5 }));
    }
    steer(entity, { x: clamp((b.x - a.x) * 0.5, -0.4, 0.4), y: clamp((b.y - ARMS - a.y) * 0.5, -0.4, 0.4), z: clamp((b.z - a.z) * 0.5, -0.4, 0.4) });
    if (n % 10 === 0) attempt(() => entity.dimension.spawnParticle("minecraft:basic_bubble_particle", { x: b.x, y: b.y + 1.4, z: b.z }));
    if (n % BITE_EVERY === BITE_EVERY - 1) hurt(target, entity, BITE);
    return true;
  });
}

const sunk = herd("udaw:zombie_ballast", {
  every: 4,
  think(s, now) {
    const { entity } = s;
    if (!wet(entity)) return;
    if (!entity.isOnGround) entity.applyImpulse({ x: 0, y: -WEIGHT, z: 0 });      // las piedras pesan
    if (now < (s.ready ?? 0)) return;
    const at = entity.location;
    for (const p of entity.dimension.getPlayers({ location: at, maxDistance: HEIGHT[1] + 2 })) {
      const up = p.location.y - at.y;
      if (up < HEIGHT[0] || up > HEIGHT[1] || flat(at, p.location) > REACH) continue;
      if (!swimming(p) || isHeld(p) || spared.has(p.id) || !sees(entity, p)) continue;
      lunge(s, p, now);
      return;
    }
  }
});

try {
  world.afterEvents.entityHurt.subscribe((ev) => {
    const grip = sunk.get(ev.hurtEntity.id)?.grip;
    if (!grip) return;
    grip.hits++;
    grip.damage += ev.damage;
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to world.entityHurt: ${error}`);
}
