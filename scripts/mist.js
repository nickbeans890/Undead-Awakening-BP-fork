/* Noches de niebla.
 *
 * Alguna noche la niebla entra poco a poco y se va al amanecer. No hace falta
 * ninguna entidad ni particula: es la niebla del propio juego, por capas
 * (fogs/mist_*.json), y solo se manda un comando cuando cambia de capa.
 * Lleva su propio nombre en la pila, asi que convive con otras nieblas.
 *
 * Para probarla: /scriptevent udaw:mist (otra vez para quitarla) */

import { world, system } from "@minecraft/server";

const FOG = "udaw_mist";
const NIGHT_KEY = "udaw:mist_night";     // ultimo dia que se sorteo, y si toco
const LAST_KEY = "udaw:mist_last";       // ultimo dia con niebla

// ───────── Ajustes ─────────
const CHANCE = 0.16;                // por noche
const REST_DAYS = 3;                // noches despejadas despues de una con niebla
const FIRST_DAY = 2;
const DUSK = 12600, DAWN = 22800;
const LEVELS = 12;                  // capas de fogs/mist_1 .. mist_12
const STEP = 120;                   // una capa cada 6 s: entra en algo mas de un minuto
const CAVE_DEPTH = 10;              // bajo tierra no llega
const GROAN = [100, 220];           // cada cuanto se oye a un zombi que no se ve
const HEARD = [13, 46];

const levels = new Map();           // id de jugador -> capa actual
const groans = new Map();           // id de jugador -> tick del siguiente quejido
let on = false, forced = false, held = false;
const attempt = (fn) => { try { return fn(); } catch { return undefined; } };

/** ¿Hay niebla esta noche? */
export const isMisty = () => on;

/** Otro suceso quiere niebla (silence.js): entra sin avisar y se va cuando el diga. */
export const holdMist = (value) => { held = value; };

/** Sortea una vez por noche. El resultado se guarda: aguanta reinicios. */
function tonight() {
  const time = world.getTimeOfDay();
  if (time < DUSK || time > DAWN) return false;
  const day = world.getDay();
  const saved = world.getDynamicProperty(NIGHT_KEY);
  if (typeof saved === "number" && Math.abs(saved) === day + 1) return saved > 0;
  const last = world.getDynamicProperty(LAST_KEY);
  const rested = typeof last !== "number" || day - last > REST_DAYS || last > day;
  const yes = day >= FIRST_DAY && rested && Math.random() < CHANCE;
  world.setDynamicProperty(NIGHT_KEY, yes ? day + 1 : -(day + 1));
  if (yes) world.setDynamicProperty(LAST_KEY, day);
  return yes;
}

function setLevel(player, level) {
  attempt(() => player.runCommand(`fog @s remove ${FOG}`));
  if (level > 0) attempt(() => player.runCommand(`fog @s push udaw:mist_${level} ${FOG}`));
  if (level > 0) levels.set(player.id, level); else levels.delete(player.id);
}

function reaches(player) {
  if (player.dimension.id !== "minecraft:overworld") return false;
  const at = player.location;
  const top = attempt(() => player.dimension.getTopmostBlock({ x: Math.floor(at.x), z: Math.floor(at.z) }));
  return !top || top.location.y - at.y < CAVE_DEPTH;
}

/** Se les oye antes de verlos: el quejido viene de un zombi de verdad. */
function groan(player) {
  const now = system.currentTick;
  const next = groans.get(player.id);
  if (next !== undefined && now < next) return;
  groans.set(player.id, now + GROAN[0] + Math.random() * (GROAN[1] - GROAN[0]));
  if (next === undefined) return;
  const at = player.location;
  const near = player.dimension.getEntities({ families: ["zombie"], location: at, minDistance: HEARD[0], maxDistance: HEARD[1], closest: 6 });
  if (!near.length) return;
  const l = near[Math.floor(Math.random() * near.length)].location;
  const d = Math.hypot(l.x - at.x, l.y - at.y, l.z - at.z) || 1, k = Math.min(d, 9) / d;
  player.playSound("mob.zombie.say", {
    location: { x: at.x + (l.x - at.x) * k, y: at.y + 1 + (l.y - at.y) * k, z: at.z + (l.z - at.z) * k },
    volume: 0.75 - (d / HEARD[1]) * 0.4, pitch: 0.65 + Math.random() * 0.15
  });
}

system.runInterval(() => {
  const was = on;
  on = forced || held || (attempt(tonight) ?? false);
  if (!on && !levels.size) return;
  for (const player of world.getAllPlayers()) {
    try {
      const level = levels.get(player.id) ?? 0;
      const inside = player.dimension.id === "minecraft:overworld";
      const target = on && reaches(player) ? LEVELS : 0;
      if (!inside) { if (level) setLevel(player, 0); continue; }
      if (level !== target) setLevel(player, level + Math.sign(target - level));
      if (on && !was && !held) player.onScreenDisplay.setActionBar({ rawtext: [{ translate: "udaw.mist.begin" }] });
    } catch (e) { console.warn(`[niebla] ${e}`); }
  }
}, STEP);

system.runInterval(() => {
  if (!on) return;
  for (const player of world.getAllPlayers()) {
    if ((levels.get(player.id) ?? 0) >= LEVELS / 2) attempt(() => groan(player));
  }
}, 20);

try {
  world.afterEvents.playerSpawn.subscribe((ev) => {
    if (!ev.initialSpawn) return;
    // El juego guarda la niebla con el jugador: si salio con ella puesta, se quita
    const now = on ? LEVELS : 0;
    attempt(() => setLevel(ev.player, now));
  });
  world.afterEvents.playerLeave.subscribe((ev) => { levels.delete(ev.playerId); groans.delete(ev.playerId); });
} catch (error) {
  console.warn(`[event] Could not subscribe to world.playerSpawn/playerLeave: ${error}`);
}

try {
  system.afterEvents.scriptEventReceive.subscribe((ev) => { if (ev.id === "udaw:mist") forced = !forced; });
} catch (error) {
  console.warn(`[event] Could not subscribe to scriptEventReceive: ${error}`);
}
