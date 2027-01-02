/* Lo que comparten los zombis con movimientos propios.
 *
 * Cada zombi alterna dos grupos de su JSON: udaw:free (su IA normal) y udaw:busy
 * (quieto y sin golpear), y su postura viaja al cliente en udaw:act. `herd` lleva la lista de los vivos de un tipo y los hace
 * pensar por turnos; `begin` empieza un movimiento cuyos pasos se anulan solos si
 * algo lo corta. */

import { world, system, EquipmentSlot, GameMode, EntityDamageCause } from "@minecraft/server";

const PREY = ["illager", "villager", "irongolem", "snowgolem", "witch", "udaw_squad"];
const NOT_PREY = { excludeFamilies: ["zombie", "inanimate"], excludeTypes: ["minecraft:item", "minecraft:xp_orb", "minecraft:arrow", "minecraft:player"] };
const DIMENSIONS = ["overworld", "nether", "the_end"];
const MOB_SEARCH = 40;                  // ticks entre busquedas de presas que no son jugadores

export const attempt = (fn) => { try { return fn(); } catch { return undefined; } };
export const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
export const dirTo = (a, b) => { const x = b.x - a.x, z = b.z - a.z, l = Math.hypot(x, z) || 1; return { x: x / l, z: z / l }; };
export const yawOf = (d) => (Math.atan2(-d.x, d.z) * 180) / Math.PI;
export const face = (e, at) => e.setRotation({ x: 0, y: yawOf(dirTo(e.location, at)) });
export const sound = (e, id, volume = 1, pitch = 1) => attempt(() => e.dimension.playSound(id, e.location, { volume, pitch }));
/** Postura del modelo (udaw:act). 0 es la normal; el resto las define su controlador en el RP. */
export const act = (e, n) => attempt(() => e.setProperty("udaw:act", n));
export const riding = (e) => !!attempt(() => e.getComponent("minecraft:riding"));

export const isTarget = (p) => { const mode = p.getGameMode(); return mode !== GameMode.Creative && mode !== GameMode.Spectator; };
export const isFoe = (e) => e.typeId === "minecraft:player" ? isTarget(e) : PREY.some((family) => e.matches({ families: [family] }));
export const foesAround = (dimension, location, maxDistance) =>
  [...dimension.getPlayers({ location, maxDistance }), ...dimension.getEntities({ ...NOT_PREY, location, maxDistance })].filter((e) => attempt(() => isFoe(e)));

const nearest = (list, at) => {
  let best, far = Infinity;
  for (const e of list) { const d = flat(e.location, at); if (d < far) { far = d; best = e; } }
  return best;
};

/** La presa mas cercana. A los jugadores se les busca siempre; al resto, cada dos segundos. */
export function preyOf(s, range) {
  const { entity } = s, { dimension, location } = entity, now = system.currentTick;
  const player = nearest(dimension.getPlayers({ location, maxDistance: range }).filter(isTarget), location);
  if (player) return player;
  if (now >= (s.searchAt ?? 0)) {
    s.searchAt = now + MOB_SEARCH;
    s.mob = nearest(dimension.getEntities({ ...NOT_PREY, location, maxDistance: range }).filter((e) => attempt(() => isFoe(e))), location);
  }
  return s.mob?.isValid && flat(s.mob.location, location) <= range ? s.mob : undefined;
}

/** true si no hay un bloque entre los ojos de uno y los del otro. */
export function sees(a, b) {
  const from = a.getHeadLocation(), to = b.getHeadLocation();
  const v = { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z }, l = Math.hypot(v.x, v.y, v.z);
  if (l < 0.5) return true;
  return !attempt(() => a.dimension.getBlockFromRay(from, v, { maxDistance: l, includePassableBlocks: false, includeLiquidBlocks: false }));
}

export const hurt = (victim, by, amount) => attempt(() => victim.applyDamage(amount, { cause: EntityDamageCause.entityAttack, damagingEntity: by }));
export const knock = (victim, d, h, v) => attempt(() => victim.applyKnockback({ x: d.x * h, z: d.z * h }, v));

/** true si el golpe se lo come el escudo: agachado, con el puesto y de cara. */
export function shielded(p, from) {
  if (p.typeId !== "minecraft:player" || !p.isSneaking) return false;
  const e = attempt(() => p.getComponent("minecraft:equippable"));
  if (![EquipmentSlot.Offhand, EquipmentSlot.Mainhand].some((slot) => attempt(() => e?.getEquipment(slot)?.typeId) === "minecraft:shield")) return false;
  const v = p.getViewDirection(), d = dirTo(p.location, from);
  if (v.x * d.x + v.z * d.z < 0.15) return false;
  sound(p, "item.shield.block", 1.2, 0.95);
  return true;
}

const FIRE = new Set(["fire", "fireTick", "lava", "campfire", "soulCampfire", "magma"]);
export const isFire = (cause) => FIRE.has(cause);
export const burning = (e) => !!attempt(() => e.getComponent("minecraft:onfire"));

/** Corre `fn(n)` cada tick mientras devuelva algo distinto de false. */
export function eachTick(fn, every = 1) {
  let n = 0;
  const run = system.runInterval(() => {
    let go = false;
    try { go = fn(n++) !== false; } catch (e) { console.warn(`[horda] ${e}`); }
    if (!go) system.clearRun(run);
  }, every);
}

/** Empieza un movimiento de `ticks` con su postura; sin duracion, hay que llamar a finish. */
export function begin(s, name, pose, ticks) {
  const move = { name };
  s.move = move;
  act(s.entity, pose);
  s.entity.triggerEvent("udaw:busy");
  move.on = () => s.move === move && s.entity.isValid;
  move.after = (delay, fn) => system.runTimeout(() => {
    if (!move.on()) return;
    try { fn(); } catch (e) { console.warn(`[horda] ${e}`); }
  }, delay);
  if (ticks) move.after(ticks, () => finish(s));
  return move;
}

/** Vuelve a su IA: udaw:free o, si es de otra clase, el evento guardado en s.rest. */
export function finish(s) {
  s.move = undefined;
  act(s.entity, 0);
  attempt(() => s.entity.triggerEvent(s.rest ?? "udaw:free"));
}

// ───────── Indefensos y presos ─────────
const VULNERABLE_DAMAGE = 2;
const vulnerable = new Map();           // id -> tick en el que se le pasa
export const expose = (e, ticks) => vulnerable.set(e.id, system.currentTick + ticks);
export const cover = (e) => vulnerable.delete(e.id);
try {
  world.beforeEvents.entityHurt.subscribe((ev) => {
    const until = vulnerable.size && vulnerable.get(ev.hurtEntity.id);
    if (!until) return;
    if (system.currentTick < until) ev.damage *= VULNERABLE_DAMAGE;
    else vulnerable.delete(ev.hurtEntity.id);
  });
  world.afterEvents.entityRemove.subscribe((ev) => { vulnerable.delete(ev.removedEntityId); });
} catch (error) {
  console.warn(`[event] Could not subscribe to world.beforeEvents.entityHurt: ${error}`);
}

const held = new Map();                 // id de la victima -> tick hasta el que la sujetan
export const hold = (victim, ticks) => held.set(victim.id, system.currentTick + ticks);
export const release = (victim) => held.delete(victim.id);
/** true si un zombi la tiene agarrada: los demas aprovechan. */
export const isHeld = (victim) => (held.get(victim.id) ?? 0) > system.currentTick;

/**
 * Lista de los vivos de un tipo.
 * @param {string} type
 * @param {{ every?: number, meet?: (s: object, spawned: boolean) => (boolean|void), think?: (s: object, now: number) => void }} options
 *   meet: al conocerlo; si devuelve false no se le sigue. think: cada `every` ticks, repartidos.
 */
export function herd(type, { every = 10, meet, think }) {
  const members = new Map();
  const add = (entity, spawned) => {
    if (entity.typeId !== type || members.has(entity.id)) return;
    const s = { entity, next: 0, phase: Math.floor(Math.random() * every) };
    // Si el mundo se cerro a mitad de un movimiento, se habria quedado inmovil
    const moves = entity.getProperty("udaw:act") !== undefined;
    if (moves) act(entity, 0);
    if (meet?.(s, spawned) === false) return;
    if (moves) attempt(() => entity.triggerEvent(s.rest ?? "udaw:free"));
    members.set(entity.id, s);
  };
  try {
    // Un tick despues: a quien lo crea le da tiempo a marcarlo
    world.afterEvents.entitySpawn.subscribe((ev) => { if (attempt(() => ev.entity.typeId) === type) system.runTimeout(() => attempt(() => add(ev.entity, true)), 2); });
    world.afterEvents.entityLoad.subscribe((ev) => { attempt(() => add(ev.entity, false)); });
    world.afterEvents.entityRemove.subscribe((ev) => { members.delete(ev.removedEntityId); });
  } catch (error) {
    console.warn(`[event] Could not subscribe to zombie events: ${error}`);
  }
  system.run(() => {
    for (const id of DIMENSIONS) attempt(() => { for (const e of world.getDimension(id).getEntities({ type })) add(e, false); });
  });
  if (think) system.runInterval(() => {
    const now = system.currentTick;
    for (const [id, s] of members) {
      if ((now + s.phase) % every) continue;
      if (!s.entity.isValid) { members.delete(id); continue; }
      if (s.move || now < s.next) continue;
      try { think(s, now); } catch (e) { console.warn(`[horda] ${type}: ${e}`); }
    }
  }, 1);
  return members;
}
