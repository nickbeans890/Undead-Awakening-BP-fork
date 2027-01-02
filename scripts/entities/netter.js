/* Redero (udaw:zombie_netter): da vueltas a la red sobre la cabeza y la lanza. A quien
 * le cae encima casi no camina ni salta; se corta a golpes, propios o de quien ayude.
 * Solo hace poco dano: el peligro son los que vienen con el.
 *
 * Posturas: 1 girar la red, 2 lanzarla. La red (udaw:cast_net): 0 en el aire,
 * 1 encima de alguien, 2 en el suelo. La mueve este script, sin fisica del motor. */

import { world, system, EntitySwingSource, InputPermissionCategory } from "@minecraft/server";
import { t } from "../i18n.js";
import { act, attempt, begin, dirTo, eachTick, face, finish, flat, foesAround, herd, hold, hurt, isHeld, preyOf, release, riding, sees, sound } from "./zombie_kit.js";
import { timers } from "./sea_kit.js";

const NET = "udaw:cast_net", NETTED = "udaw_netted";
const TWIRL = 1, THROW = 2;
const DRAPED = 1, GROUNDED = 2;

// ───────── Ajustes ─────────
const RANGE = 20, CAST_AT = [3.5, 11];
const TWIRL_TICKS = 24, LET_GO = 3, THROW_TICKS = 14;
const REST = 200, MISS_REST = 110;
const SPEED = 0.62, ARC = 0.055;        // bloques por tick; lo que sube de mas por bloque de distancia
const CATCH = 1.25, FLIGHT_MAX = 34, LEFT_ON_GROUND = 50;
const HOLD = 130, MERCY = 160;
const CUTS = 5, HELP = 2, HELP_REACH = 3.5;
const DAMAGE = 1;

const caught = new Map();               // id de la victima -> { victim, net, until, cuts }
const spared = timers();
const canCatch = (e) => !caught.has(e.id) && !spared.has(e.id) && !isHeld(e) && !riding(e);
const letJump = (p, yes) => {
  attempt(() => p.inputPermissions.setPermissionCategory(InputPermissionCategory.Jump, yes));
  attempt(() => (yes ? p.removeTag(NETTED) : p.addTag(NETTED)));
};

// ───────── Enredado ─────────
function untangle(c, cut) {
  caught.delete(c.victim.id);
  attempt(() => c.net.remove());
  if (!c.victim.isValid) return;
  spared.set(c.victim.id, MERCY);
  release(c.victim);
  attempt(() => c.victim.removeEffect("slowness"));
  if (c.player) letJump(c.victim, true);
  if (cut) sound(c.victim, "mob.sheep.shear", 1.1, 0.8);
}

function tangle(net, victim, by) {
  const c = { victim, net, cuts: 0, player: victim.typeId === "minecraft:player" };
  caught.set(victim.id, c);
  net.setProperty("udaw:act", DRAPED);
  hold(victim, HOLD);
  hurt(victim, by.isValid ? by : undefined, DAMAGE);
  attempt(() => victim.addEffect("slowness", HOLD, { amplifier: 4, showParticles: false }));
  if (c.player) {
    letJump(victim, false);
    attempt(() => victim.onScreenDisplay.setActionBar(t("udaw.shore.netted")));
  }
  sound(victim, "armor.equip_leather", 1.3, 0.7);
  eachTick((n) => {
    if (caught.get(victim.id) !== c) return false;
    const gone = !victim.isValid || !net.isValid || (attempt(() => victim.getComponent("minecraft:health").currentValue) ?? 0) <= 0;
    if (gone || n > HOLD || c.cuts >= CUTS) { untangle(c, c.cuts >= CUTS); return false; }
    if (net.dimension.id !== victim.dimension.id) { untangle(c); return false; }
    net.teleport(victim.location);
    return true;
  });
}

/** Cada golpe al aire corta la propia red; el de alguien al lado vale por dos. */
function cut(p) {
  for (const c of caught.values()) {
    if (!c.victim.isValid || c.victim.dimension.id !== p.dimension.id) continue;
    if (c.victim.id === p.id) c.cuts++;
    else {
      const at = p.location, to = c.victim.location, look = p.getViewDirection(), d = dirTo(at, to);
      if (flat(at, to) > HELP_REACH || d.x * look.x + d.z * look.z < 0.5) continue;
      c.cuts += HELP;
    }
    sound(c.victim, "dig.wool", 1, 1.1 + c.cuts * 0.1);
  }
}

// ───────── Lanzarla ─────────
function launch(s, prey) {
  const { entity } = s, { dimension } = entity, from = { ...entity.location, y: entity.location.y + 1.7 };
  const to = prey.location, d = dirTo(from, to), far = Math.max(2, Math.hypot(to.x - from.x, to.z - from.z));
  const net = dimension.spawnEntity(NET, from), drop = to.y + 0.9 - from.y, rise = far * ARC;
  let last = from;
  const land = (at) => {
    s.net = system.currentTick + MISS_REST;
    attempt(() => { net.teleport(at); net.setProperty("udaw:act", GROUNDED); });
    attempt(() => dimension.playSound("dig.wool", at, { volume: 1, pitch: 0.7 }));
    system.runTimeout(() => attempt(() => net.remove()), LEFT_ON_GROUND);
    return false;
  };
  eachTick((n) => {
    if (!net.isValid) return false;
    const k = (n + 1) * SPEED / far;
    // Parabola que pasa por donde estaba la presa y sigue cayendo despues
    const at = { x: from.x + d.x * far * k, y: from.y + drop * k + rise * 4 * k * (1 - k), z: from.z + d.z * far * k };
    const v = { x: at.x - last.x, y: at.y - last.y, z: at.z - last.z };
    const wall = attempt(() => dimension.getBlockFromRay(last, v, { maxDistance: Math.hypot(v.x, v.y, v.z), includePassableBlocks: false }));
    if (wall) return land({ x: last.x, y: wall.face === "Up" ? wall.block.location.y + 1 : last.y, z: last.z });
    net.teleport(at);
    last = at;
    const hit = foesAround(dimension, at, CATCH + 1.2).find((e) => canCatch(e) && flat(e.location, at) < CATCH && at.y > e.location.y - 0.4 && at.y < e.location.y + 2.4);
    if (hit) { tangle(net, hit, entity); return false; }
    return n > FLIGHT_MAX ? land(at) : true;
  });
}

function cast(s, prey, now) {
  const { entity } = s, move = begin(s, "cast", TWIRL);
  s.net = now + REST;
  sound(entity, "mob.zombie.say", 1.2, 1.1);
  eachTick((n) => {
    if (!move.on() || n >= TWIRL_TICKS || !prey.isValid) return false;
    face(entity, prey.location);
    if (n % 9 === 0) sound(entity, "item.trident.riptide_1", 0.35, 1.7 + n / 60);
    return true;
  });
  move.after(TWIRL_TICKS, () => {
    if (!prey.isValid) { finish(s); return; }
    act(entity, THROW);
    move.after(LET_GO, () => { if (prey.isValid) launch(s, prey); });
    move.after(THROW_TICKS, () => finish(s));
  });
}

herd("udaw:zombie_netter", {
  every: 6,
  think(s, now) {
    if (now < (s.net ?? 0)) return;
    const { entity } = s, prey = preyOf(s, RANGE);
    if (!prey || !canCatch(prey)) return;
    const d = flat(entity.location, prey.location);
    if (d < CAST_AT[0] || d > CAST_AT[1] || Math.abs(prey.location.y - entity.location.y) > 5 || !sees(entity, prey)) return;
    cast(s, prey, now);
  }
});

try {
  world.afterEvents.playerSwingStart.subscribe((ev) => {
    if (caught.size && ev.swingSource !== EntitySwingSource.DropItem) attempt(() => cut(ev.player));
  });
  world.afterEvents.playerSpawn.subscribe(({ player }) => { attempt(() => { if (player.hasTag(NETTED) && !caught.has(player.id)) letJump(player, true); }); });
} catch (error) {
  console.warn(`[event] Could not subscribe to net events: ${error}`);
}
