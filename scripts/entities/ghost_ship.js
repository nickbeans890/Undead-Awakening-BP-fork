/* El barco fantasma: aparicion rara en el mar, sin pelea.
 *
 * Alguna noche, sobre todo si hay niebla, un barco con los faroles encendidos
 * pasa de largo a lo lejos. La tripulacion se gira a mirar al jugador. Se
 * deshace al terminar su ruta, si alguien se acerca o si le disparan.
 * Es otra entidad (udaw:ghost_ship): no tiene choque, ni daño, ni botin, ni se
 * puede subir. No comparte nada con los barcos de big_ship.js salvo el modelo.
 *
 * Para probarlo sin esperar, cerca del mar: /scriptevent udaw:ghost_ship */

import { world, system, GameMode } from "@minecraft/server";
import { isMisty } from "../mist.js";
import { t } from "../i18n.js";

const GHOST = "udaw:ghost_ship";
const HOSTILE = "udaw:big_ship_hostile";
const NEXT_KEY = "udaw:ghost_ship_next";

// ───────── Ajustes ─────────
const ROLL_EVERY = 1200;            // una tirada por minuto y jugador
const CHANCE = 0.04;                // por tirada: cerca de 1 de cada 4 noches en el mar
const MIST_CHANCE = 0.3;            // con niebla, casi seguro
const COOLDOWN = 48000;             // dos dias de juego sin volver a verlo
const NIGHT = [13500, 21500];
// Ruta: una recta. `pass` es lo mas cerca que pasa y `half`, media longitud.
// Si alguien se arrima al casco a menos de `close`, se va.
const CLEAR = { pass: [32, 42], half: 40, speed: 0.11, close: 16 };
const MIST = { pass: [19, 24], half: 34, speed: 0.09, close: 10 };
const HULL = 5;                     // medio ancho que necesita libre
const FADE_TICKS = 12;              // cada paso de los cuatro al aparecer o irse
const NOTICE = 140;                 // a partir de aqui la tripulacion mira
const BELL_EVERY = [150, 260];
const CREAK_EVERY = [70, 150];
const EAR = 10;                     // los sonidos se colocan a esta distancia, en su direccion
const HEARD = 90;

const ghosts = new Map();           // id -> estado
const between = (a, b) => a + Math.random() * (b - a);
const attempt = (fn) => { try { return fn(); } catch { return undefined; } };
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const wrap = (a) => ((((a + 180) % 360) + 360) % 360) - 180;
const yawTo = (a, b) => (Math.atan2(-(b.x - a.x), b.z - a.z) * 180) / Math.PI;
const canPlay = (p) => { const m = p.getGameMode(); return m !== GameMode.Creative && m !== GameMode.Spectator; };

/** ¿Esta pasando cerca? Mientras tanto no salen barcos enemigos. */
export function isGhostNear(location) {
  for (const s of ghosts.values()) if (attempt(() => flat(s.entity.location, location)) < 160) return true;
  return false;
}

// ───────── Ruta ─────────
const SEA = 62;                     // superficie del mar en los mundos normales
const isWater = (dimension, x, y, z) => /water|kelp|seagrass/.test(attempt(() => dimension.getBlock({ x: Math.floor(x), y, z: Math.floor(z) })?.typeId) ?? "");
const isOpen = (dimension, x, y, z) => isWater(dimension, x, y, z) && isWater(dimension, x, y - 2, z) && attempt(() => dimension.getBlock({ x: Math.floor(x), y: y + 2, z: Math.floor(z) })?.isAir) === true;

/** Altura de la superficie del mar en ese punto, o nada si no es mar. */
function seaLevel(dimension, x, z) {
  const block = attempt(() => dimension.getTopmostBlock({ x: Math.floor(x), z: Math.floor(z) }));
  if (!block) return undefined;
  const y = block.isLiquid ? block.location.y : SEA;
  return attempt(() => dimension.getBiome({ x, y, z }).id.includes("ocean")) ? y : undefined;
}

/** Una recta de mar abierto que pase por delante del jugador. */
function findRoute(player, plan) {
  const { dimension, location: at } = player;
  const view = player.getViewDirection();
  const heading = Math.atan2(view.z, view.x);
  for (let i = 0; i < 16; i++) {
    // Primero hacia donde mira; si ahi hay costa, alrededor
    const angle = heading + (i % 2 ? 1 : -1) * (0.2 + (i / 15) * 2.9);
    const pass = between(...plan.pass);
    const mid = { x: at.x + Math.cos(angle) * pass, z: at.z + Math.sin(angle) * pass };
    const y = seaLevel(dimension, mid.x, mid.z);
    if (y === undefined || Math.abs(y - at.y) > 30) continue;
    const side = Math.random() < 0.5 ? 1 : -1;
    const dir = { x: -Math.sin(angle) * side, z: Math.cos(angle) * side };
    const half = i < 10 ? plan.half : plan.half * 0.75;     // si no cabe entera, mas corta
    let open = true;
    for (let d = -half - 8; open && d <= half + 8; d += 6) {
      for (const w of [-HULL, 0, HULL]) {
        if (!isOpen(dimension, mid.x + dir.x * d - dir.z * w, y, mid.z + dir.z * d + dir.x * w)) { open = false; break; }
      }
    }
    if (open) return { from: { x: mid.x - dir.x * half, y: y + 0.9, z: mid.z - dir.z * half }, dir, length: half * 2 };
  }
  return undefined;
}

// ───────── Aparecer y desvanecerse ─────────
function appear(player) {
  const plan = isMisty() ? MIST : CLEAR;
  const route = findRoute(player, plan);
  if (!route) return undefined;
  const entity = player.dimension.spawnEntity(GHOST, route.from);
  const yaw = yawTo({ x: 0, z: 0 }, route.dir);
  entity.setRotation({ x: 0, y: yaw });
  const s = { entity, victim: player, plan, route, yaw, age: 0, done: 0, fade: 3, leaving: false, bell: 30, creak: 90 };
  ghosts.set(entity.id, s);
  return s;
}

function remove(s) {
  ghosts.delete(s.entity.id);
  attempt(() => s.entity.remove());
}

/** Se apagan los faroles y el barco se deshace. */
function leave(s) {
  if (s.leaving) return;
  s.leaving = true;
  s.since = s.age;
  attempt(() => s.entity.setProperty("udaw:fade", 1));
  s.fade = 1;
}

function sound(s, id, volume, pitch) {
  const at = s.entity.location;
  for (const p of s.entity.dimension.getPlayers({ location: at, maxDistance: HEARD })) {
    attempt(() => {
      const l = p.location, d = flat(at, l) || 1;
      p.playSound(id, { location: { x: l.x + ((at.x - l.x) / d) * EAR, y: l.y + 1, z: l.z + ((at.z - l.z) / d) * EAR }, volume: volume * Math.min(1, 1.35 - d / HEARD), pitch });
    });
  }
}

function step(s) {
  const { entity, victim, plan, route } = s;
  if (!entity.isValid) { ghosts.delete(entity.id); return; }
  s.age++;

  // Aparece: 3, 2, 1, 0. Se va: 1, 2, 3 y fuera.
  if (s.leaving) {
    const gone = 1 + Math.floor((s.age - s.since) / FADE_TICKS);
    if (gone > 3) { remove(s); return; }
    if (gone !== s.fade) entity.setProperty("udaw:fade", (s.fade = gone));
  } else if (s.fade > 0 && s.age % FADE_TICKS === 0) {
    entity.setProperty("udaw:fade", --s.fade);
  }

  // Avanza por su recta. Apunta al sitio donde deberia estar, asi que no se desvia.
  s.done += plan.speed;
  const at = entity.location, v = entity.getVelocity();
  const pull = (goal, now) => Math.max(-0.4, Math.min(0.4, (goal - now) * 0.25));
  const want = { x: route.from.x + route.dir.x * s.done, z: route.from.z + route.dir.z * s.done };
  entity.applyImpulse({
    x: route.dir.x * plan.speed + pull(want.x, at.x) - v.x,
    y: pull(route.from.y, at.y) - v.y,
    z: route.dir.z * plan.speed + pull(want.z, at.z) - v.z
  });
  if (s.leaving) return;
  if (s.done >= route.length - plan.speed * FADE_TICKS * 3) { leave(s); return; }

  if (s.age >= s.bell) { sound(s, "udaw.distant.ship_bell", 0.9, between(0.95, 1.02)); s.bell = s.age + between(...BELL_EVERY); }
  if (s.age >= s.creak) { sound(s, "udaw.distant.ship_creak", 0.7, between(0.85, 1.1)); s.creak = s.age + between(...CREAK_EVERY); }
  if (s.age % 4) return;

  if (!victim.isValid || victim.dimension.id !== entity.dimension.id) { leave(s); return; }
  if (!s.forced && world.getTimeOfDay() > 23000) { leave(s); return; }

  // Una bala o flecha que llega al casco
  for (const e of entity.dimension.getEntities({ location: { x: at.x, y: at.y + 4, z: at.z }, maxDistance: 13 })) {
    if (e.id !== entity.id && attempt(() => e.getComponent("minecraft:projectile"))) { leave(s); return; }
  }
  let nearest, best = 80;
  for (const p of entity.dimension.getPlayers({ location: at, maxDistance: 80 })) {
    if (p.getGameMode() === GameMode.Spectator) continue;
    const d = distanceToHull(s, p.location);
    if (d < plan.close) { leave(s); return; }
    if (d < best) { best = d; nearest = p; }
  }
  // Todos a una se giran hacia el mas cercano
  if (nearest && s.age >= NOTICE && s.age % 12 === 0) entity.setProperty("udaw:look", wrap(yawTo(at, nearest.location) - s.yaw));
}

/** Distancia a la linea del casco (mide 19 bloques), no a su centro. */
function distanceToHull(s, p) {
  const at = s.entity.location, { dir } = s.route;
  const [x, z] = [p.x - at.x, p.z - at.z];
  const along = Math.max(-9, Math.min(9, x * dir.x + z * dir.z));
  return Math.hypot(x - dir.x * along, z - dir.z * along);
}

system.runInterval(() => {
  for (const s of ghosts.values()) {
    try { step(s); } catch (e) { console.warn(`[barco fantasma] ${e}`); remove(s); }
  }
}, 1);

// ───────── Cuando aparece ─────────
system.runInterval(() => {
  const time = world.getTimeOfDay();
  if (time < NIGHT[0] || time > NIGHT[1] || ghosts.size) return;
  const now = world.getAbsoluteTime();
  for (const player of world.getAllPlayers()) {
    try {
      if (Math.random() >= (isMisty() ? MIST_CHANCE : CHANCE) || !canPlay(player) || player.dimension.id !== "minecraft:overworld") continue;
      const next = player.getDynamicProperty(NEXT_KEY) ?? 0;
      // Si alguien atraso el reloj del mundo, la espera guardada no vale
      if (now < next && next - now <= COOLDOWN) continue;
      const at = player.location;
      const roof = player.dimension.getTopmostBlock({ x: Math.floor(at.x), z: Math.floor(at.z) });
      if (roof && roof.location.y > at.y + 1) continue;       // a cubierto o buceando no lo veria
      if (player.dimension.getEntities({ type: HOSTILE, location: at, maxDistance: 96 }).length) continue;
      if (!appear(player)) continue;
      // Quien va con el tambien lo ve: que no se repita para cada uno
      for (const p of player.dimension.getPlayers({ location: at, maxDistance: 80 })) p.setDynamicProperty(NEXT_KEY, now + COOLDOWN);
      return;
    } catch (e) { console.warn(`[barco fantasma] ${e}`); }
  }
}, ROLL_EVERY);

// ───────── No se le puede herir ─────────
try {
  world.beforeEvents.entityHurt.subscribe((ev) => {
    const s = ghosts.get(ev.hurtEntity.id);
    if (!s) return;
    ev.cancel = true;
    system.run(() => leave(s));
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to world.beforeEvents.entityHurt: ${error}`);
}

// Si el mundo se cerro con el dentro, no debe quedarse ahi
try {
  world.afterEvents.entityLoad.subscribe((ev) => {
    attempt(() => { if (ev.entity.typeId === GHOST && !ghosts.has(ev.entity.id)) ev.entity.remove(); });
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to world.entityLoad: ${error}`);
}

try {
  system.afterEvents.scriptEventReceive.subscribe((ev) => {
    if (ev.id !== "udaw:ghost_ship" || ev.sourceEntity?.typeId !== "minecraft:player") return;
    attempt(() => {
      const s = appear(ev.sourceEntity);
      if (s) s.forced = true;       // de prueba: tambien vale de dia
      else ev.sourceEntity.onScreenDisplay.setActionBar(t("udaw.ghost_ship.no_sea"));
    });
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to scriptEventReceive: ${error}`);
}
