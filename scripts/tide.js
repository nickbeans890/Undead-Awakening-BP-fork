/* Noche de marea.
 *
 * Alguna noche de lluvia, lo que hay en el fondo sale a tierra cerca de quien este
 * junto al agua. Mojados van ligeros; cuando deja de llover o amanece, se arrastran.
 *
 * Para probarla: /scriptevent udaw:tide (otra vez para quitarla); no hace falta que llueva */

import { world, system, Difficulty } from "@minecraft/server";
import { t } from "./i18n.js";
import { discover } from "./journal.js";
import { isSilent } from "./silence.js";
import { WEATHER } from "./vortex_glow.js";
import { standing } from "./entities/castaway.js";
import { attempt, flat, isTarget } from "./entities/zombie_kit.js";
import { shoreWater, wet } from "./entities/sea_kit.js";

const KEY = "udaw:tide";                 // { rolled, last }: dias del mundo
const TAG = "udaw_tide";

// ───────── Ajustes ─────────
const CHANCE = 0.4;                      // por noche de lluvia
const REST_DAYS = 3, FIRST_DAY = 3;
const DUSK = 13000, DAWN = 22800;
const WATER = [16, 46], TRIES = 14;      // agua a esa distancia del jugador
const SPOT = [18, 40];
const WAVES = [160, 1100];               // ticks desde el aviso
const GROUP = 6, PER_PLAYER = 2, MOST = 12;
const CROWD = 40;                        // con tantos zombis cerca no salen mas
const EBB = 1200;                        // lo que se sigue pendiente de ellos al acabar
const TICK = 40;
const KINDS = [["udaw:zombie_castaway", 5], ["udaw:zombie_boarder", 3], ["udaw:zombie_netter", 2], ["udaw:zombie_fisher", 2], ["udaw:zombie_ferryman", 1]];

let on = false, forced = false, ebb = 0;
let saved;
const reached = new Set();               // jugadores a los que ya les ha llegado
const memory = () => (saved ??= attempt(() => JSON.parse(/** @type {string} */ (world.getDynamicProperty(KEY)) ?? "{}")) ?? {});
const raining = () => world.getDynamicProperty(WEATHER) === false;
const inOverworld = () => world.getAllPlayers().filter((p) => p.dimension.id === "minecraft:overworld");

/** Sortea una vez por noche, la primera vez que llueve en ella. */
function tonight() {
  const time = world.getTimeOfDay();
  if (time < DUSK || time > DAWN || !raining() || isSilent() || world.getDifficulty() === Difficulty.Peaceful) return false;
  const day = world.getDay(), m = memory();
  if (m.rolled !== day) {
    m.rolled = day;
    const rested = m.last === undefined || day - m.last > REST_DAYS || m.last > day;
    if (day >= FIRST_DAY && rested && Math.random() < CHANCE) m.last = day;
    world.setDynamicProperty(KEY, JSON.stringify(m));
  }
  return m.last === day;
}

function pickKind() {
  let r = Math.random() * KINDS.reduce((sum, [, w]) => sum + w, 0);
  return KINDS.find(([, w]) => (r -= w) <= 0)?.[0] ?? KINDS[0][0];
}

/** Salen de uno en uno del agua mas cercana a una orilla. */
function wave(player, size) {
  for (let i = 0; i < size; i++) {
    system.runTimeout(() => attempt(() => {
      if (!on || !player.isValid || player.dimension.id !== "minecraft:overworld") return;
      const { dimension, location } = player;
      if (i % 4 === 0 && dimension.getEntities({ families: ["zombie"], location, maxDistance: 48 }).length >= CROWD) return;
      const at = shoreWater(dimension, location, SPOT, TRIES);
      if (!at) return;
      const kind = pickKind(), e = dimension.spawnEntity(kind, { x: at.x, y: at.y - 0.9, z: at.z });
      e.addTag(TAG);
      if (kind === "udaw:zombie_castaway") standing(e);
      dimension.playSound("random.splash", at, { volume: 1.2, pitch: 0.7 });
    }), i * 9);
  }
}

function reach(player) {
  const group = inOverworld().filter((p) => flat(p.location, player.location) < 64);
  for (const p of group) {
    reached.add(p.id);
    attempt(() => p.onScreenDisplay.setActionBar(t("udaw.tide.begin")));
    attempt(() => p.playSound("ambient.weather.thunder", { volume: 0.5, pitch: 0.5 }));
  }
  const size = Math.min(MOST, GROUP + (group.length - 1) * PER_PLAYER);
  WAVES.forEach((delay, i) => system.runTimeout(() => attempt(() => {
    // Un poco despues que el aviso, para que se pueda leer
    if (i === 0) for (const p of group) if (p.isValid) discover(p, "tide");
    const lead = group.find((p) => p.isValid);
    if (on && lead) wave(lead, i ? Math.ceil(size / 2) : size);
  }), delay));
}

/** Mojados van mas rapido; en seco, mas lento. */
function soak() {
  const rain = on && (forced || raining()), done = new Set();
  for (const p of inOverworld()) {
    for (const e of p.dimension.getEntities({ tags: [TAG], location: p.location, maxDistance: 80 })) {
      if (done.has(e.id)) continue;
      done.add(e.id);
      const quick = rain || wet(e);
      attempt(() => e.removeEffect(quick ? "slowness" : "speed"));
      attempt(() => e.addEffect(quick ? "speed" : "slowness", TICK * 2 + 20, { amplifier: 0, showParticles: false }));
    }
  }
}

system.runInterval(() => {
  try {
    const now = forced || tonight();
    if (now !== on) {
      on = now;
      reached.clear();
      if (!on) {
        ebb = system.currentTick + EBB;
        for (const p of inOverworld()) if (p.dimension.getEntities({ tags: [TAG], location: p.location, maxDistance: 48, closest: 1 }).length) p.onScreenDisplay.setActionBar(t("udaw.tide.end"));
      }
    }
    if (!on && system.currentTick > ebb) return;
    soak();
    if (!on) return;
    for (const p of inOverworld()) if (!reached.has(p.id) && isTarget(p) && shoreWater(p.dimension, p.location, WATER, TRIES)) reach(p);
  } catch (e) { console.warn(`[marea] ${e}`); }
}, TICK);

try {
  system.afterEvents.scriptEventReceive.subscribe((ev) => { if (ev.id === "udaw:tide") forced = !forced; }, { namespaces: ["udaw"] });
} catch (error) {
  console.warn(`[event] Could not subscribe to scriptEventReceive: ${error}`);
}
