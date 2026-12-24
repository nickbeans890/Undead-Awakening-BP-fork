/* El jinete que observa: aparicion rara, sin pelea.
 *
 * Alguna noche el jinete aparece a lo lejos, quieto, mirando al jugador. Se
 * desvanece si lo miran un rato, si alguien se acerca o si le disparan.
 * Es otra entidad (udaw:headless_watcher): ni es jefe, ni ataca, ni tiene musica.
 *
 * Para probarlo sin esperar: /scriptevent udaw:watcher */

import { world, system, GameMode } from "@minecraft/server";
import { isMisty } from "../mist.js";

const WATCHER = "udaw:headless_watcher";
const NEXT_KEY = "udaw:watcher_next";

// ───────── Ajustes ─────────
const ROLL_EVERY = 1200;            // una tirada por minuto y jugador
const CHANCE = 0.03;                // por tirada: cerca de 1 de cada 4 noches al raso
const MIST_CHANCE = 0.12;           // con niebla, bastante mas
const COOLDOWN = 48000;             // dos dias de juego sin volver a verlo
const NIGHT = [13500, 22000];
const DISTANCE = [30, 44];
const MIST_DISTANCE = [19, 25];     // con niebla, mas lejos no se le veria
const TOO_CLOSE = 20;               // si alguien se acerca a esto, se va
const MIST_TOO_CLOSE = 12;
const STARE_TICKS = 80;             // 4 s mirandolo
const STARE_COS = Math.cos((7 * Math.PI) / 180);
const MAX_TIME = 1200;              // si nadie lo ve, se va al minuto
const STEP = 2;

const watchers = new Map();         // id -> { entity, victim, age, stared }
const attempt = (fn) => { try { return fn(); } catch { return undefined; } };
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const canPlay = (p) => { const m = p.getGameMode(); return m !== GameMode.Creative && m !== GameMode.Spectator; };
const face = (e, at) => {
  const l = e.location;
  e.setRotation({ x: 0, y: (Math.atan2(-(at.x - l.x), at.z - l.z) * 180) / Math.PI });
};

/** ¿Hay linea de vision entre los dos puntos? */
function clear(dimension, from, to) {
  const d = { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z };
  const length = Math.hypot(d.x, d.y, d.z);
  if (length < 1) return true;
  return !dimension.getBlockFromRay(from, { x: d.x / length, y: d.y / length, z: d.z / length }, { maxDistance: length - 0.5, includePassableBlocks: false, includeLiquidBlocks: false });
}

/** Un sitio alto y despejado, a un lado de donde mira: se descubre al girarse. */
function findSpot(player) {
  const at = player.location, eye = player.getHeadLocation(), view = player.getViewDirection();
  const heading = Math.atan2(view.z, view.x);
  const [least, most] = isMisty() ? MIST_DISTANCE : DISTANCE;
  let best;
  for (let i = 0; i < 14; i++) {
    const angle = heading + (i % 2 ? 1 : -1) * (0.9 + Math.random() * 0.9);
    const r = least + Math.random() * (most - least);
    const x = Math.floor(at.x + Math.cos(angle) * r), z = Math.floor(at.z + Math.sin(angle) * r);
    const block = attempt(() => player.dimension.getTopmostBlock({ x, z }));
    if (!block || block.isLiquid || /leaves|water|lava/.test(block.typeId)) continue;
    const spot = { x: x + 0.5, y: block.location.y + 1, z: z + 0.5 };
    if (Math.abs(spot.y - at.y) > 16 || (best && best.y >= spot.y)) continue;
    if (attempt(() => clear(player.dimension, eye, { x: spot.x, y: spot.y + 2.4, z: spot.z }))) best = spot;
  }
  return best;
}

function appear(player) {
  const spot = findSpot(player);
  if (!spot) return false;
  const entity = player.dimension.spawnEntity(WATCHER, spot);
  watchers.set(entity.id, { entity, victim: player, age: 0, stared: 0, close: isMisty() ? MIST_TOO_CLOSE : TOO_CLOSE });
  face(entity, player.location);
  // Un relincho lejano que viene de su lado: la unica pista
  const at = player.location, d = flat(spot, at) || 1;
  attempt(() => player.playSound("mob.horse.idle", { location: { x: at.x + ((spot.x - at.x) / d) * 9, y: at.y + 1, z: at.z + ((spot.z - at.z) / d) * 9 }, volume: 0.7, pitch: 0.55 }));
  return true;
}

function vanish(s, laughAt) {
  if (!watchers.delete(s.entity.id)) return;
  attempt(() => {
    const l = s.entity.location, dimension = s.entity.dimension;
    s.entity.remove();
    for (const y of [0.4, 1.8]) attempt(() => dimension.spawnParticle("udaw:headless_teleport_out", { x: l.x, y: l.y + y, z: l.z }));
  });
  if (laughAt?.isValid) attempt(() => laughAt.playSound("udaw.headless_rider.laugh2", { volume: 0.35, pitch: 0.8 }));
}

function step(s) {
  const { entity, victim } = s;
  if (!entity.isValid) { watchers.delete(entity.id); return; }
  s.age += STEP;
  const time = world.getTimeOfDay();
  if (s.age > MAX_TIME || !victim.isValid || victim.dimension.id !== entity.dimension.id || (!s.forced && (time < NIGHT[0] || time > 23000))) { vanish(s); return; }
  const at = entity.location, chest = { x: at.x, y: at.y + 2, z: at.z };

  // Una flecha o bala que pasa cerca: ya no esta cuando llega
  for (const e of entity.dimension.getEntities({ location: chest, maxDistance: 9 })) {
    if (e.id !== entity.id && attempt(() => e.getComponent("minecraft:projectile"))) { vanish(s, victim); return; }
  }

  let watched = false;
  for (const p of entity.dimension.getPlayers({ location: at, maxDistance: 80 })) {
    if (p.getGameMode() === GameMode.Spectator) continue;
    if (Math.hypot(flat(p.location, at), p.location.y - at.y) < s.close) { vanish(s); return; }
    const eye = p.getHeadLocation(), v = p.getViewDirection();
    const d = { x: chest.x - eye.x, y: chest.y - eye.y, z: chest.z - eye.z };
    const cos = (v.x * d.x + v.y * d.y + v.z * d.z) / Math.hypot(d.x, d.y, d.z);
    if (cos > STARE_COS && attempt(() => clear(entity.dimension, eye, chest))) watched = true;
  }
  if (watched) s.stared += STEP;
  if (s.stared >= STARE_TICKS) { vanish(s, victim); return; }

  if (s.age % 6 === 0) face(entity, victim.location);
  // La llama de la calabaza: lo unico que brilla a lo lejos
  if (s.age % 10 === 0) {
    const f = entity.getViewDirection();
    attempt(() => entity.dimension.spawnParticle("minecraft:basic_flame_particle", { x: at.x + f.x * 0.5, y: at.y + 3.3, z: at.z + f.z * 0.5 }));
  }
}

system.runInterval(() => {
  for (const s of watchers.values()) {
    try { step(s); } catch (e) { console.warn(`[observador] ${e}`); vanish(s); }
  }
}, STEP);

// ───────── Cuando aparece ─────────
system.runInterval(() => {
  const time = world.getTimeOfDay();
  if (time < NIGHT[0] || time > NIGHT[1]) return;
  const now = world.getAbsoluteTime();
  for (const player of world.getAllPlayers()) {
    try {
      if (Math.random() >= (isMisty() ? MIST_CHANCE : CHANCE) || !canPlay(player) || player.dimension.id !== "minecraft:overworld") continue;
      const next = player.getDynamicProperty(NEXT_KEY) ?? 0;
      // Si alguien atraso el reloj del mundo, la espera guardada no vale
      if (now < next && next - now <= COOLDOWN) continue;
      const at = player.location;
      const roof = player.dimension.getTopmostBlock({ x: Math.floor(at.x), z: Math.floor(at.z) });
      if (roof && roof.location.y > at.y + 1) continue;       // a cubierto no lo veria
      if ([...watchers.values()].some((s) => flat(s.entity.location, at) < 100)) continue;
      if (player.dimension.getEntities({ type: "udaw:headless_rider", location: at, maxDistance: 128 }).length) continue;
      if (appear(player)) player.setDynamicProperty(NEXT_KEY, now + COOLDOWN);
    } catch (e) { console.warn(`[observador] ${e}`); }
  }
}, ROLL_EVERY);

// ───────── No se le puede herir ─────────
try {
  world.beforeEvents.entityHurt.subscribe((ev) => {
    const s = watchers.get(ev.hurtEntity.id);
    if (!s) return;
    ev.cancel = true;
    system.run(() => vanish(s, s.victim));
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to world.beforeEvents.entityHurt: ${error}`);
}

// Si el mundo se cerro con el dentro, no debe quedarse ahi
try {
  world.afterEvents.entityLoad.subscribe((ev) => {
    attempt(() => { if (ev.entity.typeId === WATCHER && !watchers.has(ev.entity.id)) ev.entity.remove(); });
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to world.entityLoad: ${error}`);
}

try {
  system.afterEvents.scriptEventReceive.subscribe((ev) => {
    if (ev.id !== "udaw:watcher" || ev.sourceEntity?.typeId !== "minecraft:player") return;
    attempt(() => {
      if (!appear(ev.sourceEntity)) return;
      const s = [...watchers.values()].at(-1);
      s.forced = true;              // de prueba: tambien vale de dia
    });
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to scriptEventReceive: ${error}`);
}
