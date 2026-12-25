/* La fortaleza de los saqueadores: una sola en todo el mundo.
 *
 * El sitio se busca al empezar la partida, lejos del punto de aparicion: tierra firme,
 * bastante llana y sin aldeas ni casas. Para mirarlo se cargan esos trozos de mapa un
 * momento. No se construye hasta que alguien se acerca: entonces se allana el terreno y
 * se colocan las piezas (tools/build-fortress.py), antes de que llegue a verse.
 *
 * Los guardias salen una sola vez y el mundo recuerda cuales han caido. Los de los
 * adarves no se mueven de su puesto y disparan de lejos, hasta que se les sube encima.
 *
 * El vortice de la azotea es udaw:vortex; su luz a distancia la pone vortex_glow.js.
 * Debajo espera el veterano (veteran.js): al vencerlo se llama a sealVortex() y no vuelve.
 *
 * Para probarla (con trucos):
 *   /scriptevent udaw:fortress        dice donde esta y a que distancia
 *   /scriptevent udaw:fortress here   la levanta delante del jugador */

import { world, system, BlockVolume, Difficulty, GameMode } from "@minecraft/server";
import { t } from "../i18n.js";
import { isPassable } from "../siege.js";
import { discover } from "../journal.js";
import { FORTRESS } from "./fortress_data.js";

const SITE = "udaw:fortress";                 // {x, y, z, built}
const SEALED = "udaw:fortress_sealed";
const DEAD = "udaw:fortress_dead_";           // + zona: un bit por guardia
const GUARD = "udaw_fort_guard";              // pillager.js no sustituye a los que la llevan
const SLOT = "udaw:fortress_slot";            // "sitio|zona|numero"
const VORTEX = "udaw:vortex", VETERAN = "udaw:veteran";
const AREA = "udaw:fortress_area";

// ───────── Ajustes ─────────
const AWAY = [1100, 1900];                    // del punto de aparicion
const WIDER = 40;                             // cada intento fallido busca un poco mas lejos
const TRIES = 40;
const FIRST_LOOK = 1200;                      // al minuto de entrar
const RELIEF = 14;                            // desnivel que se acepta
const RAISE_AT = 420;                         // a esta distancia se construye
const WAKE = [64, 24];                        // distancia a la muralla para llenar los adarves y el patio
const GRACE = 4;                              // segundos con el trozo cargado antes de echar en falta a un guardia
const SCAN = 20;

const FLAT = { x0: -57, x1: 57, z0: -62, z1: 64 };
const MARGIN = 14;                            // alrededor, un bloque de desnivel por cada paso
const DEPTH = 22;
const TREES = [
  ...["oak", "spruce", "birch", "jungle", "acacia", "dark_oak", "cherry", "pale_oak", "mangrove"].flatMap((w) => [`minecraft:${w}_log`, `minecraft:${w}_leaves`]),
  "minecraft:azalea_leaves", "minecraft:azalea_leaves_flowered", "minecraft:vine", "minecraft:bee_nest",
  "minecraft:brown_mushroom_block", "minecraft:red_mushroom_block", "minecraft:mushroom_stem"
];
const GROUND = ["dirt", "grass_block", "coarse_dirt", "podzol", "stone", "granite", "diorite", "andesite", "sand", "sandstone", "gravel", "clay",
  "coal_ore", "iron_ore", "copper_ore", "deepslate", "tuff", "calcite", "dripstone_block"].map((n) => `minecraft:${n}`);
const NOT_GROUND = /leaves|_log$|mushroom|vine|bamboo|cactus|snow_layer|short_grass|tall_grass|fern|flower|bush|bee_nest|sapling|pumpkin|melon/;
const LIVED_IN = /planks|brick|cobble|wool|glass|slab|stairs|path|farmland|concrete|terracotta|hay_|fence|door|lantern|torch|chest|bed$|rail|bookshelf/;
const GOOD_BIOME = /plains|savanna|forest|taiga|meadow|grove/;
const BAD_BIOME = /ocean|river|beach|swamp|frozen_peaks/;

// Mismo orden que en tools/build-fortress.py
const KINDS = ["udaw:pillager_soldier", "udaw:pillager_soldier", "udaw:pillager_officer", "minecraft:pillager",
  "minecraft:vindicator", "udaw:pillager_cannon", "minecraft:ravager", "minecraft:evocation_illager"];
const ZONES = [FORTRESS.walls, FORTRESS.yard, FORTRESS.keep];

const attempt = (fn) => { try { return fn(); } catch { return undefined; } };
const overworld = () => world.getDimension("overworld");
const between = ([a, b]) => a + Math.random() * (b - a);

let site;                                     // undefined: sin leer; null: aun no hay
let busy = false;

function read() {
  if (site === undefined) site = attempt(() => JSON.parse(world.getDynamicProperty(SITE))) ?? null;
  return site;
}
function save(next) {
  site = next;
  world.setDynamicProperty(SITE, JSON.stringify(next));
}

/** Donde esta el vortice, o undefined si no hay o ya esta cerrado. */
export function vortexAt() {
  if (!read() || world.getDynamicProperty(SEALED)) return undefined;
  const [x, y, z] = FORTRESS.vortex;
  return { x: site.x + x + 0.5, y: site.y + y + 0.5, z: site.z + z + 0.5, built: !!site.built };
}

/** Cierra el vortice para siempre: se va el y se va su luz. */
export function sealVortex() {
  world.setDynamicProperty(SEALED, true);
  attempt(() => { for (const e of overworld().getEntities({ type: VORTEX })) e.remove(); });
}

// ───────── Cargar un trozo del mapa ─────────
const box = (at, reach = 0) => ({
  from: { x: at.x + FLAT.x0 - reach, y: 0, z: at.z + FLAT.z0 - reach },
  to: { x: at.x + FLAT.x1 + reach, y: 0, z: at.z + FLAT.z1 + reach }
});

function isLoaded(dimension, { from, to }) {
  for (let x = from.x; ; x = Math.min(x + 16, to.x)) {
    for (let z = from.z; ; z = Math.min(z + 16, to.z)) {
      if (!dimension.isChunkLoaded({ x, y: 64, z })) return false;
      if (z === to.z) break;
    }
    if (x === to.x) break;
  }
  return true;
}

/** Hace `work` con esa zona cargada. Devuelve undefined si no se pudo cargar. */
async function withArea(area, work) {
  const dimension = overworld(), manager = world.tickingAreaManager;
  const options = { dimension, ...area };
  if (manager.hasTickingArea(AREA)) manager.removeTickingArea(AREA);
  if (!manager.hasCapacity(options)) return isLoaded(dimension, area) ? work(dimension) : undefined;
  let done = false;
  try {
    await Promise.race([
      manager.createTickingArea(AREA, options).then(() => { done = true; }),
      system.waitTicks(2400)
    ]);
    return done || isLoaded(dimension, area) ? await work(dimension) : undefined;
  } finally {
    attempt(() => manager.removeTickingArea(AREA));
  }
}

// ───────── Buscar el sitio ─────────
/** Altura del suelo en una columna, sin contar arboles ni plantas. */
function column(dimension, x, z) {
  const top = dimension.getTopmostBlock({ x, z });
  if (!top) return undefined;
  let block = top;
  for (let i = 0; i < 40 && block && NOT_GROUND.test(block.typeId); i++) block = block.below();
  while (block?.isAir) block = block.below();
  return block && { top: top.location.y, y: block.location.y, wet: top.isLiquid || block.isLiquid, home: LIVED_IN.test(top.typeId) || LIVED_IN.test(block.typeId) };
}

const goodBiome = (dimension, at, tries) => {
  const id = attempt(() => dimension.getBiome(at)?.id) ?? "";
  return !BAD_BIOME.test(id) && (GOOD_BIOME.test(id) || tries > TRIES * 0.6);
};

/** Mira toda la planta. Devuelve la altura a la que iria, o undefined si no vale. */
function survey(dimension, at, tries) {
  const columns = [];
  for (let i = 0; i <= 8; i++) {
    for (let k = 0; k <= 8; k++) {
      const c = column(dimension, Math.round(at.x + FLAT.x0 + (FLAT.x1 - FLAT.x0) * i / 8), Math.round(at.z + FLAT.z0 + (FLAT.z1 - FLAT.z0) * k / 8));
      if (c) columns.push(c);
    }
  }
  if (columns.length < 81 || columns.some((c) => c.home) || columns.filter((c) => c.wet).length > 4) return undefined;
  const heights = columns.map((c) => c.y).sort((a, b) => a - b);
  if (heights[76] - heights[4] > (tries > TRIES / 2 ? RELIEF * 1.7 : RELIEF)) return undefined;
  return heights[40] + 1;
}

async function search() {
  const spawn = world.getDefaultSpawnLocation();
  for (let i = 0; i < TRIES; i++) {
    const angle = Math.random() * Math.PI * 2, far = between(AWAY) + i * WIDER;
    const at = { x: Math.round(spawn.x + Math.cos(angle) * far), z: Math.round(spawn.z + Math.sin(angle) * far) };
    if (overworld().getPlayers().some((p) => Math.hypot(p.location.x - at.x, p.location.z - at.z) < RAISE_AT)) continue;
    const spot = { x: at.x, y: 64, z: at.z };
    const worth = await withArea({ from: spot, to: spot }, (d) => {
      const c = column(d, at.x, at.z);
      return !!c && !c.wet && !c.home && goodBiome(d, { ...spot, y: c.y + 1 }, i);
    });
    const y = worth && await withArea(box(at), (d) => survey(d, at, i));
    if (site) return;                         // mientras tanto alguien la puso a mano
    if (y !== undefined && y !== false) { save({ ...at, y }); return; }
    await system.waitTicks(40);
  }
  console.warn("[fortaleza] No se encontro sitio; se volvera a buscar.");
}

// ───────── Levantarla ─────────
function* works(dimension, at) {
  const fill = (x0, x1, y0, y1, z0, z1, block, blockFilter) => {
    if (y0 > y1) return;
    dimension.fillBlocks(new BlockVolume({ x: at.x + x0, y: y0, z: at.z + z0 }, { x: at.x + x1, y: y1, z: at.z + z1 }), block, { blockFilter, ignoreChunkBoundErrors: true });
  };
  const { x0, x1, z0, z1 } = FLAT;
  const solid = { excludeTypes: GROUND };
  /** Las cuatro tiras del anillo que hay a `d` bloques de la explanada. */
  const ring = (d, y0, y1, block, filter) => {
    fill(x0 - d, x1 + d, y0, y1, z0 - d, z0 - d, block, filter); fill(x0 - d, x1 + d, y0, y1, z1 + d, z1 + d, block, filter);
    fill(x0 - d, x0 - d, y0, y1, z0 - d + 1, z1 + d - 1, block, filter); fill(x1 + d, x1 + d, y0, y1, z0 - d + 1, z1 + d - 1, block, filter);
  };
  let top = at.y + 8;
  for (let x = x0 - MARGIN; x <= x1 + MARGIN; x += 5) {
    for (let z = z0 - MARGIN; z <= z1 + MARGIN; z += 5) top = Math.max(top, (attempt(() => dimension.getTopmostBlock({ x: at.x + x, z: at.z + z }))?.location.y ?? 0) + 6);
    yield;
  }
  top = Math.min(top, dimension.heightRange.max - 1);
  // De arriba abajo, para que no caiga arena; cada llamada admite 32768 bloques
  for (let y = top; y >= at.y; y -= 2) { fill(x0, x1, Math.max(at.y, y - 1), y, z0, z1, "minecraft:air"); yield; }
  for (let y = at.y - DEPTH; y < at.y - 1; y += 2) { fill(x0, x1, y, Math.min(y + 1, at.y - 2), z0, z1, "minecraft:dirt", solid); yield; }
  fill(x0, x1, at.y - 1, at.y - 1, z0, z1, "minecraft:grass_block");
  yield;
  for (let d = 1; d <= MARGIN; d++) {
    const high = at.y - 1 + d, low = at.y - 1 - d;
    ring(d, high + 1, top, "minecraft:air");
    ring(d, low, high, "minecraft:air", { includeTypes: TREES });
    yield;
    ring(d, high, high, "minecraft:grass_block", { includeTypes: GROUND });
    ring(d, at.y - DEPTH, low - 1, "minecraft:dirt", solid);
    ring(d, low, low, "minecraft:grass_block", solid);
    yield;
  }
  for (const [id, x, y, z] of FORTRESS.pieces) {
    world.structureManager.place(id, dimension, { x: at.x + x, y: at.y + y, z: at.z + z }, { includeEntities: false });
    yield;
  }
  const { connected } = FORTRESS;
  for (let i = 0; i < connected.length; i += 3) {
    attempt(() => join(dimension.getBlock({ x: at.x + connected[i], y: at.y + connected[i + 1], z: at.z + connected[i + 2] })));
    if (i % 90 === 0) yield;
  }
}

/** Las rejas, cristales y vallas de una estructura no se unen solos a sus vecinos. */
function join(block) {
  let next = block.permutation;
  const states = next.getAllStates();
  for (const [side, neighbour] of [["north", block.north()], ["south", block.south()], ["east", block.east()], ["west", block.west()]]) {
    const state = `minecraft:connection_${side}`;
    if (!(state in states)) return;
    next = next.withState(state, !!neighbour && (neighbour.typeId === block.typeId || !isPassable(neighbour)));
  }
  block.setPermutation(next);
}

/** Si el mundo se cierra a medias no pasa nada: la proxima vez se empieza de nuevo. */
async function raise() {
  const at = site;
  const done = await withArea(box(at, MARGIN + 1), async (dimension) => {
    for (const _ of works(dimension, at)) await system.waitTicks(1);
    const [x, , z] = FORTRESS.vortex;
    return dimension.getBlock({ x: at.x + x, y: at.y + FORTRESS.top - 1, z: at.z + z })?.typeId === "minecraft:polished_blackstone_bricks";
  });
  if (done) save({ ...at, built: true });
  else console.warn("[fortaleza] No quedo bien colocada; se repetira.");
  return !!done;
}

/** Una sola obra a la vez. */
async function alone(work) {
  if (busy) return false;
  busy = true;
  try { return await work(); }
  catch (e) { console.warn(`[fortaleza] ${e}`); return false; }
  finally { busy = false; }
}

// ───────── Guarnicion ─────────
const guards = new Map();                     // "zona|numero" -> entidad
const missing = new Map();                    // "zona|numero" -> segundos echandolo en falta
const awake = new Set();                      // zonas que ya se han despertado
let vortex, veteran;
const stamp = () => `${site.x},${site.z}`;

/** A quien corresponde un guardia que ya estaba en el mundo. Si esta repetido, sobra. */
function recall(entity) {
  if (entity.typeId === VORTEX) {
    if (!vortexAt() || (vortex?.isValid && vortex.id !== entity.id)) entity.remove(); else vortex = entity;
    return;
  }
  if (entity.typeId === VETERAN) {
    const open = vortexAt();                                       // esto carga tambien `site`
    if (!site || entity.getDynamicProperty(SLOT) !== stamp()) return;       // uno puesto a mano
    if (!open || (veteran?.isValid && veteran.id !== entity.id)) entity.remove(); else veteran = entity;
    return;
  }
  if (!entity.hasTag(GUARD) || entity.typeId.includes("corpse") || !read()) return;
  const [where, zone, slot] = String(entity.getDynamicProperty(SLOT) ?? "").split("|");
  if (where !== stamp()) return;
  const key = `${zone}|${slot}`, other = guards.get(key);
  if (other?.isValid && other.id !== entity.id) entity.remove(); else guards.set(key, entity);
}

function post(zone, slot, [kind, x, y, z]) {
  const mob = overworld().spawnEntity(KINDS[kind], { x: site.x + x + 0.5, y: site.y + y, z: site.z + z + 0.5 });
  mob.addTag(GUARD);
  mob.setDynamicProperty(SLOT, `${stamp()}|${zone}|${slot}`);
  mob.triggerEvent(zone === 0 ? "udaw:sentry" : "udaw:garrison");
  const out = zone === 0 && Math.abs(x) > 40 ? -Math.sign(x) * 90 : zone === 0 && z < -40 ? 180 : 0;   // mirando hacia fuera
  mob.setRotation({ x: 0, y: out });
  guards.set(`${zone}|${slot}`, mob);
}

/** Distancia de un punto a la muralla (0 si esta dentro). */
const outside = (l) => Math.hypot(Math.max(0, Math.abs(l.x) - 46), Math.max(0, Math.abs(l.z) - 54));

function garrison(dimension, people) {
  if (world.getDifficulty() === Difficulty.Peaceful) return;
  for (const { local: l } of people) {
    WAKE.forEach((reach, zone) => { if (outside(l) < reach) awake.add(zone); });
    if (Math.abs(l.x) < 32 && l.z < 4 && l.z > -58) awake.add(2);
  }
  ZONES.forEach((posts, zone) => {
    const dead = world.getDynamicProperty(DEAD + zone) ?? 0;
    posts.forEach((p, slot) => {
      const key = `${zone}|${slot}`;
      if (dead & (1 << slot) || guards.get(key)?.isValid) { missing.delete(key); return; }
      const at = { x: site.x + p[1], y: site.y + p[2], z: site.z + p[3] };
      if (!dimension.isChunkLoaded(at)) { missing.delete(key); return; }
      const time = (missing.get(key) ?? 0) + 1;
      missing.set(key, time);
      if (time <= GRACE || !awake.has(zone)) return;
      if (people.some(({ local: l }) => Math.hypot(l.x - p[1], l.y - p[2], l.z - p[3]) < 7)) return;
      attempt(() => { post(zone, slot, p); missing.delete(key); });
    });
  });
  // Al centinela que tiene a alguien encima ya no le vale quedarse quieto
  for (const [key, mob] of guards) {
    if (key[0] !== "0" || !mob.isValid || !mob.getProperty("udaw:sentry")) continue;
    const m = mob.location;
    if (people.some(({ player }) => Math.abs(player.location.y - m.y) < 3 && Math.hypot(player.location.x - m.x, player.location.z - m.z) < 9)) attempt(() => mob.triggerEvent("udaw:relieve"));
  }
}

function openVortex(dimension) {
  const at = vortexAt();
  if (!at || vortex?.isValid || !dimension.isChunkLoaded(at)) { missing.delete(VORTEX); return; }
  const time = (missing.get(VORTEX) ?? 0) + 1;
  missing.set(VORTEX, time);
  if (time > GRACE) vortex = dimension.spawnEntity(VORTEX, at);
}

/** El veterano, de rodillas bajo el vortice, mirando a la escalera del sur. */
function keepVeteran(dimension) {
  const at = vortexAt();
  if (!at || veteran?.isValid || !dimension.isChunkLoaded(at) || world.getDifficulty() === Difficulty.Peaceful) { missing.delete(VETERAN); return; }
  const time = (missing.get(VETERAN) ?? 0) + 1;
  missing.set(VETERAN, time);
  if (time <= GRACE) return;
  veteran = dimension.spawnEntity(VETERAN, { x: at.x, y: site.y + FORTRESS.top, z: at.z });
  veteran.setDynamicProperty(SLOT, stamp());
}

function step() {
  const players = world.getAllPlayers().filter((p) => p.dimension.id === "minecraft:overworld");
  if (!read()) {
    if (players.length && system.currentTick > FIRST_LOOK && !busy) alone(search);
    return;
  }
  const near = players.map((player) => ({ player, far: Math.hypot(player.location.x - site.x, player.location.z - site.z) }));
  if (!site.built) {
    if (!busy && near.some(({ far }) => far < RAISE_AT)) alone(raise);
    return;
  }
  const people = near.filter(({ player, far }) => far < 200 && player.getGameMode() !== GameMode.Spectator)
    .map(({ player }) => { const l = player.location; return { player, local: { x: l.x - site.x - 0.5, y: l.y - site.y, z: l.z - site.z - 0.5 } }; });
  if (!people.length) { awake.clear(); missing.clear(); return; }
  const dimension = overworld();
  openVortex(dimension);
  keepVeteran(dimension);
  garrison(dimension, people);
  for (const { player, local } of people) {
    if (outside(local) < 48) discover(player, "fortress");
    const v = vortexAt();
    if (v && system.currentTick % 80 < SCAN && Math.hypot(player.location.x - v.x, player.location.y - v.y, player.location.z - v.z) < 48) {
      player.playSound("beacon.ambient", { location: v, volume: 3, pitch: 0.5 });
    }
  }
}

system.runInterval(() => { try { step(); } catch (e) { console.warn(`[fortaleza] ${e}`); } }, SCAN);

try {
  world.afterEvents.entityLoad.subscribe((ev) => { attempt(() => recall(ev.entity)); });
  world.afterEvents.entityDie.subscribe((ev) => {
    for (const [key, mob] of guards) {
      if (mob.id !== ev.deadEntity.id) continue;
      const [zone, slot] = key.split("|").map(Number);
      world.setDynamicProperty(DEAD + zone, (world.getDynamicProperty(DEAD + zone) ?? 0) | (1 << slot));
      guards.delete(key);
      return;
    }
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to fortress entity events: ${error}`);
}
system.run(() => {
  attempt(() => { if (world.tickingAreaManager.hasTickingArea(AREA)) world.tickingAreaManager.removeTickingArea(AREA); });
  attempt(() => { for (const e of overworld().getEntities({ tags: [GUARD] })) attempt(() => recall(e)); });
  attempt(() => { for (const e of overworld().getEntities({ type: VORTEX })) attempt(() => recall(e)); });
  attempt(() => { for (const e of overworld().getEntities({ type: VETERAN })) attempt(() => recall(e)); });
});

// ───────── Prueba ─────────
/** Muda la fortaleza delante del jugador, con la puerta (que siempre mira al sur) o el lado que toque. */
async function here(player) {
  const l = player.location, v = player.getViewDirection();
  const alongX = Math.abs(v.x) > Math.abs(v.z);
  const at = {
    x: Math.floor(l.x) + (alongX ? Math.sign(v.x) * (FLAT.x1 + MARGIN + 6) : 0),
    y: Math.floor(l.y + 0.1),
    z: Math.floor(l.z) + (alongX ? 0 : (Math.sign(v.z) || -1) * (FLAT.z1 + MARGIN + 6))
  };
  player.sendMessage(t("udaw.fortress.raising"));
  for (const mob of guards.values()) attempt(() => mob.remove());
  attempt(() => vortex?.remove());
  attempt(() => veteran?.remove());
  vortex = veteran = undefined;
  guards.clear(); missing.clear(); awake.clear();
  ZONES.forEach((_, zone) => world.setDynamicProperty(DEAD + zone, 0));
  world.setDynamicProperty(SEALED, false);
  save(at);
  const done = await raise();
  if (player.isValid) player.sendMessage(t(done ? "udaw.fortress.raised" : "udaw.fortress.failed"));
}

function tell(player) {
  if (!read()) return player.sendMessage(t("udaw.fortress.searching"));
  const far = Math.round(Math.hypot(player.location.x - site.x, player.location.z - site.z));
  player.sendMessage(t("udaw.fortress.where", `${site.x} ${site.y} ${site.z}`, `${far}`));
}

try {
  system.afterEvents.scriptEventReceive.subscribe((ev) => {
    if (ev.id !== "udaw:fortress" || ev.sourceEntity?.typeId !== "minecraft:player") return;
    const player = /** @type {import("@minecraft/server").Player} */ (ev.sourceEntity);
    if (ev.message.trim() !== "here") return tell(player);
    if (player.dimension.id !== "minecraft:overworld" || busy) return player.sendMessage(t("udaw.fortress.failed"));
    alone(() => here(player));
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to scriptEventReceive: ${error}`);
}
