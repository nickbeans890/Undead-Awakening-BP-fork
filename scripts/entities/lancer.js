/* Lancero: baja la lanza, avisa y carga en linea recta (udaw:zombie_lance).
 * Ensarta a quien pille en la linea. Si falla y da contra un bloque, la lanza se
 * queda clavada: unos segundos parado y recibiendo el doble de dano. */

import { impactDust, woodSplinters } from "../fx.js";
import { isPassable } from "../siege.js";
import { act, attempt, begin, dirTo, eachTick, expose, face, finish, flat, foesAround, herd, hurt, isHeld, knock, preyOf, riding, sees, sound, yawOf } from "./zombie_kit.js";

const RANGE = [6, 15];
const COOLDOWN = [150, 230];
const HELD_COOLDOWN = 50;               // si un companero tiene sujeta a la presa, no espera
const WINDUP = 24, LOCK = 18;           // desde LOCK ya no corrige la direccion
const SPEED = 0.55, RUN_TICKS = 28;
const TIP = 1.7, TIP_RADIUS = 1.3;      // punta de la lanza, por delante del cuerpo
const DAMAGE = 9;
const STUCK_TICKS = 70;

function charge(s, target) {
  const { entity } = s;
  const move = begin(s, "charge", 1);
  let d = dirTo(entity.location, target.location);
  face(entity, target.location);
  sound(entity, "cuirassier_charge", 1, 1.25);
  sound(entity, "mob.zombie.say", 1.4, 0.7);
  for (let t = 6; t <= LOCK; t += 6) move.after(t, () => {
    if (!target.isValid) return;
    d = dirTo(entity.location, target.location);
    face(entity, target.location);
  });
  move.after(LOCK, () => sound(entity, "item.trident.throw", 1, 0.7));
  move.after(WINDUP, () => run(s, move, d));
}

function run(s, move, d) {
  const { entity } = s, { dimension } = entity, yaw = yawOf(d), hit = new Set();
  let last, blocked = 0, left = RUN_TICKS;
  act(entity, 2);
  eachTick((n) => {
    if (!move.on()) return false;
    const at = entity.location;
    blocked = last && flat(at, last) < 0.1 ? blocked + 1 : 0;
    last = at;
    if (blocked >= 2) {
      const ahead = (y) => ({ x: Math.floor(at.x + d.x * 0.9), y: Math.floor(at.y + y), z: Math.floor(at.z + d.z * 0.9) });
      const chest = attempt(() => dimension.getBlock(ahead(1)));
      if (chest && isPassable(chest) && blocked < 6) {
        if (entity.isOnGround) entity.applyImpulse({ x: 0, y: 0.45, z: 0 });     // un escalon: lo salta
      } else { stuck(s, move, d); return false; }
    }
    if (left-- <= 0) { act(entity, 0); move.after(12, () => finish(s)); return false; }
    const v = entity.getVelocity();
    entity.setRotation({ x: 0, y: yaw });
    entity.applyImpulse({ x: d.x * SPEED - v.x, y: 0, z: d.z * SPEED - v.z });
    if (n % 4 === 0) { impactDust(dimension, at); sound(entity, "mob.zombie.step", 1.2, 0.7); }
    const tip = { x: at.x + d.x * TIP, y: at.y, z: at.z + d.z * TIP };
    for (const victim of foesAround(dimension, tip, TIP_RADIUS)) {
      if (hit.has(victim.id)) continue;
      hit.add(victim.id);
      hurt(victim, entity, DAMAGE);
      knock(victim, d, 1.8, 0.4);
      sound(entity, "item.trident.hit", 1.4, 0.8);
      left = Math.min(left, 5);
    }
    return true;
  });
}

function stuck(s, move, d) {
  const { entity } = s, { dimension } = entity, at = entity.location;
  const tip = { x: at.x + d.x * 1.1, y: at.y + 1.2, z: at.z + d.z * 1.1 };
  entity.clearVelocity();
  act(entity, 3);
  expose(entity, STUCK_TICKS);
  sound(entity, "item.trident.hit_ground", 1.6, 0.7);
  woodSplinters(dimension, tip, { x: -d.x, y: 0.4, z: -d.z });
  impactDust(dimension, tip);
  for (const t of [22, 42]) move.after(t, () => sound(entity, "mob.zombie.hurt", 0.8, 0.8));
  move.after(STUCK_TICKS, () => { sound(entity, "item.trident.return", 1, 0.8); finish(s); });
}

herd("udaw:zombie_lance", {
  think(s, now) {
    const { entity } = s;
    if (!entity.isOnGround || riding(entity)) return;
    const target = preyOf(s, RANGE[1]);
    if (!target) return;
    const helped = isHeld(target), far = flat(entity.location, target.location);
    if (far < (helped ? 3.5 : RANGE[0]) || Math.abs(target.location.y - entity.location.y) > 1.6 || !sees(entity, target)) return;
    s.next = now + WINDUP + RUN_TICKS + (helped ? HELD_COOLDOWN : COOLDOWN[0] + Math.random() * (COOLDOWN[1] - COOLDOWN[0]));
    charge(s, target);
  }
});
