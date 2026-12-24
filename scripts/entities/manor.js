/* La mansion del noble.
 *
 * La casa la pone la generacion del mundo con una entidad invisible (udaw:manor) en
 * el vestibulo. Al acercarse un jugador, este script mira hacia donde quedo girada,
 * construye el sotano debajo y deja la carta en el estudio. Despues va sacando a los
 * guardias sala por sala, una sola vez. Ademas hace de spawner, como el del campamento:
 * mientras el golem del sotano siga en pie, llegan refuerzos a la sala donde haya jugadores.
 * Al caer el golem se acaban los refuerzos y la reja se puede abrir con la llave.
 *
 * Las posiciones son respecto a la marca, con la fachada hacia +z; las que dependen
 * de la construccion las escribe tools/build-manor.py en manor_data.js.
 *
 * Para probarla en un terreno despejado: /scriptevent udaw:manor */

import { world, system, ItemStack, GameMode, Difficulty } from "@minecraft/server";
import { t, tr } from "../i18n.js";
import { isPassable } from "../siege.js";
import { dress } from "./fallen_soldiers.js";
import { MANOR } from "./manor_data.js";

const MARKER = "udaw:manor";
const KEY = "udaw:manor_key";
const GUARD = "udaw_manor_guard";
const HOUSE = "udaw:manor";
const CELLAR = "udaw:manor_cellar";
const READY = "udaw:manor_ready";
const OPEN = "udaw:manor_open";
const DEAD = "udaw:manor_dead";         // un bit por enemigo
const SLOT = "udaw:manor_slot";         // "marca|numero" en cada enemigo

const WAKE = 56;                        // a esta distancia se prepara la casa
const LEAVE = 72;                       // sin nadie tan cerca, los que faltan vuelven a su sala
const SCAN = 20;
const TURNS = ["None", "Rotate90", "Rotate180", "Rotate270"];
const FRONTS = [[0, 1], [-1, 0], [0, -1], [1, 0]];

const SOLDIER = "udaw:zombie_soldier", COMMON = "udaw:zombiecomun", GOLEM = "udaw:zombie_golem";
/* Cada sala se llena la primera vez que un jugador entra en su zona.
 * zone: [x0, x1, y0, y1, z0, z1]. mobs: [tipo, x, y, z, arma del soldado]. El orden importa:
 * el numero de cada enemigo se guarda en el mundo, asi que los nuevos van al final. */
const ROOMS = [
  { zone: [-30, 34, -2, 30, -20, 40], mobs: [[SOLDIER, -4, 0, 19, 2], [SOLDIER, 4, 0, 20, 0], [SOLDIER, 10, 0, 12, 1]] },
  { zone: [-10, 16, -2, 30, -6, 11], mobs: [[COMMON, -7, 0, 2], [COMMON, -7, 0, -4], [SOLDIER, -1, 0, -1, 0], [SOLDIER, 7, 0, -1, 2]] },
  { zone: [-10, 10, 2, 12, -6, 7], mobs: [[SOLDIER, -6, 6, 2, 1], [COMMON, 5, 6, -3]] },
  { zone: [10, 16, 5, 20, -2, 4], mobs: [[SOLDIER, 14, 13, 2, 1]] },
  { zone: [-10, 16, -8, -3, -6, 4], mobs: [[GOLEM, 1, -7, -1]] }
];
// ───────── Refuerzos ─────────
const EXTRA = "udaw_manor_extra";
const EVERY = [200, 360];               // de 10 a 18 s entre uno y otro
const CROWD = 5;                        // refuerzos vivos a la vez...
const PER_PLAYER = 2;                   // ...y cuantos mas por cada jugador de mas
const KEEP_OFF = 5;                     // nunca salen tan cerca de alguien
const LOOKOUT = 9;                      // a menos de esto, solo a su espalda
/** Por donde salen, en el mismo orden que ROOMS. */
const DOORS = [
  [[-13, 0, 15], [18, 0, 16], [-4, 0, 19], [10, 0, 12]],
  [[-7, 0, 2], [-7, 0, -4], [7, 0, -1], [-1, 0, 5]],
  [[-6, 6, 2], [5, 6, -3], [0, 6, 5]],
  [[14, 13, 2], [7, 0, -1], [7, 0, 2]],   // arriba no cabe casi nadie: suben por la escalera
  [[7, -7, 1], [-3, -7, -1], [1, -7, -1]]
];
const RELIEF = [[SOLDIER, 50], [COMMON, 30], ["udaw:zombie_lance", 10], ["udaw:zombie_shovel", 10]];
const SLOTS = ROOMS.flatMap((room, r) => room.mobs.map((mob) => ({ room: r, mob })));

const HEART = SLOTS.findIndex((s) => s.mob[0] === GOLEM);

const manors = new Map();               // id de la marca -> { entity, turn, origin, locked, filled, tries, next }
const attempt = (fn) => { try { return fn(); } catch { return undefined; } };
const cell = (l) => `${l.x},${l.y},${l.z}`;

// ───────── Coordenadas ─────────
const spin = ([x, z], turn) => { for (let i = 0; i < turn; i++) [x, z] = [-z, x]; return [x, z]; };
const toWorld = (m, [x, y, z]) => { const [a, b] = spin([x, z], m.turn); return { x: m.origin.x + a, y: m.origin.y + y, z: m.origin.z + b }; };
const toLocal = (m, l) => { const [x, z] = spin([l.x - m.origin.x - 0.5, l.z - m.origin.z - 0.5], (4 - m.turn) % 4); return { x, y: l.y - m.origin.y, z }; };
const inside = ([x0, x1, y0, y1, z0, z1], l) => l.x >= x0 && l.x <= x1 && l.y >= y0 && l.y <= y1 && l.z >= z0 && l.z <= z1;
/** Esquina minima y tamaño de una caja local ya girada. */
function footprint(m, min, size) {
  const a = toWorld(m, min), b = toWorld(m, min.map((v, i) => v + size[i] - 1));
  return { min: { x: Math.min(a.x, b.x), y: a.y, z: Math.min(a.z, b.z) }, max: { x: Math.max(a.x, b.x), y: b.y, z: Math.max(a.z, b.z) } };
}
const loaded = (dimension, { min, max }) => {
  for (let x = min.x; ; x = Math.min(x + 16, max.x)) {
    for (let z = min.z; ; z = Math.min(z + 16, max.z)) {
      if (!attempt(() => dimension.getBlock({ x, y: min.y, z }))) return false;
      if (z === max.z) break;
    }
    if (x === max.x) break;
  }
  return true;
};

/** Busca las dos piedras que hay bajo la alfombra: el centro y hacia donde mira la fachada. */
function locate(entity) {
  const { dimension, location: l } = entity;
  const x = Math.floor(l.x), z = Math.floor(l.z);
  for (const y of [-1, -2, 0].map((d) => Math.floor(l.y + 0.1) + d)) {
    if (attempt(() => dimension.getBlock({ x, y, z })?.typeId) !== "minecraft:crying_obsidian") continue;
    const turn = FRONTS.findIndex(([a, b]) => attempt(() => dimension.getBlock({ x: x + a, y, z: z + b })?.typeId) === "minecraft:chiseled_polished_blackstone");
    if (turn >= 0) return { turn, origin: { x, y: y + 1, z } };
  }
  return undefined;
}

// ───────── Preparar la casa ─────────
/** Las rejas, cristales y vallas de una estructura no se unen solos a sus vecinos. */
function join(dimension, at) {
  const block = dimension.getBlock(at);
  if (!block) return;
  let next = block.permutation;
  const states = next.getAllStates();
  for (const [side, neighbour] of [["north", block.north()], ["south", block.south()], ["east", block.east()], ["west", block.west()]]) {
    const state = `minecraft:connection_${side}`;
    if (!(state in states)) return;
    next = next.withState(state, !!neighbour && (neighbour.typeId === block.typeId || !isPassable(neighbour)));
  }
  block.setPermutation(next);
}

/** Coloca el sotano. Si el juego gira al reves de lo esperado, el pedestal no aparece y se repite. */
function digCellar(m, dimension) {
  const { min } = footprint(m, MANOR.cellarMin, MANOR.cellarSize);
  for (const turn of m.turn % 2 ? [m.turn, 4 - m.turn] : [m.turn]) {
    world.structureManager.place(CELLAR, dimension, min, { rotation: TURNS[turn], includeEntities: false });
    if (dimension.getBlock(toWorld(m, MANOR.pedestal))?.typeId === "minecraft:gold_block") return true;
  }
  console.warn("[mansion] El sotano no quedo en su sitio.");
  return false;
}

function letter() {
  const item = new ItemStack("minecraft:writable_book", 1);
  const book = item.getComponent("minecraft:book");
  const page = (a, b) => ({ rawtext: [tr(`udaw.manor.letter_${a}`), { text: "\n\n" }, tr(`udaw.manor.letter_${b}`)] });
  book.setContents([page(1, 2), page(3, 4), page(5, 6)]);
  book.signBook("MDLXXXVIII", "Valcourt");
  return item;
}

function prepare(m) {
  const { entity } = m, { dimension } = entity;
  if (!loaded(dimension, footprint(m, MANOR.houseMin, MANOR.houseSize))) return false;
  if (!digCellar(m, dimension)) { m.broken = true; return false; }
  entity.setDynamicProperty(READY, true);
  for (const at of [...MANOR.connected, ...MANOR.bars]) attempt(() => join(dimension, toWorld(m, at)));
  attempt(() => dimension.getBlock(toWorld(m, MANOR.study)).getComponent("minecraft:inventory").container.addItem(letter()));
  return true;
}

// ───────── Enemigos ─────────
/** Los que ya andan por ahi, para no repetirlos tras volver a entrar al mundo. */
function present(m) {
  const mine = new Set();
  for (const e of m.entity.dimension.getEntities({ tags: [GUARD] })) {
    if (e.typeId.includes("corpse")) continue;   // el cadaver puede heredar la etiqueta
    const [id, slot] = String(e.getDynamicProperty(SLOT) ?? "").split("|");
    if (id === m.id) mine.add(Number(slot));
  }
  return mine;
}

function fill(m, room) {
  const { entity } = m, { dimension } = entity;
  const dead = entity.getDynamicProperty(DEAD) ?? 0, here = present(m);
  SLOTS.forEach((slot, i) => {
    if (slot.room !== room || dead & (1 << i) || here.has(i)) return;
    attempt(() => {
      const [type, x, y, z, kind] = slot.mob, at = toWorld(m, [x, y, z]);
      const mob = dimension.spawnEntity(type, { x: at.x + 0.5, y: at.y, z: at.z + 0.5 });
      mob.addTag(GUARD);
      mob.setDynamicProperty(SLOT, `${m.id}|${i}`);
      if (type === SOLDIER) dress(mob, { kind, day: Math.max(0, world.getDay() - 3 - Math.floor(Math.random() * 5)) });
      const [fx, fz] = spin([0, 1], m.turn);
      mob.setRotation({ x: 0, y: Math.atan2(-fx, fz) * 180 / Math.PI });
      watched.set(mob.id, [m.id, i]);
    });
  });
}

const pick = (list) => { let n = Math.random() * list.reduce((a, [, w]) => a + w, 0); return (list.find(([, w]) => (n -= w) < 0) ?? list[0])[0]; };
const between = ([a, b]) => a + Math.random() * (b - a);
const calm = (m) => !!((m.entity.getDynamicProperty(DEAD) ?? 0) & (1 << HEART)) || !!m.entity.getDynamicProperty(OPEN);

/** Un refuerzo en la sala del jugador, lejos de todos y fuera de su vista. */
function reinforce(m, people) {
  const now = system.currentTick;
  m.next ??= now + EVERY[1];
  if (now < m.next || calm(m)) return;
  m.next = now + between(EVERY) * (world.getDifficulty() === Difficulty.Easy ? 1.6 : 1);
  const { dimension, location } = m.entity;
  const alive = dimension.getEntities({ tags: [EXTRA], location, maxDistance: LEAVE }).filter((e) => !e.typeId.includes("corpse"));
  if (alive.length >= CROWD + PER_PLAYER * (people.length - 1)) return;
  const { local } = people[Math.floor(Math.random() * people.length)];
  const room = ROOMS.findLastIndex((r) => inside(r.zone, local));
  if (room < 0) return;
  const spots = DOORS[room].map((d) => toWorld(m, d)).filter((at) => {
    const block = attempt(() => dimension.getBlock(at));
    if (!block || !isPassable(block) || !isPassable(block.above()) || isPassable(block.below())) return false;
    return people.every(({ player }) => {
      const l = player.location, v = player.getViewDirection();
      const x = at.x + 0.5 - l.x, y = at.y - l.y, z = at.z + 0.5 - l.z, d = Math.hypot(x, y, z);
      return d >= KEEP_OFF && (d >= LOOKOUT || (x * v.x + z * v.z) / d < 0.2);
    });
  });
  if (!spots.length) return;
  const at = spots[Math.floor(Math.random() * spots.length)], feet = { x: at.x + 0.5, y: at.y, z: at.z + 0.5 };
  const type = pick(RELIEF), mob = dimension.spawnEntity(type, feet);
  mob.addTag(GUARD);
  mob.addTag(EXTRA);
  if (type === SOLDIER) dress(mob);
  attempt(() => { for (let i = 0; i < 8; i++) dimension.spawnParticle("minecraft:basic_smoke_particle", { x: feet.x + Math.random() - 0.5, y: feet.y + Math.random() * 1.8, z: feet.z + Math.random() - 0.5 }); });
}

const watched = new Map();              // id del enemigo -> [marca, numero]
function recall(entity) {
  if (!entity.hasTag(GUARD)) return;
  const [id, slot] = String(entity.getDynamicProperty(SLOT) ?? "").split("|");
  if (slot !== undefined) watched.set(entity.id, [id, Number(slot)]);
}

// ───────── Cada segundo ─────────
function step(m) {
  const { entity } = m;
  const players = entity.dimension.getPlayers({ location: entity.location, maxDistance: LEAVE });
  if (!players.length) {
    if (m.filled.size) attempt(() => { for (const e of entity.dimension.getEntities({ tags: [EXTRA], location: entity.location, maxDistance: LEAVE })) e.remove(); });
    m.filled.clear();
    m.next = undefined;
    return;
  }
  if (m.broken) return;
  if (!m.origin) {
    if (m.tries++ > 30) return;
    Object.assign(m, locate(entity));
    if (!m.origin) return;
    m.locked = new Set([...MANOR.bars, MANOR.vault].map((at) => cell(toWorld(m, at))));
  }
  if (!entity.getDynamicProperty(READY)) {
    if (!players.some((p) => Math.hypot(p.location.x - m.origin.x, p.location.z - m.origin.z) < WAKE)) return;
    if (!prepare(m)) return;
  }
  if (world.getDifficulty() === Difficulty.Peaceful) return;
  const people = [];
  for (const player of players) {
    if (player.getGameMode() === GameMode.Spectator) continue;
    const l = toLocal(m, player.location);
    if (inside(ROOMS[0].zone, l) || inside(ROOMS[4].zone, l)) people.push({ player, local: l });
    ROOMS.forEach((room, r) => { if (!m.filled.has(r) && inside(room.zone, l)) { m.filled.add(r); fill(m, r); } });
  }
  if (people.length) reinforce(m, people);
}

system.runInterval(() => {
  attempt(() => {
    for (const entity of world.getDimension("overworld").getEntities({ type: MARKER })) {
      if (!manors.has(entity.id)) manors.set(entity.id, { id: entity.id, entity, filled: new Set(), tries: 0 });
      else manors.get(entity.id).entity = entity;
    }
  });
  for (const [id, m] of manors) {
    if (!m.entity.isValid) { manors.delete(id); continue; }
    try { step(m); } catch (e) { console.warn(`[mansion] ${e}`); }
  }
}, SCAN);

// ───────── La camara ─────────
const vaultAt = (block) => {
  if (block.typeId !== "minecraft:iron_bars" && block.typeId !== "minecraft:chest") return undefined;
  const at = cell(block.location);
  for (const m of manors.values()) {
    if (m.locked?.has(at) && m.entity.isValid && m.entity.dimension.id === block.dimension.id && !m.entity.getDynamicProperty(OPEN)) return m;
  }
  return undefined;
};

function unlock(m, player) {
  if (m.entity.getDynamicProperty(OPEN)) return;
  const slot = player.getComponent("minecraft:equippable").getEquipmentSlot("Mainhand");
  if (slot.getItem()?.typeId !== KEY) return;
  if (present(m).has(HEART)) return refuse(player, "udaw.manor.guarded");
  if (player.getGameMode() !== GameMode.Creative) slot.setItem(undefined);
  m.entity.setDynamicProperty(OPEN, true);
  const { dimension } = m.entity;
  for (const at of MANOR.bars) attempt(() => { const b = dimension.getBlock(toWorld(m, at)); if (b.typeId === "minecraft:iron_bars") b.setType("minecraft:air"); });
  attempt(() => dimension.playSound("open.iron_door", player.location, { volume: 1, pitch: 0.7 }));
  player.onScreenDisplay.setActionBar(t("udaw.manor.opened"));
}

function refuse(player, key = "udaw.manor.locked") {
  attempt(() => player.onScreenDisplay.setActionBar(t(key)));
  attempt(() => player.playSound("open.iron_trapdoor", { volume: 0.4, pitch: 0.6 }));
}

try {
  world.beforeEvents.playerInteractWithBlock.subscribe((ev) => {
    const m = vaultAt(ev.block);
    if (!m) return;
    ev.cancel = true;
    if (!ev.isFirstEvent) return;
    const { player } = ev, key = ev.itemStack?.typeId === KEY;
    system.run(() => { if (key) attempt(() => unlock(m, player)); else refuse(player); });
  });
  world.beforeEvents.playerBreakBlock.subscribe((ev) => {
    if (!vaultAt(ev.block) || ev.player.getGameMode() === GameMode.Creative) return;
    ev.cancel = true;
    const { player } = ev;
    system.run(() => refuse(player));
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to manor block events: ${error}`);
}

try {
  world.afterEvents.entityLoad.subscribe((ev) => { attempt(() => recall(ev.entity)); });
  world.afterEvents.entityDie.subscribe((ev) => {
    const slot = watched.get(ev.deadEntity.id);
    if (!slot) return;
    watched.delete(ev.deadEntity.id);
    attempt(() => {
      const marker = manors.get(slot[0])?.entity ?? world.getEntity(slot[0]);
      marker.setDynamicProperty(DEAD, (marker.getDynamicProperty(DEAD) ?? 0) | (1 << slot[1]));
      if (slot[1] !== HEART) return;
      for (const p of marker.dimension.getPlayers({ location: marker.location, maxDistance: LEAVE })) p.sendMessage(t("udaw.manor.silent"));
    });
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to manor entity events: ${error}`);
}
system.run(() => attempt(() => { for (const e of world.getDimension("overworld").getEntities({ tags: [GUARD] })) recall(e); }));

// ───────── Prueba ─────────
/** Planta la casa delante del jugador, con la entrada hacia el. */
function build(player) {
  const { dimension, location: l } = player, v = player.getViewDirection();
  const front = Math.abs(v.x) > Math.abs(v.z) ? [-Math.sign(v.x), 0] : [0, -Math.sign(v.z) || 1];
  const turn = FRONTS.findIndex(([a, b]) => a === front[0] && b === front[1]);
  const away = MANOR.houseMin[2] + MANOR.houseSize[2] + 4;
  const m = { turn, origin: { x: Math.floor(l.x) - front[0] * away, y: Math.floor(l.y + 0.1), z: Math.floor(l.z) - front[1] * away } };
  const area = footprint(m, MANOR.houseMin, MANOR.houseSize);
  if (dimension.id !== "minecraft:overworld" || !loaded(dimension, area)) return player.sendMessage(t("udaw.manor.no_room"));
  world.structureManager.place(HOUSE, dimension, area.min, { rotation: TURNS[turn] });
}

try {
  system.afterEvents.scriptEventReceive.subscribe((ev) => {
    if (ev.id !== "udaw:manor" || ev.sourceEntity?.typeId !== "minecraft:player") return;
    try { build(ev.sourceEntity); } catch (e) { console.warn(`[mansion] ${e}`); ev.sourceEntity.sendMessage(t("udaw.manor.no_room")); }
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to scriptEventReceive: ${error}`);
}
