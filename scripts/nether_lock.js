/* El Nether esta cerrado mientras gire el vortice de la fortaleza.
 *
 * Los portales del Overworld se apagan solos cuando alguien se acerca o los enciende, y a
 * quien consiga cruzar se le devuelve a donde estaba. Los del Nether no se tocan: quien ya
 * estuviera alli puede volver. Al vencer al veterano (sealVortex) todo vuelve a la normalidad.
 *
 * Nunca deja sin salida: no cierra nada si el mundo aun no tiene fortaleza, ni en Pacifico,
 * donde el veterano no aparece.
 *
 * Con trucos:
 *   /scriptevent udaw:nether        dice si esta cerrado
 *   /scriptevent udaw:nether off    lo deja abierto en este mundo
 *   /scriptevent udaw:nether on     vuelve a cerrarlo hasta vencer al veterano */

import { world, system, BlockVolume, Difficulty, MolangVariableMap } from "@minecraft/server";
import { t } from "./i18n.js";
import { vortexAt } from "./entities/fortress.js";

const OPEN = "udaw:nether_open";              // el mundo ha quitado el cierre
const PORTAL = "minecraft:portal";
const REACH = 6;                              // un jugador no enciende nada desde mas lejos
const STEP = 8;                               // cruzar tarda 80 ticks; de sobra
const SPARKS = 12;

const attempt = (fn) => { try { return fn(); } catch { return undefined; } };
const locked = () => !world.getDynamicProperty(OPEN) && world.getDifficulty() !== Difficulty.Peaceful && !!vortexAt();

function spark(dimension, block) {
  const at = { x: block.x + 0.5, y: block.y + 0.5, z: block.z + 0.5 };
  const vars = new MolangVariableMap();
  [["r", 0.2], ["g", 0.95], ["b", 0.55], ["size", 0.45]].forEach(([name, value]) => vars.setFloat(`variable.${name}`, Number(value)));
  dimension.spawnParticle("udaw:veteran_cue", at, vars);
  dimension.spawnParticle("minecraft:basic_smoke_particle", at);
}

/** Apaga los portales que tenga cerca. */
function snuff(player) {
  const { dimension } = player, l = player.location, { min, max } = dimension.heightRange;
  const x = Math.floor(l.x), y = Math.floor(l.y), z = Math.floor(l.z);
  const from = Math.max(min, y - REACH), to = Math.min(max - 1, y + REACH);
  if (from > to) return;
  const near = new BlockVolume({ x: x - REACH, y: from, z: z - REACH }, { x: x + REACH, y: to, z: z + REACH });
  const found = [...dimension.getBlocks(near, { includeTypes: [PORTAL] }, true).getBlockLocationIterator()];
  if (!found.length) return;
  // Al quitar uno el juego suele romper el resto; por si acaso, se quitan todos
  for (const block of found) attempt(() => { if (dimension.getBlock(block)?.typeId === PORTAL) dimension.setBlockType(block, "minecraft:air"); });
  for (let i = 0; i < found.length; i += Math.ceil(found.length / SPARKS)) attempt(() => spark(dimension, found[i]));
  const middle = found[found.length >> 1];
  attempt(() => dimension.playSound("respawn_anchor.deplete", middle, { volume: 1.4, pitch: 0.7 }));
  attempt(() => dimension.playSound("random.fizz", middle, { volume: 0.8, pitch: 0.6 }));
  for (const p of dimension.getPlayers({ location: middle, maxDistance: 12 })) attempt(() => p.onScreenDisplay.setActionBar(t("udaw.nether.snuffed")));
}

let wasLocked = false;
system.runInterval(() => {
  const now = attempt(locked) ?? false;
  // Se ha cerrado el vortice, no es que alguien lo haya quitado o cambiado la dificultad
  if (wasLocked && !now && !world.getDynamicProperty(OPEN) && !vortexAt()) world.sendMessage(t("udaw.nether.free"));
  wasLocked = now;
  if (!now) return;
  for (const player of world.getAllPlayers()) attempt(() => { if (player.dimension.id === "minecraft:overworld") snuff(player); });
}, STEP);

// ───────── Por si alguien cruza igual (en creativo es al instante) ─────────
const returning = new Set();                  // muertos: pueden reaparecer en su ancla del Nether

function sendBack(player, home, tries = 6) {
  system.runTimeout(() => {
    if (!player.isValid || player.dimension.id !== "minecraft:nether") return;
    attempt(() => player.teleport(home, { dimension: world.getDimension("overworld") }));
    attempt(() => player.onScreenDisplay.setActionBar(t("udaw.nether.snuffed")));
    if (tries > 1) sendBack(player, home, tries - 1);
  }, 5);
}

try {
  world.afterEvents.playerDimensionChange.subscribe((ev) => {
    if (ev.toDimension.id !== "minecraft:nether" || ev.fromDimension.id !== "minecraft:overworld") return;
    if (returning.has(ev.player.id) || !attempt(locked)) return;
    sendBack(ev.player, { ...ev.fromLocation });
  });
  world.afterEvents.entityDie.subscribe((ev) => { returning.add(ev.deadEntity.id); }, { entityTypes: ["minecraft:player"] });
  world.afterEvents.playerSpawn.subscribe((ev) => {
    const { id } = ev.player;
    system.runTimeout(() => returning.delete(id), 40);
  });
  world.afterEvents.playerLeave.subscribe((ev) => { returning.delete(ev.playerId); });
} catch (error) {
  console.warn(`[event] Could not subscribe to nether lock events: ${error}`);
}

try {
  system.afterEvents.scriptEventReceive.subscribe((ev) => {
    if (ev.id !== "udaw:nether") return;
    const word = ev.message.trim().toLowerCase();
    if (word === "off" || word === "on") world.setDynamicProperty(OPEN, word === "off");
    const key = world.getDynamicProperty(OPEN) ? "off" : locked() ? "locked" : "open";
    const player = /** @type {import("@minecraft/server").Player} */ (ev.sourceEntity);
    attempt(() => player.sendMessage(t(`udaw.nether.${key}`)));
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to scriptEventReceive: ${error}`);
}
