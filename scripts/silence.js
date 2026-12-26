/* La noche en silencio, y la siguiente.
 *
 * Con el vortice cerrado, alguna noche no sale ni un zombi: niebla y una campana
 * muy lejos. A la noche siguiente vuelven todos a la vez y del mismo lado.
 *
 * Para probarla: /scriptevent udaw:silence (otra vez para quitarla)
 *                /scriptevent udaw:silence return (la vuelta, ahora mismo) */

import { world, system, Difficulty, EntityInitializationCause } from "@minecraft/server";
import { t } from "./i18n.js";
import { holdMist } from "./mist.js";
import { isZombie } from "./globalVar/zombies.js";
import { isVortexSealed } from "./entities/fortress.js";
import { ground } from "./entities/patrol.js";

const KEY = "udaw:silence";              // { rolled, last, hush, due }: dias del mundo

// ───────── Ajustes ─────────
const CHANCE = 0.12;                     // por noche
const REST_DAYS = 7;
const DUSK = 12600, DAWN = 22800;
const RETURN = [12300, 18000];           // antes de que se pueda dormir
const NEAR = 20;                         // a los que ya estan tan cerca no se los lleva
const CAVE_DEPTH = 12;
const EAR = 10;                          // la campana se coloca a esta distancia, en su direccion
const TOLLS = [3, 6], TOLL_EVERY = 58, BELL_GAP = [500, 1100];
const HORDE = 14, PER_PLAYER = 5, MOST = 28;
const COMES_FROM = [30, 42];
const KINDS = [["udaw:zombiecomun", 9], ["udaw:zombie_lance", 2], ["udaw:zombierange", 2], ["udaw:zombiewc", 1], ["udaw:zombie_shovel", 1], ["udaw:zombieminer", 1], ["udaw:plzombie", 1]];
const TICK = 40;

let silent = false, forced = false, bell = 0, side = 0;
let saved;
const returned = new Set();              // jugadores a los que ya les ha llegado la vuelta
const attempt = (fn) => { try { return fn(); } catch { return undefined; } };
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const between = ([a, b]) => a + Math.random() * (b - a);
const inOverworld = () => world.getAllPlayers().filter((p) => p.dimension.id === "minecraft:overworld");

/** ¿Esta noche no hay zombis? */
export const isSilent = () => silent;

const memory = () => (saved ??= attempt(() => JSON.parse(world.getDynamicProperty(KEY) ?? "{}")) ?? {});
const save = () => world.setDynamicProperty(KEY, JSON.stringify(memory()));

const outside = (player) => {
  const at = player.location;
  const top = attempt(() => player.dimension.getTopmostBlock({ x: Math.floor(at.x), z: Math.floor(at.z) }));
  return !top || top.location.y - at.y < CAVE_DEPTH;
};

/** Sortea una vez por noche. */
function roll(day) {
  const m = memory();
  if (m.rolled === day) return;
  m.rolled = day;
  const rested = m.last === undefined || day - m.last > REST_DAYS || m.last > day;
  if (isVortexSealed() && rested && m.due === undefined && world.getDifficulty() !== Difficulty.Peaceful && Math.random() < CHANCE) { m.hush = day; m.last = day; }
  save();
}

// ───────── La noche ─────────
const tell = (key) => { for (const p of inOverworld()) attempt(() => p.onScreenDisplay.setActionBar(t(key))); };

function hush() {
  silent = true;
  side = Math.random() * Math.PI * 2;
  bell = system.currentTick + 300;
  holdMist(true);
  tell("udaw.silence.begin");
}

function wake() {
  silent = false;
  holdMist(false);
  tell("udaw.silence.end");
}

/** Uno que se puede llevar la noche: sin nombre, sin asedio y sin nadie que lo vea irse. */
const canVanish = (e, players) => attempt(() => isZombie(e) && !e.nameTag && !e.hasTag("udaw_raid_zombie") && players.every((p) => flat(p.location, e.location) > NEAR)) === true;

function clear() {
  const players = inOverworld();
  for (const p of players) {
    for (const e of p.dimension.getEntities({ families: ["zombie"], location: p.location, maxDistance: 96 })) if (canVanish(e, players)) attempt(() => e.remove());
  }
}

/** Un sonido que llega de ese lado, a todos los que esten al raso. */
function fromAfar(id, angle, volume, pitch) {
  for (const p of inOverworld()) {
    attempt(() => {
      if (!outside(p)) return;
      const l = p.location;
      p.playSound(id, { location: { x: l.x + Math.cos(angle) * EAR, y: l.y + 1, z: l.z + Math.sin(angle) * EAR }, volume, pitch });
    });
  }
}

function toll() {
  const n = Math.round(between(TOLLS));
  for (let i = 0; i < n; i++) system.runTimeout(() => { if (silent) fromAfar("udaw.distant.ship_bell", side, 0.7 - i * 0.05, 0.78); }, i * TOLL_EVERY);
  bell = system.currentTick + n * TOLL_EVERY + between(BELL_GAP);
}

// ───────── La vuelta ─────────
function pickKind() {
  let r = Math.random() * KINDS.reduce((sum, [, w]) => sum + w, 0);
  return KINDS.find(([, w]) => (r -= w) <= 0)?.[0] ?? KINDS[0][0];
}

/** Todos a la vez y del mismo lado. */
function comeBack(player) {
  const { dimension, location: at } = player;
  const group = inOverworld().filter((p) => flat(p.location, at) < 64);
  for (const p of group) returned.add(p.id);
  const angle = Math.random() * Math.PI * 2, count = Math.min(MOST, HORDE + (group.length - 1) * PER_PLAYER);
  fromAfar("udaw.distant.horde", angle, 1, 0.9);
  for (const p of group) attempt(() => p.onScreenDisplay.setActionBar(t("udaw.silence.return")));
  for (let i = 0; i < count; i++) {
    system.runTimeout(() => attempt(() => {
      for (let k = 0; k < 4; k++) {
        const a = angle + (Math.random() - 0.5) * 1.1, r = between(COMES_FROM);
        const x = at.x + Math.cos(a) * r, z = at.z + Math.sin(a) * r, y = ground(dimension, x, z);
        if (y === undefined || Math.abs(y - at.y) > 24) continue;
        const e = dimension.spawnEntity(pickKind(), { x, y, z });
        e.addTag("udaw_returned");
        e.setRotation({ x: 0, y: (Math.atan2(at.z - z, at.x - x) * 180) / Math.PI - 90 });
        return;
      }
    }), 60 + i * 3);
  }
}

system.runInterval(() => {
  try {
    const time = world.getTimeOfDay(), day = world.getDay(), night = time >= DUSK && time <= DAWN, m = memory();
    if (night) roll(day);
    const now = forced || (night && m.hush === day);
    if (now && !silent) hush();
    if (!now && silent) wake();
    if (silent) {
      clear();
      if (system.currentTick >= bell) toll();
    }
    // La cuenta empieza al pasar la noche, tambien si se ha dormido
    if (m.hush !== undefined && !(night && m.hush === day)) { m.due = m.hush + 1; m.hush = undefined; returned.clear(); save(); }
    if (m.due === undefined || day < m.due) {
      if (m.due !== undefined && m.due - day > 2) { m.due = undefined; save(); }      // alguien atraso el reloj
      return;
    }
    if (day > m.due || time > RETURN[1]) { m.due = undefined; save(); return; }
    if (time < RETURN[0] || world.getDifficulty() === Difficulty.Peaceful) return;
    for (const p of inOverworld()) if (!returned.has(p.id) && outside(p)) comeBack(p);
  } catch (e) { console.warn(`[silencio] ${e}`); }
}, TICK);

try {
  world.afterEvents.entitySpawn.subscribe(({ entity, cause }) => {
    if (!silent || cause !== EntityInitializationCause.Spawned) return;
    // Un tick despues, para que un asedio haya podido ponerle su etiqueta
    system.run(() => attempt(() => { if (silent && entity.isValid && entity.dimension.id === "minecraft:overworld" && canVanish(entity, inOverworld())) entity.remove(); }));
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to world.entitySpawn: ${error}`);
}

try {
  system.afterEvents.scriptEventReceive.subscribe(({ id, message, sourceEntity }) => {
    if (id !== "udaw:silence") return;
    if (message.trim() !== "return") { forced = !forced; return; }
    if (sourceEntity?.typeId === "minecraft:player") attempt(() => comeBack(sourceEntity));
  }, { namespaces: ["udaw"] });
} catch (error) {
  console.warn(`[event] Could not subscribe to scriptEventReceive: ${error}`);
}
