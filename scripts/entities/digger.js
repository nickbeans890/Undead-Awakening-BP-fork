/* Zombi de la pala (udaw:zombie_shovel): cava, avanza bajo tierra y sale debajo de ti.
 * Mientras cava solo se ve un monticulo que se mueve: golpearlo lo saca aturdido.
 * Solo por tierra blanda. Construir para alcanzarte sigue en siege_zombies.js. */

import { world, system } from "@minecraft/server";
import { impactDust } from "../fx.js";
import { isPassable } from "../siege.js";
import { act, attempt, begin, dirTo, eachTick, expose, face, finish, flat, foesAround, herd, hurt, knock, preyOf, riding, sound, yawOf } from "./zombie_kit.js";

const RANGE = [7, 22];
const COOLDOWN = [260, 420];
const CHANCE = 0.3;                     // por revision, para que no se entierren todos a la vez
const DIG_TICKS = 26, WARN_TICKS = 12, OUT_TICKS = 18, DAZED_TICKS = 45;
const SPEED = 0.24, MAX_TUNNEL = 140;
const DAMAGE = 5, BURST = 2;
const SOFT = /dirt|grass_block|podzol|mycelium|sand$|gravel|mud$|clay$|farmland|snow|soul_s|moss_block/;

const soft = (block) => !!block && SOFT.test(block.typeId) && !block.typeId.includes("concrete");
const under = (e, at = e.location) => attempt(() => e.dimension.getBlock({ x: at.x, y: at.y - 0.6, z: at.z }));

function burrow(s, target) {
  const { entity } = s;
  const move = begin(s, "burrow", 1);
  face(entity, target.location);
  for (const t of [4, 10, 16, 22]) move.after(t, () => { sound(entity, "dig.gravel", 1.4, 0.7); impactDust(entity.dimension, entity.location); });
  move.after(DIG_TICKS, () => { entity.triggerEvent("udaw:bury"); act(entity, 2); s.buried = true; tunnel(s, move, target); });
}

function tunnel(s, move, target) {
  const { entity } = s, { dimension } = entity;
  let last, blocked = 0;
  eachTick((n) => {
    if (!move.on() || !s.buried) return false;
    const at = entity.location;
    if (!target.isValid || n > MAX_TUNNEL || entity.isInWater) { emerge(s, move); return false; }
    const goal = target.location;
    if (flat(at, goal) < 1.1 && Math.abs(goal.y - at.y) < 2.5) { emerge(s, move); return false; }
    const d = dirTo(at, goal), ahead = { x: at.x + d.x * 0.8, y: at.y, z: at.z + d.z * 0.8 };
    if (entity.isOnGround) {
      const wall = attempt(() => dimension.getBlock({ x: ahead.x, y: at.y + 0.1, z: ahead.z }));
      const step = wall && !isPassable(wall);
      // Se le acaba la tierra blanda, o un muro de dos bloques: sale aqui mismo
      const ground = step ? wall : attempt(() => dimension.getBlock({ x: ahead.x, y: at.y - 0.6, z: ahead.z }));
      if (ground && !isPassable(ground) && !soft(ground)) { emerge(s, move); return false; }
      if (step) {
        const above = attempt(() => wall.above());
        if (!above || !isPassable(above)) { emerge(s, move); return false; }
        entity.teleport({ x: ahead.x, y: wall.location.y + 1, z: ahead.z });
      }
    }
    blocked = last && flat(at, last) < 0.04 ? blocked + 1 : 0;
    last = at;
    if (blocked > 12) { emerge(s, move); return false; }
    const v = entity.getVelocity();
    entity.setRotation({ x: 0, y: yawOf(d) });
    entity.applyImpulse({ x: d.x * SPEED - v.x, y: 0, z: d.z * SPEED - v.z });
    if (n % 6 === 0) { impactDust(dimension, at); sound(entity, "step.gravel", 1.6, 0.6); }
    return true;
  });
}

function emerge(s, move) {
  const { entity } = s, { dimension } = entity;
  entity.clearVelocity();
  sound(entity, "dig.gravel", 2, 0.5);
  sound(entity, "mob.zombie.say", 1.4, 0.7);
  for (const t of [0, 4, 8]) move.after(t + 1, () => { if (s.buried) impactDust(dimension, entity.location); });
  move.after(WARN_TICKS, () => {
    if (!s.buried) return;
    surface(s, 3);
    sound(entity, "random.explode", 0.5, 1.6);
    for (const victim of foesAround(dimension, entity.location, BURST)) {
      if (Math.abs(victim.location.y - entity.location.y) > 2) continue;
      hurt(victim, entity, DAMAGE);
      knock(victim, dirTo(entity.location, victim.location), 0.5, 0.6);
    }
    move.after(OUT_TICKS, () => finish(s));
  });
}

function surface(s, pose) {
  s.buried = false;
  attempt(() => s.entity.triggerEvent("udaw:busy"));
  act(s.entity, pose);
  impactDust(s.entity.dimension, s.entity.location);
}

const diggers = herd("udaw:zombie_shovel", {
  think(s, now) {
    const { entity } = s;
    if (!entity.isOnGround || riding(entity) || !soft(under(entity))) return;
    const target = preyOf(s, RANGE[1]);
    if (!target || Math.random() > CHANCE) return;
    if (flat(entity.location, target.location) < RANGE[0] || Math.abs(target.location.y - entity.location.y) > 2.5) return;
    s.next = now + DIG_TICKS + COOLDOWN[0] + Math.random() * (COOLDOWN[1] - COOLDOWN[0]);
    burrow(s, target);
  }
});

/** true mientras cava o va bajo tierra: entonces no construye. */
export const isDigging = (id) => !!diggers.get(id)?.move;

try {
  world.afterEvents.entityHurt.subscribe((ev) => {
    const s = diggers.get(ev.hurtEntity.id);
    if (!s?.buried || !ev.hurtEntity.isValid) return;
    // Le has dado al monticulo: sale aturdido y sin atacar
    surface(s, 4);
    expose(s.entity, DAZED_TICKS);
    sound(s.entity, "mob.zombie.hurt", 1.4, 0.7);
    const move = s.move;
    system.runTimeout(() => { if (move && s.move === move && s.entity.isValid) finish(s); }, DAZED_TICKS);
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to world.entityHurt: ${error}`);
}
