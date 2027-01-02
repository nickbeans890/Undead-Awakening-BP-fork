/* La fortaleza de los saqueadores: una sola en todo el mundo.
 *
 * El sitio se busca al empezar la partida, lejos del punto de aparicion: tierra firme,
 * bastante llana y sin aldeas ni casas. Para mirarlo se cargan esos trozos de mapa un
 * momento. Si en unos minutos no sale ninguno perfecto se queda con el mejor visto, y si no
 * se ha podido cargar nada, con uno a ciegas: siempre acaba habiendo fortaleza.
 *
 * No se construye hasta que alguien se acerca: entonces se allana el terreno y se colocan
 * las piezas (tools/build-fortress.py), una a una para no cargar mucho mapa a la vez.
 *
 * Los guardias salen una sola vez y el mundo recuerda cuales han caido. Los de los
 * adarves no se mueven de su puesto y disparan de lejos, hasta que se les sube encima.
 *
 * Mientras el vortice siga abierto llegan refuerzos cerca de los jugadores, con un tope, igual
 * que en la mansion. Al caer el mariscal se acaban. A la azotea no sube nadie: es del jefe.
 *
 * El vortice de la azotea es udaw:vortex; su luz a distancia la pone vortex_glow.js.
 * Debajo espera el mariscal (marshal.js): al vencerlo se llama a sealVortex() y no vuelve.
 *
 * Para probarla (con trucos):
 *   /scriptevent udaw:fortress        dice donde esta y a que distancia
 *   /scriptevent udaw:fortress here   la levanta delante del jugador */

import { world, system, BlockVolume, Difficulty, GameMode } from "@minecraft/server";
import { t } from "../i18n.js";
import { isPassable } from "../siege.js";
import { discover } from "../journal.js";
import { FORTRESS } from "./fortress_data.js";

const SITE = "udaw:fortress";                 // {x, y, z, built, blind}. blind: sin haber visto el terreno
const SEALED = "udaw:fortress_sealed";
const DEAD = "udaw:fortress_dead_";           // + zona: un bit por guardia
const GUARD = "udaw_fort_guard";              // pillager.js no sustituye a los que la llevan
const SLOT = "udaw:fortress_slot";            // "sitio|zona|numero"
const VORTEX = "udaw:vortex", MARSHAL = "udaw:marshal";
const AREA = "udaw:fortress_";                // zonas que se cargan: + search o build

// ───────── Ajustes ─────────
const AWAY = [1100, 1900];                    // del punto de aparicion
const WIDER = 40;                             // cada intento fallido busca un poco mas lejos
const ENOUGH = 6;                             // sitios regulares vistos antes de quedarse con el mejor
const PATIENCE = 4800;                        // ticks buscando antes de quedarse con lo que haya
const FIRST_LOOK = 300;                       // a los segundos de entrar
const RELIEF = 14, WET = 4;                   // desnivel y columnas con agua (de 81) de un buen sitio
const WORST = { relief: 34, wet: 25 };        // y de uno regular; peor que eso, solo si no hay mas remedio
const LOADING = 500;                          // ticks que se espera a que cargue un trozo
const RAISE_AT = 420;                         // a esta distancia se construye
const WAKE = [64, 24];                        // distancia a la muralla para llenar los adarves y el patio
const GRACE = 4;                              // segundos con el trozo cargado antes de echar en falta a un guardia
const SCAN = 20;

const EXTRA = "udaw_fort_extra";               // los refuerzos; tambien llevan GUARD
const EVERY = [200, 360];                     // de 10 a 18 s entre uno y otro
const CROWD = 6;                              // refuerzos vivos a la vez...
const PER_PLAYER = 2;                         // ...y cuantos mas por cada jugador de mas
const BUSY = 9;                               // con tantos saqueadores ya cerca del jugador, no hace falta otro
const KEEP_OFF = 7;                           // nunca salen tan cerca de alguien
const LOOKOUT = 16;                           // a menos de esto, solo a su espalda
const REACH = 44;                             // ni tan lejos que no lleguen
const FORGET = 90;                            // sin nadie tan cerca de la muralla, los refuerzos se van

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
const RELIEVES = [["udaw:pillager_soldier", 40], ["minecraft:pillager", 30], ["minecraft:vindicator", 20], ["udaw:pillager_officer", 10]];
const inKeep = (l) => Math.abs(l.x) < 32 && l.z < 4 && l.z > -58;
/** Por donde salen los refuerzos para alguien que esta en `l`: su misma planta del castillo, o el patio (y los adarves, si ha subido). */
const doors = (l) => inKeep(l) ? FORTRESS.keep.filter(([, , y]) => Math.abs(y - l.y) <= 7)
  : l.y > 5 ? [...FORTRESS.yard, ...FORTRESS.walls.filter(([, , y]) => y === 10)] : FORTRESS.yard;

const attempt = (fn) => { try { return fn(); } catch { return undefined; } };
const overworld = () => world.getDimension("overworld");
const between = ([a, b]) => a + Math.random() * (b - a);

let site;                                     // undefined: sin leer; null: aun no hay
let building = false, searching = false;
let hunt = 0;                                 // cambia al ponerla a mano, para que se deje de buscar
const progress = { seen: 0, unloaded: 0 };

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

/** ¿Lo ha cerrado ya alguien? */
export const isVortexSealed = () => world.getDynamicProperty(SEALED) === true;

/** Cierra el vortice para siempre: se va el y se va su luz. */
export function sealVortex() {
  world.setDynamicProperty(SEALED, true);
  attempt(() => { for (const e of overworld().getEntities({ type: VORTEX })) e.remove(); });
}

// ───────── Cargar un trozo del mapa ─────────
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
export async function withArea(name, area, work) {
  const dimension = overworld(), manager = attempt(() => world.tickingAreaManager), id = AREA + name;
  const options = { dimension, ...area };
  let done = isLoaded(dimension, area);
  try {
    attempt(() => { if (manager.hasTickingArea(id)) manager.removeTickingArea(id); });
    if (attempt(() => manager.hasCapacity(options))) {
      // Aunque falle o no conteste, abajo se mira si la zona esta cargada
      const ready = manager.createTickingArea(id, options).then(() => { done = true; }, (e) => { console.warn(`[fortaleza] ${e}`); });
      await Promise.race([ready, system.waitTicks(LOADING)]);
    }
    return done || isLoaded(dimension, area) ? await work(dimension) : undefined;
  } finally {
    attempt(() => { if (manager.hasTickingArea(id)) manager.removeTickingArea(id); });
  }
}

// ───────── Buscar el sitio ─────────
/** Altura del suelo en una columna, sin contar arboles ni plantas. */
export function column(dimension, x, z) {
  const top = dimension.getTopmostBlock({ x, z });
  if (!top) return undefined;
  let block = top;
  for (let i = 0; i < 40 && block && NOT_GROUND.test(block.typeId); i++) block = block.below();
  while (block?.isAir) block = block.below();
  return block && { top: top.location.y, y: block.location.y, wet: top.isLiquid || block.isLiquid, home: LIVED_IN.test(top.typeId) || LIVED_IN.test(block.typeId) };
}

/** Mira toda la planta, por franjas. Devuelve { y, relief, wet, home }, o undefined si no se pudo cargar. */
async function survey(name, at) {
  const columns = [];
  const { x0, x1, z0, z1 } = FLAT;
  for (let k = 0; k <= 8; k += 3) {
    const row = (n) => Math.round(at.z + z0 + (z1 - z0) * n / 8);
    const seen = await withArea(name, { from: { x: at.x + x0, y: 0, z: row(k) }, to: { x: at.x + x1, y: 0, z: row(k + 2) } }, (d) => {
      for (let n = k; n < k + 3; n++) {
        for (let i = 0; i <= 8; i++) {
          const c = attempt(() => column(d, Math.round(at.x + x0 + (x1 - x0) * i / 8), row(n)));
          if (c) columns.push(c);
        }
      }
      return true;
    });
    if (!seen) return undefined;
  }
  if (columns.length < 60) return undefined;
  const heights = columns.map((c) => c.y).sort((a, b) => a - b), part = (f) => heights[Math.floor((heights.length - 1) * f)];
  return { y: part(0.5) + 1, relief: part(0.95) - part(0.05), wet: columns.filter((c) => c.wet).length, home: columns.some((c) => c.home) };
}

async function search() {
  const mine = ++hunt, began = system.currentTick, spawn = world.getDefaultSpawnLocation();
  const spots = [];                           // sitios regulares, por si no sale uno bueno
  for (let i = 0; ; i++) {
    const late = system.currentTick - began > PATIENCE;
    if (spots.filter((q) => q.fine).length >= ENOUGH || (late && spots.length)) {
      const { cost, fine, ...best } = spots.sort((a, b) => a.cost - b.cost)[0];
      return save(best);
    }
    const angle = Math.random() * Math.PI * 2, far = between(AWAY) + Math.min(i, 40) * WIDER / 2;
    const at = { x: Math.round(spawn.x + Math.cos(angle) * far), z: Math.round(spawn.z + Math.sin(angle) * far) };
    if (overworld().getPlayers().some((p) => Math.hypot(p.location.x - at.x, p.location.z - at.z) < RAISE_AT)) { await system.waitTicks(5); continue; }
    // El mapa no carga: se deja a ciegas y ya se mirara el terreno al construir
    if (late || (progress.unloaded >= 4 && progress.unloaded === progress.seen)) return save({ ...at, y: 70, blind: true });
    const spot = { x: at.x, y: 64, z: at.z };
    const first = await withArea("search", { from: spot, to: spot }, (d) => {
      const c = column(d, at.x, at.z);
      return { ok: !!c && !c.wet && !c.home, biome: c && attempt(() => d.getBiome({ ...spot, y: c.y + 1 })?.id) || "" };
    });
    if (hunt !== mine) return;
    progress.seen++;
    if (!first) progress.unloaded++;
    else if (first.ok && !BAD_BIOME.test(first.biome)) {
      const land = await survey("search", at);
      if (hunt !== mine) return;
      if (land && !land.home) {
        const good = GOOD_BIOME.test(first.biome);
        if (good && land.relief <= RELIEF && land.wet <= WET) return save({ ...at, y: land.y });
        spots.push({ ...at, y: land.y, cost: land.relief + land.wet * 1.5 + (good ? 0 : 6), fine: land.relief <= WORST.relief && land.wet <= WORST.wet });
      }
    }
    await system.waitTicks(10);
  }
}

// ───────── Levantarla ─────────
/** La planta con su margen, en nueve trozos: uno por pieza. */
const TILES = [[FLAT.x0 - MARGIN, -19], [-18, 18], [19, FLAT.x1 + MARGIN]].flatMap(([x0, x1]) =>
  [[FLAT.z0 - MARGIN, -20], [-19, 22], [23, FLAT.z1 + MARGIN]].map(([z0, z1]) => ({ x0, x1, z0, z1 })));
const inside = (tile, x, z) => x >= tile.x0 && x <= tile.x1 && z >= tile.z0 && z <= tile.z1;

function* works(dimension, at, tile) {
  /** Rellena, sin salirse del trozo. Cada llamada admite 32768 bloques. */
  const fill = (x0, x1, y0, y1, z0, z1, block, blockFilter) => {
    x0 = Math.max(x0, tile.x0); x1 = Math.min(x1, tile.x1); z0 = Math.max(z0, tile.z0); z1 = Math.min(z1, tile.z1);
    if (x0 > x1 || y0 > y1 || z0 > z1) return;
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
  for (let x = tile.x0; x <= tile.x1; x += 4) {
    for (let z = tile.z0; z <= tile.z1; z += 4) top = Math.max(top, (attempt(() => dimension.getTopmostBlock({ x: at.x + x, z: at.z + z }))?.location.y ?? 0) + 6);
  }
  top = Math.min(top, dimension.heightRange.max - 1);
  yield;
  // De arriba abajo, para que no caiga arena
  const step = 10;
  for (let y = top; y >= at.y; y -= step) { fill(x0, x1, Math.max(at.y, y - step + 1), y, z0, z1, "minecraft:air"); yield; }
  for (let y = at.y - DEPTH; y < at.y - 1; y += step) { fill(x0, x1, y, Math.min(y + step - 1, at.y - 2), z0, z1, "minecraft:dirt", solid); yield; }
  fill(x0, x1, at.y - 1, at.y - 1, z0, z1, "minecraft:grass_block");
  yield;
  for (let d = 1; d <= MARGIN; d++) {
    const high = at.y - 1 + d, low = at.y - 1 - d;
    ring(d, high + 1, top, "minecraft:air");
    ring(d, low, high, "minecraft:air", { includeTypes: TREES });
    ring(d, high, high, "minecraft:grass_block", { includeTypes: GROUND });
    ring(d, at.y - DEPTH, low - 1, "minecraft:dirt", solid);
    ring(d, low, low, "minecraft:grass_block", solid);
    yield;
  }
  for (const [id, x, y, z] of FORTRESS.pieces) {
    if (!inside(tile, x, z)) continue;
    world.structureManager.place(id, dimension, { x: at.x + x, y: at.y + y, z: at.z + z }, { includeEntities: false });
    yield;
  }
}

/** Une las rejas y vallas de ese trozo, cuando ya estan puestas todas las piezas. */
function* finish(dimension, at, tile) {
  const { connected } = FORTRESS;
  for (let i = 0, n = 0; i < connected.length; i += 3) {
    if (!inside(tile, connected[i], connected[i + 2])) continue;
    attempt(() => join(dimension.getBlock({ x: at.x + connected[i], y: at.y + connected[i + 1], z: at.z + connected[i + 2] })));
    if (++n % 40 === 0) yield;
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

const laid = new Set();                       // trozos ya puestos; si uno no carga, se sigue por ahi

/** Si el mundo se cierra a medias no pasa nada: la proxima vez se empieza de nuevo. */
async function raise() {
  let at = site;
  if (at.blind) {
    const land = await survey("build", at);
    if (!land) return false;
    if (land.home) { save({ ...at, x: at.x + 180 }); return false; }
    at = { x: at.x, y: Math.max(64, land.y), z: at.z };
    save(at);
  }
  for (const work of [works, finish]) {
    for (const tile of TILES) {
      const key = `${at.x},${at.y},${at.z}|${work.name}|${TILES.indexOf(tile)}`;
      if (laid.has(key)) continue;
      const area = { from: { x: at.x + tile.x0 - 1, y: 0, z: at.z + tile.z0 - 1 }, to: { x: at.x + tile.x1 + 1, y: 0, z: at.z + tile.z1 + 1 } };
      const done = await withArea("build", area, async (dimension) => {
        for (const _ of work(dimension, at, tile)) await system.waitTicks(1);
        const [x, , z] = FORTRESS.vortex;    // el suelo de la azotea tiene que haber quedado puesto
        return !inside(tile, x, z) || dimension.getBlock({ x: at.x + x, y: at.y + FORTRESS.top - 1, z: at.z + z })?.typeId === "minecraft:polished_blackstone_bricks";
      });
      if (done) { laid.add(key); continue; }
      console.warn("[fortaleza] No se pudo cargar o colocar un trozo; se repetira.");
      return false;
    }
  }
  laid.clear();
  save({ ...at, built: true });
  return true;
}

/** Una sola obra a la vez. */
async function build() {
  if (building) return false;
  building = true;
  try { return await raise(); }
  catch (e) { console.warn(`[fortaleza] ${e}`); return false; }
  finally { building = false; }
}

// ───────── Guarnicion ─────────
const guards = new Map();                     // "zona|numero" -> entidad
const missing = new Map();                    // "zona|numero" -> segundos echandolo en falta
const awake = new Set();                      // zonas que ya se han despertado
let vortex, marshal;
const stamp = () => `${site.x},${site.z}`;

/** A quien corresponde un guardia que ya estaba en el mundo. Si esta repetido, sobra. */
function recall(entity) {
  if (entity.typeId === VORTEX) {
    if (!vortexAt() || (vortex?.isValid && vortex.id !== entity.id)) entity.remove(); else vortex = entity;
    return;
  }
  if (entity.typeId === MARSHAL) {
    const open = vortexAt();                                       // esto carga tambien `site`
    if (!site || entity.getDynamicProperty(SLOT) !== stamp()) return;       // uno puesto a mano
    if (!open || (marshal?.isValid && marshal.id !== entity.id)) entity.remove(); else marshal = entity;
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
    if (inKeep(l)) awake.add(2);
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

/** Los muebles cortan el paso: al que persigue a alguien sin verlo y no avanza, un salto hacia el. */
const stuck = new Map();                      // id -> { x, z, time }
const NIMBLE = new Set(RELIEVES.map(([type]) => type));      // los que van a pie
const STUCK = 4;                              // segundos sin avanzar
function unstick(dimension) {
  const seen = new Set();
  for (const mob of dimension.getEntities({ tags: [GUARD] })) attempt(() => {
    const prey = mob.target;
    if (!prey?.isValid || !NIMBLE.has(mob.typeId)) return;
    const a = mob.location, b = prey.location, dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz);
    if (d < 2.5 || d > 16 || Math.abs(b.y - a.y) > 3) return;
    seen.add(mob.id);
    const last = stuck.get(mob.id);
    if (!last || Math.hypot(a.x - last.x, a.z - last.z) > 0.5) { stuck.set(mob.id, { x: a.x, z: a.z, time: 0 }); return; }
    if (++last.time < STUCK) return;
    last.time = 0;
    // Quieto pero viendolo: esta disparando, no atascado
    const eye = mob.getHeadLocation(), to = prey.getHeadLocation(), look = { x: to.x - eye.x, y: to.y - eye.y, z: to.z - eye.z };
    if (mob.typeId !== "minecraft:vindicator" && !dimension.getBlockFromRay(eye, look, { maxDistance: Math.hypot(look.x, look.y, look.z), includePassableBlocks: false })) return;
    const turn = (Math.random() - 0.5) * 1.6, c = Math.cos(turn), n = Math.sin(turn);      // un poco a un lado, por si delante hay pared
    mob.applyImpulse({ x: (dx * c - dz * n) / d * 0.28, y: 0.44, z: (dx * n + dz * c) / d * 0.28 });
  });
  for (const id of stuck.keys()) if (!seen.has(id)) stuck.delete(id);
}

let next;                                     // cuando toca el siguiente refuerzo
const reserves = () => overworld().getEntities({ tags: [EXTRA] }).filter((e) => !e.typeId.includes("corpse"));
const dismiss = () => attempt(() => { for (const e of reserves()) e.remove(); });

/** Un saqueador mas en la planta del jugador, lejos de todos y fuera de su vista. */
function reinforce(dimension, people) {
  const now = system.currentTick;
  const invaders = people.filter(({ player, local: l }) => outside(l) === 0 && l.y > -4 && l.y < FORTRESS.top - 3
    && [GameMode.Survival, GameMode.Adventure].includes(player.getGameMode()));
  if (!invaders.length || !vortexAt() || world.getDifficulty() === Difficulty.Peaceful) { next = undefined; return; }
  next ??= now + EVERY[0];
  if (now < next) return;
  next = now + between(EVERY) * (world.getDifficulty() === Difficulty.Easy ? 1.6 : 1);
  if (reserves().length >= CROWD + PER_PLAYER * (invaders.length - 1)) return;
  const { player: chosen, local } = invaders[Math.floor(Math.random() * invaders.length)];
  if (dimension.getEntities({ tags: [GUARD], location: chosen.location, maxDistance: 24 }).filter((e) => !e.typeId.includes("corpse")).length >= BUSY) return;
  const spots = doors(local).filter(([, x, y, z]) => {
    if (Math.hypot(x - local.x, z - local.z) > REACH) return false;
    if (!people.every(({ player, local: l }) => {
      const v = player.getViewDirection(), dx = x - l.x, dz = z - l.z, d = Math.hypot(dx, y - l.y, dz);
      return d >= KEEP_OFF && (d >= LOOKOUT || (dx * v.x + dz * v.z) / d < 0.2);
    })) return false;
    const block = attempt(() => dimension.getBlock({ x: site.x + x, y: site.y + y, z: site.z + z }));
    return !!block && isPassable(block) && isPassable(block.above()) && !isPassable(block.below());
  });
  if (!spots.length) return;
  const [, x, y, z] = spots[Math.floor(Math.random() * spots.length)], feet = { x: site.x + x + 0.5, y: site.y + y, z: site.z + z + 0.5 };
  let r = Math.random() * RELIEVES.reduce((sum, [, w]) => sum + w, 0);
  const mob = dimension.spawnEntity(RELIEVES.find(([, w]) => (r -= w) <= 0)?.[0] ?? RELIEVES[0][0], feet);
  mob.addTag(GUARD);
  mob.addTag(EXTRA);
  attempt(() => mob.triggerEvent("udaw:garrison"));
}

function openVortex(dimension) {
  const at = vortexAt();
  if (!at || vortex?.isValid || !dimension.isChunkLoaded(at)) { missing.delete(VORTEX); return; }
  const time = (missing.get(VORTEX) ?? 0) + 1;
  missing.set(VORTEX, time);
  if (time > GRACE) vortex = dimension.spawnEntity(VORTEX, at);
}

/** El mariscal, de pie bajo el vortice, mirando a la escalera del sur. */
function keepMarshal(dimension) {
  const at = vortexAt();
  if (!at || marshal?.isValid || !dimension.isChunkLoaded(at) || world.getDifficulty() === Difficulty.Peaceful) { missing.delete(MARSHAL); return; }
  const time = (missing.get(MARSHAL) ?? 0) + 1;
  missing.set(MARSHAL, time);
  if (time <= GRACE) return;
  marshal = dimension.spawnEntity(MARSHAL, { x: at.x, y: site.y + FORTRESS.top, z: at.z });
  marshal.setDynamicProperty(SLOT, stamp());
}

function step() {
  const players = world.getAllPlayers().filter((p) => p.dimension.id === "minecraft:overworld");
  if (!read()) {
    if (!players.length || system.currentTick < FIRST_LOOK || searching) return;
    searching = true;
    search().catch((e) => console.warn(`[fortaleza] ${e}`)).finally(() => { searching = false; });
    return;
  }
  const near = players.map((player) => ({ player, far: Math.hypot(player.location.x - site.x, player.location.z - site.z) }));
  if (!site.built) {
    if (!building && near.some(({ far }) => far < RAISE_AT)) build();
    return;
  }
  const people = near.filter(({ player, far }) => far < 200 && player.getGameMode() !== GameMode.Spectator)
    .map(({ player }) => { const l = player.location; return { player, local: { x: l.x - site.x - 0.5, y: l.y - site.y, z: l.z - site.z - 0.5 } }; });
  if (!people.length) { awake.clear(); missing.clear(); next = undefined; return; }
  const dimension = overworld();
  openVortex(dimension);
  keepMarshal(dimension);
  garrison(dimension, people);
  unstick(dimension);
  if (people.some(({ local }) => outside(local) < FORGET)) reinforce(dimension, people); else dismiss();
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
  for (const name of ["search", "build"]) attempt(() => { if (world.tickingAreaManager.hasTickingArea(AREA + name)) world.tickingAreaManager.removeTickingArea(AREA + name); });
  attempt(() => { for (const e of overworld().getEntities({ tags: [GUARD] })) attempt(() => recall(e)); });
  attempt(() => { for (const e of overworld().getEntities({ type: VORTEX })) attempt(() => recall(e)); });
  attempt(() => { for (const e of overworld().getEntities({ type: MARSHAL })) attempt(() => recall(e)); });
});

// ───────── Prueba ─────────
/** Se van la guarnicion, el vortice y el jefe; luego vuelven solos los que no hayan muerto. */
function empty() {
  laid.clear();
  for (const mob of guards.values()) attempt(() => mob.remove());
  dismiss();
  next = undefined;
  attempt(() => vortex?.remove());
  attempt(() => marshal?.remove());
  vortex = marshal = undefined;
  guards.clear(); missing.clear(); awake.clear();
}

/** La vuelve a construir donde esta, con lo que se haya anadido despues. Lo que hubiera dentro se pierde; el progreso, no. */
async function rebuild(player) {
  player.sendMessage(t("udaw.fortress.raising"));
  empty();
  save({ ...site, built: false });
  const done = await build();
  if (player.isValid) player.sendMessage(t(done ? "udaw.fortress.raised" : "udaw.fortress.failed"));
}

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
  hunt++;                                      // si se estaba buscando sitio, ya no hace falta
  empty();
  ZONES.forEach((_, zone) => world.setDynamicProperty(DEAD + zone, 0));
  world.setDynamicProperty(SEALED, false);
  save(at);
  const done = await build();
  if (player.isValid) player.sendMessage(t(done ? "udaw.fortress.raised" : "udaw.fortress.failed"));
}

function tell(player) {
  if (!read()) {
    player.sendMessage(t("udaw.fortress.searching"));
    return player.sendMessage(t("udaw.fortress.progress", `${progress.seen}`, `${progress.unloaded}`));
  }
  const far = Math.round(Math.hypot(player.location.x - site.x, player.location.z - site.z));
  player.sendMessage(t("udaw.fortress.where", `${site.x} ${site.y} ${site.z}`, `${far}`));
}

try {
  system.afterEvents.scriptEventReceive.subscribe((ev) => {
    if (ev.id !== "udaw:fortress" || ev.sourceEntity?.typeId !== "minecraft:player") return;
    const player = /** @type {import("@minecraft/server").Player} */ (ev.sourceEntity);
    const order = ev.message.trim(), again = order === "rebuild" && read()?.built;
    if (order !== "here" && !again) return tell(player);
    if (player.dimension.id !== "minecraft:overworld") return player.sendMessage(t("udaw.fortress.elsewhere"));
    if (building) return player.sendMessage(t("udaw.fortress.busy"));
    (again ? rebuild(player) : here(player)).catch((e) => player.sendMessage(`[fortaleza] ${e}`));
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to scriptEventReceive: ${error}`);
}
