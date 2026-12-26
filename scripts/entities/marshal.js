/* El Mariscal: el que manda en la fortaleza, ultimo jefe del Overworld.
 *
 * Es un hombre, sin magia: sable y escudo, despues pistola, y al final el estandarte y los
 * soldados que le quedan. Espera de pie bajo el vortice (lo pone fortress.js), habla con
 * quien llega y luego pelea. Tiene 24 ataques, 8 por fase, y cada uno avisa antes con un
 * destello, un sonido y, si hace falta, una marca en el suelo:
 *   w  blanco: se bloquea con el escudo
 *   g  verde:  no se bloquea, hay que salir
 *   a  ambar:  va a ras de suelo, hay que saltar
 *
 * Lo que dice esta en LINES; cada frase es una clave udaw.marshal.say.* de los .lang.
 * Todo lo que se ve (posturas, marcas, cortes) lo genera el RP con
 * tools/generate-marshal.mjs y tools/generate-marshal.py. MOVES y SHAPE tienen que ir en
 * el mismo orden que alli.
 *
 * Pruebas (con trucos):
 *   /scriptevent udaw:marshal            lo pone delante del jugador
 *   /scriptevent udaw:marshal siega      hace ese ataque (nombre de MOVES o numero, 1-24)
 *   /scriptevent udaw:marshal fase 2     pasa a esa fase */

import { world, system, EntityDamageCause, EquipmentSlot, GameMode, MolangVariableMap } from "@minecraft/server";
import { t } from "../i18n.js";
import { isPassable } from "../siege.js";
import { gunBlast, impactDust } from "../fx.js";
import { sealVortex, vortexAt } from "./fortress.js";

const BOSS = "udaw:marshal", FX = "udaw:marshal_fx";
const MUSIC = "udaw.white_limestone";              // BOBJT
const HOME = "udaw:home", ORDER = "udaw:order", MET = "udaw:met";      // en la propia entidad

// ───────── Ajustes ─────────
const PHASE_FLOOR = [0.65, 0.30, 0];                 // parte de la vida en la que acaba cada fase
const LAST_ORDER = 0.10;
const REST = [22, 17, 13];                           // respiro entre ataques, por fase
const SPEED = [0.185, 0.215, 0.215];                 // bloques por tick
const CROWD = 0.5;                                   // aguante extra por cada jugador de mas
const ARENA = 15, REACH = 26;                        // de lo que no sale el jefe, y hasta donde cuenta un jugador
const SNIPE = 28;                                    // desde mas lejos no se le hace nada
const WAKE = 13, ALONE = 700;                        // ticks sin nadie antes de volver a su sitio
const POSTURE = { max: 100, perCrowd: 30, perfect: 22, parry: 14, block: 5, down: 80 };
const PERFECT = 7, PARRY = 5;                        // ventanas, en ticks
const DOWN_BONUS = 1.5;

const MOVES = ["tajo", "uno", "estocada", "siega", "rompe", "empujon", "guardia", "carga",
  "remate", "compas", "disparo", "descarga", "reguero", "falsa", "granada", "humo",
  "lanzada", "molinete", "barrido", "vuelo", "bandera", "peloton", "marcha", "orden",
  "orden_lanza", "orden_barre", "orden_maza", "de_rodillas", "levantarse", "sin_guardia", "espera", "saludo"];
const SHAPE = { line: 0, fan120: 1, fan180: 2, donut: 3, disc: 4, wave: 5, blaze: 6, slash: 7, ball: 8, flag: 9, soldier: 10, grenade: 11 };
const TINT = { w: 0, g: 1, a: 2, solid: 3, soldier: 4, grenade: 5 };
const CUE = {
  w: { rgb: [1, 1, 1], sound: "mob.irongolem.repair", pitch: 1.7 },
  g: { rgb: [0.2, 0.95, 0.55], sound: "note.bell", pitch: 0.6 },
  a: { rgb: [1, 0.68, 0.15], sound: "item.trident.riptide_1", pitch: 1.25 }
};

// ───────── Utilidades ─────────
const bosses = new Map();                            // id -> estado
const attempt = (fn) => { try { return fn(); } catch { return undefined; } };
const ticks = (seconds) => Math.round(seconds * 20);
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const wrap = (a) => ((a + 180) % 360 + 360) % 360 - 180;
const yawTo = (a, b) => Math.atan2(a.x - b.x, b.z - a.z) * 180 / Math.PI;
const ahead = (yaw) => ({ x: -Math.sin(yaw * Math.PI / 180), z: Math.cos(yaw * Math.PI / 180) });
const plus = (o, yaw, far, side = 0, up = 0) => { const f = ahead(yaw); return { x: o.x + f.x * far + f.z * side, y: o.y + up, z: o.z + f.z * far - f.x * side }; };
/** Lo adelante y lo a un lado que queda un punto, mirando desde `o` hacia `yaw`. */
const seen = (o, yaw, l) => { const f = ahead(yaw), x = l.x - o.x, z = l.z - o.z; return { far: x * f.x + z * f.z, side: x * f.z - z * f.x }; };
const pick = (list) => list[Math.floor(Math.random() * list.length)];

// Zonas: funciones que dicen si un punto queda dentro (con la mitad del ancho de un jugador)
const inLine = (o, yaw, long, wide) => (l) => { const { far, side } = seen(o, yaw, l); return far > -0.4 && far < long + 0.3 && Math.abs(side) < wide / 2 + 0.3; };
const inFan = (o, yaw, r, half) => (l) => { const d = flat(o, l); return d < r + 0.3 && (d < 0.9 || Math.abs(wrap(yawTo(o, l) - yaw)) < half + 6); };
/** Lo que tiene cerca el jefe al embestir, sin salirse de la linea marcada. */
const inPath = (s, line) => (l) => flat(s.boss.location, l) < 1.8 && line(l);
const inDisc = (o, r, hole = 0) => (l) => { const d = flat(o, l); return d < r + 0.2 && d >= hole; };

const sound = (s, id, volume = 1.5, pitch = 1, at = s.boss.location) => attempt(() => s.boss.dimension.playSound(id, at, { volume, pitch }));
const fits = (p) => p.isValid && ![GameMode.Creative, GameMode.Spectator].includes(p.getGameMode());
const health = (boss) => boss.getComponent("minecraft:health");

/** Jugadores que estan en la pelea. */
function fighters(s) {
  return attempt(() => s.boss.dimension.getPlayers({ location: s.home, maxDistance: REACH + 6 })
    .filter((p) => flat(p.location, s.home) < REACH && Math.abs(p.location.y - s.home.y) < 14 && fits(p) && health(p)?.currentValue > 0)) ?? [];
}
/** A quien alcanzan los golpes: los jugadores y quien le haya pegado hace poco. */
function foes(s) {
  const now = system.currentTick, list = new Map(s.fighters.filter((p) => p.isValid).map((p) => [p.id, p]));
  for (const [id, g] of s.grudges) {
    if (!g.entity.isValid || now > g.until) s.grudges.delete(id);
    else if (!list.has(id) && (g.entity.typeId !== "minecraft:player" || fits(g.entity))) list.set(id, g.entity);
  }
  return [...list.values()];
}
const caption = (s, message) => { for (const p of s.fighters) attempt(() => p.onScreenDisplay.setActionBar(message)); };
/** Un aviso del combate: tapa un momento lo que este diciendo. */
const tell = (s, key) => { caption(s, t(key)); s.hint = system.currentTick + 36; };
const shake = (s, at, strength = 0.25, range = 16) => {
  for (const p of s.fighters) if (p.isValid && flat(p.location, at) < range) attempt(() => p.runCommand(`camerashake add @s ${strength} 0.2 positional`));
};

// ───────── Lo que dice ─────────
/** Cuantas frases hay de cada cosa: udaw.marshal.say.<cosa><n>, desde 1. */
const LINES = { intro: 4, again: 3, rush: 1, taunt1_: 3, taunt2_: 3, taunt3_: 3, hit: 3, kill: 3, guard: 2, broken: 2, far: 2, low: 1, crowd: 1,
  shield: 2, flag: 2, fire: 1, charge: 1, grenade: 2, powder: 1, smoke: 1, dare: 1, order: 1, spent: 1, end: 4 };
const VOICE = { talk: ["mob.pillager.idle", 0.8], shout: ["mob.pillager.celebrate", 0.78], pain: ["mob.pillager.hurt", 0.72] };
const BARK_EVERY = 170;                              // entre una frase suelta y otra

/** Lo dice como subtitulo durante `seconds`. */
function say(s, line, seconds = 3, voice = "talk") {
  const now = system.currentTick;
  s.speech = { until: now + ticks(seconds), message: { rawtext: [{ text: "\u00a76" }, { translate: `entity.${BOSS}.name` }, { text: "\u00a77: \u00a7f" }, { translate: `udaw.marshal.say.${line}` }] } };
  s.spoke = now;
  s.hint = 0;
  caption(s, s.speech.message);
  sound(s, VOICE[voice][0], 1.7, VOICE[voice][1]);
}
/** El texto de la barra se borra solo a los dos segundos: se repite mientras dure la frase. */
function speak(s) {
  const now = system.currentTick;
  if (!s.speech) return nameMusic(s, now);
  if (now >= s.speech.until) { s.speech = undefined; return; }
  if (now >= s.hint && (now - s.spoke) % 10 === 0) caption(s, s.speech.message);
}
/** El titulo del tema, a quien acaba de empezar a oirlo y cuando no tape nada. */
function nameMusic(s, now) {
  if (!s.untitled.size || now < s.hint) return;
  for (const p of s.fighters) if (s.untitled.has(p.id)) attempt(() => p.onScreenDisplay.setActionBar(t("udaw.marshal.music")));
  s.untitled.clear();
  s.spoke = now;                                     // que no lo pise una frase suelta
}
/** Una al azar de las de ese tipo, sin repetir la ultima. */
function oneOf(s, kind) {
  const count = LINES[kind], last = s.said[kind] ?? 0;
  let n = 1 + Math.floor(Math.random() * count);
  if (n === last && count > 1) n = n % count + 1;
  s.said[kind] = n;
  return kind + n;
}
/** Una frase suelta en plena pelea, si no acaba de hablar. */
function bark(s, kind, chance = 1, voice = "talk", every = BARK_EVERY) {
  if (s.mode !== "fight" || s.speech || system.currentTick - s.spoke < every || Math.random() > chance) return;
  say(s, oneOf(s, kind), 2.6, voice);
}
/** Lo que comenta de como va la pelea. */
function remark(s) {
  const now = system.currentTick, near = s.fighters.filter((p) => p.isValid);
  if (near.some((p) => flat(p.location, s.boss.location) < 13)) s.nearAt = now;
  if (near.length > 2 && !s.said.crowd) return bark(s, "crowd");
  if (now - s.nearAt > 120) { s.nearAt = now; return bark(s, "far"); }
  if (!s.said.low && near.some((p) => (health(p)?.currentValue ?? 20) <= 6)) return bark(s, "low");
  if (now - s.spoke > 340) bark(s, `taunt${s.phase}_`, 0.5);
}

// ───────── Lo que se ve ─────────
const setMove = (s, name) => attempt(() => s.boss.setProperty("udaw:move", name ? MOVES.indexOf(name) + 1 : 0));

/** Pone un efecto y lo quita a los `life` segundos (por defecto, cuando acaba). */
function show(s, shape, tint, at, yaw, { long = 1, wide = 1, time = 0.3, life = time + 0.3 } = {}) {
  return attempt(() => {
    const e = s.boss.dimension.spawnEntity(FX, at, { initialRotation: yaw });
    e.setRotation({ x: 0, y: yaw });
    e.setProperty("udaw:shape", SHAPE[shape]);
    e.setProperty("udaw:tint", TINT[tint]);
    e.setProperty("udaw:long", long);
    e.setProperty("udaw:wide", wide);
    e.setProperty("udaw:time", time);
    s.fx.set(e, system.currentTick + ticks(life));
    return e;
  });
}
const mark = (s, shape, tint, o, yaw, options) => show(s, shape, tint, { x: o.x, y: s.floor + 0.02, z: o.z }, yaw, options);
/** Una nube que tapa a quien este dentro. */
const smoke = (s, at) => attempt(() => { for (const up of [0.5, 1.5]) s.boss.dimension.spawnParticle("udaw:marshal_smoke", { x: at.x, y: s.floor + up, z: at.z }); });
/** El fogonazo de un arma y la bala, que se ve pasar. */
function shoot(s, muzzle, yaw, long, id = "flintlockshoot", volume = 2) {
  attempt(() => gunBlast(s.boss.dimension, muzzle, { ...ahead(yaw), y: 0 }));
  sound(s, id, volume, 0.95 + Math.random() * 0.1, muzzle);
  show(s, "ball", "w", muzzle, yaw, { long: 60, time: Math.max(0.05, long / 60), life: long / 60 + 0.05 });
}
const slash = (s, tint, roll, long, up = 1.2) => show(s, "slash", tint, plus(s.boss.location, s.yaw, 0.3, 0, up), s.yaw, { long, wide: roll, time: 0.28 });

/** El destello del arma. x: hacia la izquierda del jefe; z: hacia delante. */
function flash(s, colour, [x, y, z]) {
  const { rgb, sound: id, pitch } = CUE[colour];
  const at = plus(s.boss.location, s.yaw, z, x, y);
  attempt(() => {
    const vars = new MolangVariableMap();
    ["r", "g", "b"].forEach((c, i) => vars.setFloat(`variable.${c}`, rgb[i]));
    vars.setFloat("variable.size", 0.95);
    s.boss.dimension.spawnParticle("udaw:marshal_cue", at, vars);
  });
  sound(s, id, 1.6, pitch);
}

// ───────── Bloqueo ─────────
const slotOf = (p, slot) => attempt(() => p.getComponent("minecraft:equippable")?.getEquipmentSlot(slot));
const shieldOf = (p) => [EquipmentSlot.Offhand, EquipmentSlot.Mainhand].map((slot) => slotOf(p, slot)).find((s) => attempt(() => s?.typeId) === "minecraft:shield");
const guards = new Map();                            // jugador -> { up, since, broken, swing, before }
const guardOf = (p) => { let g = guards.get(p.id); if (!g) guards.set(p.id, g = { up: false, since: 0, broken: 0, swing: -99, before: -99 }); return g; };

function watchGuards(s) {
  for (const p of s.fighters) {
    if (!p.isValid) continue;
    const g = guardOf(p), up = p.isSneaking && !!shieldOf(p) && system.currentTick >= g.broken;
    if (up && !g.up) g.since = system.currentTick;
    g.up = up;
  }
}

/** "perfect", "parry", "block" o nada. El escudo cubre lo que se tiene delante. */
function guarding(s, p, from) {
  if (p.typeId !== "minecraft:player") return undefined;
  const g = guardOf(p), now = system.currentTick, v = p.getViewDirection(), l = p.location;
  const d = Math.hypot(from.x - l.x, from.z - l.z) || 1, flatView = Math.hypot(v.x, v.z) || 1;
  if (d > 0.6 && ((from.x - l.x) * v.x + (from.z - l.z) * v.z) / (d * flatView) < 0.15) return undefined;
  if (g.up) return now - g.since <= PERFECT ? "perfect" : "block";
  // Con sable o alabarda, un golpe a tiempo tambien desvia; darlos sin parar no vale
  const armed = /sable|halberd/.test(attempt(() => slotOf(p, EquipmentSlot.Mainhand)?.typeId) ?? "");
  return armed && now - g.swing <= PARRY && g.swing - g.before >= 20 ? "parry" : undefined;
}

function wearShield(p, amount) {
  attempt(() => {
    const slot = shieldOf(p), item = slot?.getItem(), durability = item?.getComponent("minecraft:durability");
    if (!durability) return;
    if (durability.damage + amount >= durability.maxDurability) { slot.setItem(undefined); p.dimension.playSound("random.break", p.location); return; }
    durability.damage += amount;
    slot.setItem(item);
  });
}

function addPosture(s, amount) {
  s.posture += amount;
  s.postureAt = system.currentTick;
  if (s.posture >= POSTURE.max + POSTURE.perCrowd * (s.crowd - 1)) s.broken = true;
}

// ───────── Golpear ─────────
const push = (e, from, out, up) => attempt(() => {
  const d = Math.hypot(e.location.x - from.x, e.location.z - from.z) || 1;
  e.applyKnockback({ x: (e.location.x - from.x) / d * out, z: (e.location.z - from.z) / d * out }, up);
});
const airborne = (s, e) => !e.isOnGround || e.location.y > s.floor + 0.6;
const level = (s, e) => Math.abs(e.location.y - s.floor) < 3.2;

/** Aplica un golpe ya decidido. Devuelve como se lo ha tomado. */
function land(s, e, colour, damage, { out = 0.7, up = 0.25, from = s.boss.location, breaks = false } = {}) {
  const guard = guarding(s, e, from);
  if (colour === "w" && guard) {
    if (guard === "parry") sound(s, "random.anvil_land", 0.6, 1.9, e.location);
    else { sound(s, "item.shield.block", 1.2, guard === "perfect" ? 1.35 : 0.95, e.location); wearShield(e, Math.ceil(damage / 2)); }
    if (guard === "perfect") { sound(s, "random.anvil_land", 0.5, 2, e.location); bark(s, "guard", 0.4); }
    if (guard === "block") push(e, from, out * 0.6, 0.1);
    addPosture(s, POSTURE[guard]);
    return guard;
  }
  const shielded = e.typeId === "minecraft:player" && guardOf(e).up;
  if (breaks && guard && shielded) {
    const g = guardOf(e);
    g.broken = system.currentTick + 100;
    g.up = false;
    for (const id of ["shield", "minecraft:shield"]) attempt(() => e.startItemCooldown(id, 100));
    wearShield(e, 20);
    sound(s, "random.break", 1.2, 0.7, e.location);
    damage *= 0.55;                                  // el golpe se lo lleva casi todo el escudo
  }
  // Sin atacante, el juego no deja que el escudo pare lo que no se puede parar
  attempt(() => e.applyDamage(damage, { cause: EntityDamageCause.entityAttack, ...(shielded ? {} : { damagingEntity: s.boss }) }));
  push(e, from, out, up);
  if (e.typeId === "minecraft:player") bark(s, "hit", 0.35);
  return "hit";
}

/** Golpea a todos los que esten en la zona. Los de ambar dejan un margen de 3 ticks para el salto. */
function strike(s, colour, zone, damage, options = {}) {
  const inside = (e) => e.isValid && level(s, e) && zone(e.location);
  if (colour !== "a") {
    for (const e of foes(s).filter(inside)) { const how = land(s, e, colour, damage, options); options.after?.(e, how); }
    return;
  }
  const safe = new Set();
  const look = () => { for (const e of foes(s)) if (e.isValid && airborne(s, e)) safe.add(e.id); };
  look();
  later(s, 1, look);
  later(s, 2, () => { look(); for (const e of foes(s)) if (inside(e) && !safe.has(e.id)) land(s, e, "a", damage, options); });
}

/** Algo que se mueve y golpea una vez a cada uno mientras dure. `zone(i)` da la zona del tick i, o nada para acabar. */
function sweep(s, colour, count, zone, damage, options = {}) {
  const hit = new Set();
  for (let i = 0; i < count; i++) later(s, i, () => {
    const where = zone(i);
    if (!where) return;
    for (const e of foes(s)) {
      if (hit.has(e.id) || !e.isValid || !level(s, e) || !where(e.location) || (colour === "a" && airborne(s, e))) continue;
      hit.add(e.id);
      land(s, e, colour, damage, options);
    }
  });
}

function slam(s, at, size = 1) {
  sound(s, size > 1 ? "mace.heavy_smash_ground" : "mace.smash_ground", 1.6, 0.85, at);
  for (let i = 0; i < 3 * size; i++) impactDust(s.boss.dimension, { x: at.x + (Math.random() - 0.5) * 2 * size, y: s.floor + 0.2, z: at.z + (Math.random() - 0.5) * 2 * size });
  shake(s, at, 0.2 + size * 0.1);
}

// ───────── Tiempo y movimiento ─────────
const later = (s, wait, fn) => s.queue.push({ at: system.currentTick + wait, fn });
/** A los `seconds` de empezar el ataque. */
const at = (s, seconds, fn) => s.queue.push({ at: s.began + ticks(seconds), fn });

function face(s, yaw, most = 360) {
  s.yaw = wrap(s.yaw + Math.max(-most, Math.min(most, wrap(yaw - s.yaw))));
  attempt(() => s.boss.setRotation({ x: 0, y: s.yaw }));
}

/** Cuanto se puede avanzar en linea recta sin dar con nada ni salirse de la azotea. */
function reach(s, o, yaw, long) {
  for (let d = 0.8; d <= long; d += 0.5) {
    const l = plus(o, yaw, d);
    if (Math.max(Math.abs(l.x - s.home.x), Math.abs(l.z - s.home.z)) > ARENA) return { long: d - 0.8, wall: false };
    for (const up of [0.5, 1.5]) {
      const block = attempt(() => s.boss.dimension.getBlock({ x: l.x, y: o.y + up, z: l.z }));
      if (block && !isPassable(block)) return { long: Math.max(0, d - 0.8), wall: true };
    }
  }
  return { long, wall: false };
}

/** Avanza `long` bloques entre dos momentos del ataque. Se para ante su objetivo, salvo que `through`. */
function lunge(s, from, to, long, through = false) {
  at(s, from, () => {
    const way = s.yaw, count = Math.max(1, ticks(to - from));
    const real = long < 0 ? -reach(s, s.boss.location, way + 180, -long).long : reach(s, s.boss.location, way, long).long;
    s.drive = { ...ahead(way), speed: real / count, until: system.currentTick + count, stop: !through && long > 0 };
  });
}

function drive(s, x, z) {
  const v = s.boss.getVelocity();
  s.boss.applyImpulse({ x: x - v.x, y: 0, z: z - v.z });
}

/** Corta lo que este haciendo: sus golpes pendientes y sus marcas. */
function interrupt(s) {
  s.round++;                                         // lo que quedara de este tick ya no se hace
  s.queue.length = 0;
  s.drive = undefined;
  s.parry = 0;
  for (const e of s.fx.keys()) attempt(() => e.remove());
  s.fx.clear();
  s.fetch = undefined;
  attempt(() => s.boss.setProperty("udaw:armed", true));
}

/** Se queda sin guardia: el momento de pegarle. */
function fallOpen(s, time) {
  interrupt(s);
  setMove(s, "sin_guardia");
  s.down = s.until = system.currentTick + time;
  s.posture = 0;
  s.rest = s.until + 14;
}

// ───────── Los 24 ataques ─────────
// min/max: distancia a la que lo usa; w: peso; cd: segundos; dur: lo que dura; rest: respiro propio (ticks)
/** Un golpe en abanico de los que se bloquean. */
function cut(s, when, { r, half = 60, damage, roll, colour = "w", ...options }) {
  at(s, when - 0.08, () => { slash(s, colour, roll, r * 0.95); sound(s, "item.trident.throw", 1.2, 0.75); });
  at(s, when, () => strike(s, colour, inFan(s.boss.location, s.yaw, r, half), damage, options));
}
/** Sigue girando hacia su objetivo hasta ese momento. */
const aim = (s, until) => { s.aim = s.began + ticks(until); };

const ATTACKS = {
  // ── I. El sable y el escudo ──
  tajo: { phase: 1, min: 0, max: 4, w: 4, cd: 1.5, dur: 1.6, cue: [["w", 0.35, [-0.2, 2.8, -0.5]]],
    run(s) { aim(s, 0.6); lunge(s, 0.72, 0.9, 0.7); cut(s, 0.85, { r: 3.6, damage: 10, roll: 55 }); } },
  uno: { phase: 1, min: 0, max: 4.5, w: 4, cd: 5, dur: 3.3, cue: [["w", 0.35, [-0.2, 2.8, -0.6]], ["w", 1.0, [-2.1, 1.5, -0.4]], ["w", 2.1, [-0.3, 1.4, -1.2]]],
    run(s) {
      aim(s, 2.35);
      lunge(s, 0.7, 0.86, 0.7); lunge(s, 1.33, 1.5, 0.8); lunge(s, 2.55, 2.75, 1);
      cut(s, 0.85, { r: 3.6, damage: 8, roll: 55 });
      cut(s, 1.45, { r: 3.7, damage: 8, roll: 0 });
      cut(s, 2.7, { r: 3.8, damage: 13, roll: 90, out: 1.2 });
    } },
  estocada: { phase: 1, min: 3, max: 8, w: 4, cd: 5, dur: 1.8, cue: [["w", 0.4, [1.1, 1.1, 1.4]]],
    run(s) {
      const o = s.boss.location, { long } = reach(s, o, s.yaw, 6.6);
      mark(s, "line", "w", o, s.yaw, { long, wide: 1.2, time: 0.78 });
      lunge(s, 0.78, 0.98, Math.min(3.6, long));
      at(s, 0.82, () => sound(s, "item.trident.throw", 1.4, 1));
      at(s, 0.9, () => strike(s, "w", inLine(o, s.yaw, long, 1.2), 12, { out: 1.3 }));
    } },
  siega: { phase: 1, min: 0, max: 4.6, w: 3, cd: 6, dur: 1.9, cue: [["a", 0.35, [-1.7, 1, -1]]],
    run(s) {
      const o = s.boss.location;
      mark(s, "fan180", "a", o, s.yaw, { long: 4.6, time: 0.95 });
      at(s, 0.88, () => { slash(s, "a", 0, 4.5, 0.35); sound(s, "item.trident.throw", 1.4, 0.7); });
      at(s, 0.94, () => strike(s, "a", inFan(o, s.yaw, 4.6, 90), 10, { up: 0.35 }));
    } },
  rompe: { phase: 1, min: 0, max: 4.5, w: 2, cd: 9, dur: 2.4, rest: 28, cue: [["g", 0.5, [-0.3, 1.6, -1.3]]],
    when: (s) => (guardOf(s.target).up ? 3.5 : 1),
    run(s) {
      const o = s.boss.location;
      mark(s, "line", "g", o, s.yaw, { long: 4.4, wide: 2, time: 1.32 });
      lunge(s, 1.2, 1.38, 0.8);
      at(s, 1.3, () => slash(s, "g", 90, 3.6));
      at(s, 1.38, () => { slam(s, plus(o, s.yaw, 3), 2); strike(s, "g", inLine(o, s.yaw, 4.4, 2), 16, { breaks: true, out: 1.2, up: 0.4 }); });
    } },
  empujon: { phase: 1, min: 0, max: 2, w: 3, cd: 6, dur: 1, rest: 10, cue: [["w", 0.12, [0.6, 2.2, 0]]],
    run(s) {
      const o = s.boss.location;
      aim(s, 0.3);
      mark(s, "fan120", "w", o, s.yaw, { long: 2.2, time: 0.5 });
      at(s, 0.54, () => { sound(s, "item.shield.block", 1.6, 0.7); strike(s, "w", inFan(o, s.yaw, 2.2, 60), 5, { out: 2.4, up: 0.4 }); });
    } },
  guardia: { phase: 1, min: 1, max: 14, w: 1.6, cd: 14, dur: 2.7, rest: 12, cue: [],
    when: (s) => (system.currentTick - s.shot < 100 ? 3 : 1),
    run(s) {
      aim(s, 2.4);
      at(s, 0.3, () => { sound(s, "armor.equip_iron", 1.6, 0.8); bark(s, "dare", 0.5); s.parry = s.began + ticks(2.4); });
    } },
  carga: { phase: 1, min: 5.5, max: 30, w: 4, cd: 8, dur: 2.1, cue: [["g", 0.4, [-0.2, 2, 0.5]]],
    when: (s) => (system.currentTick - s.shot < 100 ? 2 : 1),
    run(s) {
      const o = s.boss.location, { long, wall } = reach(s, o, s.yaw, 11);
      mark(s, "line", "g", o, s.yaw, { long: long + 0.8, wide: 1.7, time: 0.95 });
      at(s, 0.95, () => sound(s, "mob.pillager.celebrate", 1.8, 0.7));
      lunge(s, 0.95, 0.95 + long / 18, long, true);
      at(s, 0.95, () => sweep(s, "g", ticks(long / 18) + 2, () => inPath(s, inLine(o, s.yaw, long + 0.8, 1.7)), 13, { out: 1.8, up: 0.45 }));
      if (wall) at(s, 1.02 + long / 18, () => { slam(s, s.boss.location, 2); tell(s, "udaw.marshal.crashed"); fallOpen(s, 64); });
    } },

  // ── II. El sable y la pistola ──
  remate: { phase: 2, min: 0, max: 5, w: 4, cd: 4, dur: 2.3, cue: [["w", 0.3, [-0.1, 2.9, -0.3]], ["w", 1.16, [0.35, 1.5, 1.3]]],
    run(s) {
      aim(s, 1.2);
      lunge(s, 0.62, 0.8, 0.8);
      cut(s, 0.76, { r: 3.8, damage: 8, roll: 50, out: 1.1 });
      at(s, 1.2, () => {
        const o = s.boss.location, yaw = s.yaw, { long } = reach(s, o, yaw, 12);
        mark(s, "line", "w", o, yaw, { long, wide: 1.1, time: 0.42 });
        at(s, 1.62, () => { shoot(s, plus(o, yaw, 1.1, 0.35, 1.45), yaw, long); strike(s, "w", inLine(o, yaw, long, 1.1), 11, { out: 1.2 }); });
      });
    } },
  compas: { phase: 2, min: 0, max: 5.5, w: 4, cd: 8, dur: 3.6, rest: 22,
    cue: [["w", 0.25, [-0.1, 2.9, -0.3]], ["w", 0.76, [0.2, 2.9, -0.4]], ["w", 1.26, [-0.1, 2.9, -0.3]], ["w", 1.76, [0.2, 2.9, -0.4]], ["w", 2.55, [-0.1, 2.9, -0.3]]],
    run(s) {
      aim(s, 2.8);
      [0.62, 1.12, 1.62, 2.12, 3.02].forEach((when, i) => {
        lunge(s, when - 0.1, when + 0.1, 0.75);
        cut(s, when, { r: 3.8, damage: i > 3 ? 12 : 7, roll: i % 2 ? -50 : 50, out: i > 3 ? 1.1 : 0.35, up: 0.12,
          after: (e, how) => { if (how === "perfect") { interrupt(s); setMove(s, undefined); s.until = system.currentTick; s.rest = s.until + 34; } } });
      });
    } },
  disparo: { phase: 2, min: 6, max: 30, w: 4.5, cd: 5, dur: 2.2, cue: [["w", 1.0, [0.35, 1.5, 1.3]]],
    when: (s) => (system.currentTick - s.shot < 100 ? 2 : 1),
    run(s) {
      aim(s, 1.0);
      at(s, 0.3, () => sound(s, "crossbow.loading.middle", 1.2, 0.8));
      at(s, 1.02, () => {
        const o = s.boss.location, yaw = s.yaw, { long } = reach(s, o, yaw, 28);
        mark(s, "line", "w", o, yaw, { long, wide: 1.1, time: 0.5 });
        at(s, 1.52, () => { shoot(s, plus(o, yaw, 1.1, 0.35, 1.45), yaw, long); strike(s, "w", inLine(o, yaw, long, 1.1), 13, { out: 1.2 }); });
      });
    } },
  descarga: { phase: 2, min: 0, max: 30, w: 2, cd: 17, dur: 2.7, big: true, cue: [["g", 0.45, [-0.3, 3.2, 0]]],
    run(s) {
      // Los soldados saltan la muralla, apuntan y disparan a la vez. Entre uno y otro se cabe
      const yaw = pick([0, 90, 180, -90]), shift = Math.random() * 4.4;
      say(s, "fire1", 2.2, "shout");
      const lanes = [-3, -2, -1, 0, 1, 2, 3].map((k) => k * 4.4 + shift - 2.2).filter((side) => Math.abs(side) < 14.5).map((side) => {
        const o = plus(s.home, yaw, -14.5, side);
        mark(s, "line", "g", o, yaw, { long: 29, wide: 2.3, time: 1.68 });
        show(s, "soldier", "soldier", { ...o, y: s.floor }, yaw, { long: 0, time: 1.7, life: 2.6 });
        return { o, zone: inLine(o, yaw, 29, 2.1) };
      });
      at(s, 0.6, () => sound(s, "crossbow.loading.middle", 1.5, 0.6));
      at(s, 1.7, () => {
        lanes.forEach(({ o }, i) => later(s, i % 3, () => shoot(s, plus(o, yaw, 1.6, 0, 1.4), yaw, 28, "arquebusshot", 1)));
        shake(s, s.boss.location, 0.25, 30);
        strike(s, "g", (l) => lanes.some(({ zone }) => zone(l)), 12, { out: 0.5, up: 0.25 });
      });
    } },
  reguero: { phase: 2, min: 2, max: 30, w: 4, cd: 6, dur: 2.1, cue: [["a", 0.6, [0.2, 0.6, 1.2]]],
    run(s) {
      const o = s.boss.location, yaw = s.yaw, v = 14, { long } = reach(s, o, yaw, 15);
      bark(s, "powder", 0.4);
      mark(s, "line", "a", o, yaw, { long, wide: 3.4, time: 1.05 });
      at(s, 0.3, () => sound(s, "dig.sand", 1.6, 0.8));
      at(s, 1.06, () => { shoot(s, plus(o, yaw, 1.1, 0.2, 0.7), yaw, 1.5); sound(s, "mob.ghast.fireball", 1, 0.9); });
      at(s, 1.08, () => {
        const count = Math.max(2, ticks((long - 0.8) / v));
        show(s, "blaze", "a", plus({ ...o, y: s.floor }, yaw, 0.8), yaw, { long: v, wide: 3.4, time: count / 20 });
        for (let i = 0; i < count; i += 2) later(s, i, () => {
          for (const side of [-1.3, -0.4, 0.5, 1.4]) attempt(() => s.boss.dimension.spawnParticle("minecraft:basic_flame_particle", plus({ ...o, y: s.floor }, yaw, 1 + i * v / 20, side, 0.25)));
        });
        sweep(s, "a", count, (i) => (l) => { const q = seen(o, yaw, l); return Math.abs(q.far - 1.5 - i * v / 20) < 0.5 && Math.abs(q.side) < 1.7; }, 11, { up: 0.35 });
      });
    } },
  falsa: { phase: 2, min: 0, max: 7, w: 2.5, cd: 10, dur: 2.1, cue: [["w", 0.9, [0, 0.4, 0.8]]],
    run(s) {
      aim(s, 1.25);
      lunge(s, 0.4, 0.95, -1.4);
      lunge(s, 1.34, 1.5, 3);
      cut(s, 1.48, { r: 4.2, half: 80, damage: 14, roll: 0, out: 1.3 });
    } },
  granada: { phase: 2, min: 4, max: 24, w: 3, cd: 9, dur: 2.2, rest: 10, cue: [["g", 0.3, [0.5, 2.1, -0.6]]],
    run(s) {
      const o = s.boss.location, badly = health(s.boss).currentValue < health(s.boss).effectiveMax * 0.48, spots = [];
      bark(s, "grenade", 0.5, "shout");
      attempt(() => s.boss.setProperty("udaw:armed", false));
      at(s, 1.3, () => attempt(() => s.boss.setProperty("udaw:armed", true)));
      // Una a cada jugador (hasta tres); si va perdiendo, otras dos a los lados del suyo
      const main = s.target.location;
      for (const p of s.fighters) if (p.isValid && p.id !== s.target.id && spots.length < 2) spots.push({ ...p.location });
      if (badly) for (const side of [-3.8, 3.8]) spots.push(plus(main, yawTo(o, main), 0.5, side));
      for (const spot of [{ ...main }, ...spots]) at(s, 0.72, () => {
        const from = s.boss.location, far = Math.max(1, flat(from, spot)), yaw = yawTo(from, spot), end = plus(from, yaw, far);
        mark(s, "disc", "g", end, 0, { long: 2.8, time: 1.5 });
        show(s, "grenade", "grenade", { ...from, y: s.floor }, yaw, { long: far, wide: 1.9, time: 0.75, life: 1.5 });
        sound(s, "random.fuse", 1.4, 1.1, end);
        later(s, 30, () => {
          attempt(() => s.boss.dimension.spawnParticle("minecraft:large_explosion", { ...end, y: s.floor + 0.6 }));
          smoke(s, end);
          sound(s, "random.explode", 1.8, 1.1, end);
          slam(s, end);
          strike(s, "g", inDisc(end, 2.8), 14, { from: end, out: 1.6, up: 0.5 });
        });
      });
      at(s, 0.7, () => sound(s, "item.trident.throw", 1.2, 0.8));
    } },
  humo: { phase: 2, min: 2, max: 24, w: 2.5, cd: 13, dur: 2.6, rest: 18, cue: [["w", 1.35, [-1.5, 1.6, 0.3]]],
    run(s) {
      const e = s.target;
      bark(s, "smoke", 0.4);
      at(s, 0.42, () => { smoke(s, s.boss.location); sound(s, "random.fizz", 1.6, 0.7); sound(s, "random.explode", 0.5, 1.8); });
      at(s, 0.75, () => smoke(s, s.boss.location));
      at(s, 0.9, () => {
        // Sale por un costado, a unos pasos y sin nada en medio
        const here = s.boss.location, goal = e.isValid ? e.location : s.home, back = yawTo(goal, here);
        const spot = [110, -110, 140, -140, 80, -80, 180, 40, -40].map((turn) => ({ turn: turn * (Math.random() < 0.5 ? 1 : -1) }))
          .map(({ turn }) => ({ yaw: back + turn, ...reach(s, { ...goal, y: s.floor }, back + turn, 5.4) })).find((q) => q.long > 3.4);
        if (spot) {
          const there = plus({ ...goal, y: s.floor }, spot.yaw, spot.long);
          smoke(s, there);
          s.boss.teleport(there);
          face(s, yawTo(there, goal));
          sound(s, "random.fizz", 1.4, 0.9, there);
        }
      });
      aim(s, 1.4);
      at(s, 1.4, () => {
        const o = s.boss.location, yaw = s.yaw, { long } = reach(s, o, yaw, 4.6);
        mark(s, "line", "w", o, yaw, { long: long + 2.4, wide: 2.4, time: 0.46 });
        lunge(s, 1.68, 1.86, long);
        at(s, 1.8, () => { slash(s, "w", 0, 4); sound(s, "item.trident.throw", 1.4, 0.9); });
        at(s, 1.86, () => strike(s, "w", inLine(o, yaw, long + 2.4, 2.4), 12));
      });
    } },

  // ── III. El estandarte ──
  lanzada: { phase: 3, min: 0, max: 6.4, w: 4, cd: 3, dur: 1.6, cue: [["w", 0.3, [1.1, 0.8, 1.2]]],
    run(s) {
      const o = s.boss.location;
      mark(s, "line", "w", o, s.yaw, { long: 6.4, wide: 1.2, time: 0.8 });
      lunge(s, 0.74, 0.92, 1.4);
      at(s, 0.78, () => sound(s, "item.trident.throw", 1.5, 0.85));
      at(s, 0.86, () => strike(s, "w", inLine(o, s.yaw, 6.4, 1.2), 13, { out: 1.4 }));
    } },
  molinete: { phase: 3, min: 0, max: 6, w: 3, cd: 9, dur: 3.2, rest: 24, cue: [["g", 0.45, [1.3, 1.3, 1.1]]],
    run(s) {
      const o = s.boss.location;
      mark(s, "donut", "g", o, 0, { long: 4.9, time: 1.08, life: 2.6 });
      at(s, 1.1, () => mark(s, "donut", "g", o, 0, { long: 4.9, time: 1.4 }));
      for (const when of [1.12, 1.57, 2.02, 2.42]) at(s, when, () => {
        slash(s, "g", 0, 4.8, 1); sound(s, "item.trident.throw", 1.4, 0.65);
        strike(s, "g", inDisc(o, 4.9, 2.1), 8, { from: o, out: 1, up: 0.3 });
      });
    } },
  barrido: { phase: 3, min: 0, max: 5.6, w: 3.5, cd: 7, dur: 2.6, cue: [["a", 0.35, [-1.9, 1, -0.7]], ["a", 1.38, [1.3, 1, -0.5]]],
    run(s) {
      const o = s.boss.location;
      mark(s, "fan180", "a", o, s.yaw, { long: 5.4, time: 0.94 });
      at(s, 1.18, () => mark(s, "fan180", "a", o, s.yaw, { long: 5.4, time: 0.72 }));
      for (const when of [0.94, 1.9]) {
        at(s, when - 0.06, () => { slash(s, "a", 0, 5.2, 0.35); sound(s, "item.trident.throw", 1.5, 0.65); });
        at(s, when, () => strike(s, "a", inFan(o, s.yaw, 5.4, 90), 11, { up: 0.35 }));
      }
    } },
  vuelo: { phase: 3, min: 5, max: 30, w: 3.5, cd: 14, dur: 1.75, rest: 0, cue: [["g", 0.42, [0.6, 2.5, 1.1]]],
    run(s) {
      const o = s.boss.location, far = [...s.fighters].filter((p) => p.isValid).sort((a, b) => flat(b.location, o) - flat(a.location, o))[0] ?? s.target;
      face(s, yawTo(o, far.location));
      const yaw = s.yaw, { long } = reach(s, o, yaw, Math.max(4, flat(o, far.location))), end = plus(o, yaw, long), fly = Math.max(0.1, long / 24);
      mark(s, "line", "g", o, yaw, { long, wide: 0.9, time: 1.08 });
      mark(s, "disc", "g", end, 0, { long: 1.7, time: 1.08 + fly });
      at(s, 1.1, () => {
        attempt(() => s.boss.setProperty("udaw:armed", false));
        sound(s, "item.trident.throw", 1.8, 0.6);
        const flag = show(s, "flag", "solid", { ...o, y: s.floor }, yaw, { long, time: fly, life: 11 });
        s.fetch = { at: end, flag, until: system.currentTick + 170 };
        sweep(s, "g", Math.max(1, ticks(fly)), (i) => (l) => { const q = seen(o, yaw, l); return Math.abs(q.far - (i + 0.5) * 1.2) < 1.2 && Math.abs(q.side) < 0.8; }, 14);
      });
      at(s, 1.12 + fly, () => { slam(s, end); strike(s, "g", inDisc(end, 1.7), 15, { from: end, up: 0.4 }); });
    } },
  bandera: { phase: 3, min: 0, max: 30, w: 2.2, cd: 16, dur: 4.1, rest: 24, big: true, cue: [["a", 0.45, [-0.4, 3.3, 0]]],
    run(s) {
      const o = s.boss.location, v = 8.5, n = 30;
      // La marca del centro se llena justo cuando sale cada onda
      for (const when of [1.08, 1.88, 2.68]) at(s, when - 0.78, () => mark(s, "disc", "a", o, 0, { long: 1.6, time: 0.78, life: 0.86 }));
      for (const when of [1.08, 1.88, 2.68]) at(s, when, () => {
        slam(s, o, 2);
        show(s, "wave", "a", { ...o, y: s.floor }, 0, { long: v, time: n / 20 });
        sweep(s, "a", n, (i) => (l) => Math.abs(flat(o, l) - 0.6 - i * v / 20) < 0.32, 10, { from: o, up: 0.4 });
      });
    } },
  peloton: { phase: 3, min: 0, max: 30, w: 2.2, cd: 18, dur: 3.4, big: true, cue: [["g", 0.42, [-0.4, 3.2, 0.4]]],
    run(s) {
      const yaw = Math.round(s.yaw / 90) * 90, v = 9, sides = [-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5];
      // Tres huecos; uno de ellos siempre cerca de alguien, para que de tiempo a llegar
      const near = Math.max(-5, Math.min(5, Math.round(seen(s.home, yaw, s.target.location).side / 2.5) + pick([-1, 1])));
      const free = new Set([near]);
      while (free.size < 3) free.add(pick(sides));
      say(s, "charge1", 2.4, "shout");
      sound(s, "raid.horn", 0.8, 0.9);
      for (const k of sides) {
        if (free.has(k)) continue;
        const o = plus(s.home, yaw, -14, k * 2.5);
        mark(s, "line", "g", o, yaw, { long: 28, wide: 1.6, time: 1.38 });
        show(s, "soldier", "soldier", { ...o, y: s.floor }, yaw, { long: v, time: 1.45, life: 2 + 27 / v });
        at(s, 1.45, () => sweep(s, "g", ticks(27 / v), (i) => (l) => { const q = seen(o, yaw, l); return Math.abs(q.far - i * v / 20) < 1 && Math.abs(q.side) < 0.95; }, 11, { from: plus(o, yaw, -2) }));
      }
      at(s, 1.45, () => { for (const side of [-8, 0, 8]) sound(s, "mob.pillager.celebrate", 1.2, 0.85 + Math.random() * 0.3, plus(s.home, yaw, -10, side)); });
    } },
  marcha: { phase: 3, min: 0, max: 30, w: 2.5, cd: 17, dur: 4.2, rest: 34, big: true, cue: [["g", 0.5, [0.1, 0.5, 1.3]]],
    run(s) {
      const alive = s.fighters.filter((p) => p.isValid), legs = [];
      let from = s.boss.location;
      for (let i = 0; i < 4; i++) {
        // Hacia un jugador y un poco mas alla; si hay un pilar, prueba con otro angulo
        const goal = (alive.length ? alive[i % alive.length] : s.target).location;
        const wish = yawTo(from, goal) + (i ? (Math.random() - 0.5) * 50 : 0);
        const best = [0, 35, -35, 70, -70, 140].map((turn) => ({ yaw: wish + turn, ...reach(s, from, wish + turn, Math.min(12, flat(from, goal) + 4)) })).find((q) => q.long > 4)
          ?? { yaw: yawTo(from, s.home), long: 3 };
        legs.push({ ...best, from });
        const leg = legs[i];
        at(s, 0.1 + i * 0.25, () => { mark(s, "line", "g", leg.from, leg.yaw, { long: leg.long + 0.8, wide: 1.5, time: 1.5 + i * 0.6 - i * 0.25 }); sound(s, "note.bell", 1, 0.8 + i * 0.12); });
        from = plus(from, leg.yaw, leg.long);
      }
      legs.forEach((leg, i) => {
        const start = 1.6 + i * 0.6, time = Math.max(0.15, leg.long / 28);
        at(s, start, () => {
          const l = s.boss.location, end = plus(leg.from, leg.yaw, leg.long);
          face(s, yawTo(l, end));
          sound(s, "mob.pillager.hurt", 1.4, 0.65);
          s.drive = { ...ahead(s.yaw), speed: flat(l, end) / ticks(time), until: system.currentTick + ticks(time) };
          sweep(s, "g", ticks(time) + 1, () => inPath(s, inLine(leg.from, leg.yaw, leg.long + 0.8, 1.5)), 12, { out: 1.4, up: 0.4 });
        });
      });
    } },
  orden: { phase: 3, min: 0, max: 30, w: 0, cd: 999, dur: 9.2, big: true, cue: [["w", 0.3, [-0.1, 3.3, -0.2]], ["a", 0.5, [-0.1, 3.3, -0.2]], ["g", 0.7, [-0.1, 3.3, -0.2]]],
    run(s) {
      say(s, "order1", 3, "shout");
      sound(s, "raid.horn", 1.2, 0.6);
      ["w", "w", "a", "g", "w", "a", "a", "g"].forEach((colour, i) => {
        const start = 1.2 + i;
        at(s, start, () => {
          const goal = s.target?.isValid ? s.target.location : s.home, o = s.boss.location, d = flat(o, goal);
          face(s, yawTo(o, goal));
          setMove(s, { w: "orden_lanza", a: "orden_barre", g: "orden_maza" }[colour]);
          const step = Math.max(0, Math.min(3, d - 2.5)), real = reach(s, o, s.yaw, step).long, stand = plus(o, s.yaw, real);
          s.drive = { ...ahead(s.yaw), speed: real / 6, until: system.currentTick + 6, stop: true };
          if (colour === "w") mark(s, "line", "w", stand, s.yaw, { long: 6.2, wide: 1.4, time: 0.62 });
          else mark(s, colour === "a" ? "fan180" : "fan120", colour, stand, s.yaw, { long: 5.2, time: 0.66 });
          flash(s, colour, colour === "w" ? [1.2, 0.9, 1.1] : colour === "a" ? [-1.8, 1.1, -1] : [-0.1, 3.3, -0.4]);
          later(s, 13, () => {
            sound(s, "item.trident.throw", 1.5, 0.8);
            if (colour !== "w") slash(s, colour, colour === "a" ? 0 : 90, 4.8, colour === "a" ? 0.35 : 1.2);
            if (colour === "g") slam(s, plus(stand, s.yaw, 3.4), 2);
            strike(s, colour, colour === "w" ? inLine(stand, s.yaw, 6.2, 1.4) : inFan(stand, s.yaw, 5.2, colour === "a" ? 90 : 60), colour === "g" ? 13 : 10);
          });
          later(s, 18, () => setMove(s, undefined));
        });
      });
      at(s, 9.15, () => { say(s, "spent1", 3, "pain"); tell(s, "udaw.marshal.spent"); fallOpen(s, 90); });
    } }
};

function begin(s, name) {
  const attack = ATTACKS[name], now = system.currentTick;
  s.began = now;
  s.aim = 0;
  s.last = name;
  s.wasBig = !!attack.big;
  s.floor = s.boss.location.y;
  if (s.target?.isValid) face(s, yawTo(s.boss.location, s.target.location));
  s.until = now + ticks(attack.dur);
  s.rest = s.until + (attack.rest ?? REST[attack.phase - 1]);
  s.cd[name] = now + attack.cd * 20 + ticks(attack.dur);
  setMove(s, name);
  for (const [colour, when, where] of attack.cue) at(s, when, () => flash(s, colour, where));
  attack.run(s);
  at(s, attack.dur, () => setMove(s, undefined));
}

function choose(s) {
  const now = system.currentTick, d = flat(s.boss.location, s.target.location);
  const ready = Object.entries(ATTACKS).filter(([name, a]) => a.phase === s.phase && a.w && d >= a.min && d <= a.max && now >= (s.cd[name] ?? 0) && name !== s.last && !(a.big && s.wasBig))
    .map(([name, a]) => ({ name, weight: a.w * (a.when?.(s) ?? 1) }));
  let r = Math.random() * ready.reduce((sum, q) => sum + q.weight, 0);
  return (ready.find((q) => (r -= q.weight) <= 0) ?? ready[0])?.name;
}

// ───────── Cerebro ─────────
function pickTarget(s) {
  const now = system.currentTick, held = s.target;
  if (held?.isValid && now < s.targetUntil && s.fighters.some((p) => p.id === held.id)) return held;
  // Va cambiando, y prefiere a quien tiene cerca o mas le esta pegando
  const list = s.fighters.filter((p) => p.isValid && (s.fighters.length === 1 || p.id !== held?.id))
    .map((p) => [p, (1 + (s.grudges.get(p.id)?.damage ?? 0) / 40) / (3 + flat(p.location, s.boss.location))]);
  let r = Math.random() * list.reduce((sum, [, w]) => sum + w, 0);
  for (const g of s.grudges.values()) g.damage *= 0.5;
  s.targetUntil = now + 140 + Math.random() * 80;
  return s.target = (list.find(([, w]) => (r -= w) <= 0) ?? list[0])?.[0];
}

function walk(s, goal, stop, speed) {
  const l = s.boss.location, d = flat(l, goal), now = system.currentTick;
  if (d > 0.4) face(s, yawTo(l, goal), 14);
  if (d <= stop) { drive(s, 0, 0); s.stuck = 0; return; }
  // Si no avanza (un pilar), da un rodeo
  s.stuck = s.was && flat(s.was, l) < speed * 0.25 ? s.stuck + 1 : Math.max(0, s.stuck - 1);
  s.was = l;
  if (s.stuck > 5) { s.stuck = 0; s.detour = { side: pick([-75, 75]), until: now + 14 }; }
  const way = ahead(yawTo(l, goal) + (s.detour && now < s.detour.until ? s.detour.side : 0));
  drive(s, way.x * speed, way.z * speed);
}

function turnPhase(s) {
  interrupt(s);
  const now = system.currentTick;
  s.mode = "turn";
  s.pending = false;
  s.posture = 0;
  s.down = 0;
  s.until = now + 95;
  s.rest = s.until + 8;
  setMove(s, "de_rodillas");
  const first = s.phase === 1;
  if (first) {
    // Se le parte el escudo
    sound(s, "random.break", 1.8, 0.6);
    sound(s, "random.anvil_land", 1, 0.8);
    attempt(() => s.boss.dimension.spawnParticle("minecraft:critical_hit_emitter", plus(s.boss.location, s.yaw, 0.7, 0.4, 1.2)));
    setPhase(s, 2);
  } else {
    // Tira la pistola, ya sin balas
    attempt(() => s.boss.setProperty("udaw:armed", false));
    sound(s, "random.anvil_land", 0.6, 1.6);
    later(s, 50, () => { setPhase(s, 3); attempt(() => s.boss.setProperty("udaw:armed", true)); });
  }
  const kind = first ? "shield" : "flag";
  say(s, `${kind}1`, 2.3, "pain");
  later(s, 48, () => { setMove(s, "levantarse"); sound(s, "armor.equip_iron", 1.8, 0.7); });
  later(s, 72, () => {
    say(s, `${kind}2`, 3, "shout");
    if (!first) sound(s, "raid.horn", 0.9, 0.8);
    show(s, "wave", "w", { ...s.boss.location, y: s.floor }, 0, { long: 16, time: 0.6 });
    shake(s, s.boss.location, 0.4, 24);
    for (const p of s.fighters) if (p.isValid && flat(p.location, s.boss.location) < 6) push(p, s.boss.location, 1.6, 0.4);
  });
  later(s, 90, () => setMove(s, undefined));
  later(s, 94, () => { s.mode = "fight"; });
}

const setPhase = (s, phase) => { s.phase = phase; s.cd = {}; attempt(() => s.boss.setProperty("udaw:phase", phase)); };

/** Cae. Con el se cierra el vortice de la fortaleza, que es lo que el no queria. */
function finish(s) {
  interrupt(s);
  s.mode = "end";
  s.until = Infinity;
  setMove(s, "de_rodillas");
  const v = vortexAt(), l = s.boss.location, mine = v && flat(v, l) < 40 && Math.abs(v.y - l.y) < 24;
  // Lejos de su vortice no tiene de que avisar
  const words = mine ? [1, 2, 3, 4] : [1], each = 62, last = 10 + words.length * each;
  words.forEach((n, i) => later(s, 10 + i * each, () => say(s, `end${n}`, 3.2, i ? "talk" : "pain")));
  if (mine) for (let i = 0; i < 6; i++) later(s, last - 76 + i * 12, () => {
    show(s, "wave", "g", { ...v, y: s.floor }, 0, { long: 5 + i * 2, time: 0.7 });
    sound(s, "respawn_anchor.deplete", 1.2, 0.6 + i * 0.12, v);
  });
  later(s, last, () => {
    if (mine) {
      sealVortex();
      attempt(() => s.boss.dimension.spawnParticle("minecraft:huge_explosion_emitter", v));
      sound(s, "beacon.deactivate", 3, 0.5, v);
      // Lo que tenia sujeto se va a otra parte
      system.runTimeout(() => {
        for (const p of world.getAllPlayers()) attempt(() => p.dimension.playSound("portal.travel", p.location, { volume: 0.25, pitch: 0.5 }));
        world.sendMessage(t("udaw.marshal.after"));
      }, 110);
    }
    shake(s, l, 0.6, 40);
    world.sendMessage(t(mine ? "udaw.marshal.sealed" : "udaw.marshal.defeated"));
  });
  // Aparte de lo anterior: pase lo que pase, tiene que morir
  later(s, last + 1, () => {
    s.over = true;
    const by = s.lastHitBy?.isValid ? { damagingEntity: s.lastHitBy } : {};
    attempt(() => s.boss.applyDamage(100000, { cause: EntityDamageCause.override, ...by }));
  });
  for (const wait of [4, 44]) later(s, last + wait, () => attempt(() => s.boss.kill()));
}

function fallAsleep(s) {
  interrupt(s);
  s.mode = "sleep";
  s.target = undefined;
  s.pending = s.broken = s.fallen = false;
  s.posture = s.down = 0;
  stopMusic(s);
  attempt(() => s.boss.triggerEvent("udaw:rest"));
  attempt(() => s.boss.teleport(s.home));
  s.speech = undefined;
  setMove(s, "espera");
  // Recupera la vida, pero no las fases ya ganadas
  const h = health(s.boss), top = h.effectiveMax * [1, ...PHASE_FLOOR][s.phase - 1];
  if (h.currentValue > 2) h.setCurrentValue(Math.max(h.currentValue, Math.min(top, h.effectiveMax)));
}

/** Con quien esta en creativo no pelea: que no parezca que esta roto. */
function warnCreative(s) {
  for (const p of s.boss.dimension.getPlayers({ location: s.boss.location, maxDistance: WAKE, gameMode: GameMode.Creative })) {
    attempt(() => p.onScreenDisplay.setActionBar(t("udaw.marshal.creative")));
  }
}

/** Primero habla. La primera vez, todo; si ya se han visto, una frase. Pegarle lo corta. */
function parley(s) {
  s.mode = "parley";
  s.floor = s.boss.location.y;
  s.alone = 0;
  s.roused = false;
  const met = !!s.boss.getDynamicProperty(MET);
  const words = met ? [oneOf(s, "again")] : Array.from({ length: LINES.intro }, (_, i) => `intro${i + 1}`);
  words.forEach((line, i) => later(s, 1 + i * 66, () => say(s, line, 3.3)));
  later(s, 1 + words.length * 66, () => wakeUp(s));
}

/** Saluda con el sable y empieza la pelea. */
function wakeUp(s, rushed = false) {
  interrupt(s);
  s.mode = "turn";
  s.floor = s.boss.location.y;
  s.until = system.currentTick + 48;
  s.rest = s.until + 6;
  s.alone = 0;
  s.nearAt = system.currentTick;
  attempt(() => s.boss.setDynamicProperty(MET, true));
  attempt(() => s.boss.triggerEvent("udaw:awaken"));
  if (s.target?.isValid) face(s, yawTo(s.boss.location, s.target.location));
  if (rushed) say(s, "rush1", 2.4, "shout");
  setMove(s, "saludo");
  sound(s, "armor.equip_iron", 1.8, 0.7);
  later(s, 28, () => sound(s, "item.trident.throw", 1.5, 0.8));
  later(s, 45, () => setMove(s, undefined));
  later(s, 47, () => { s.mode = "fight"; });
}

function step(s) {
  const { boss } = s, now = system.currentTick;
  for (const [e, until] of s.fx) if (now >= until) { attempt(() => e.remove()); s.fx.delete(e); }
  if (now % 10 === 0 || !s.fighters) s.fighters = fighters(s);
  watchGuards(s);

  // Lo programado va primero; puede cortarse a si mismo
  const due = s.queue.filter((q) => q.at <= now).sort((a, b) => a.at - b.at);
  s.queue = s.queue.filter((q) => q.at > now);
  const round = s.round;
  for (const q of due) {
    if (!boss.isValid) return;
    if (s.round !== round) break;
    try { q.fn(); } catch (e) { console.warn(`[mariscal] ${e}`); }      // un fallo no se lleva por delante lo demas
  }
  if (!boss.isValid) return;

  if (s.mode === "sleep") {
    s.fighters.sort((a, b) => flat(a.location, boss.location) - flat(b.location, boss.location));
    const p = s.fighters[0];
    if (p?.isValid && (s.roused || (flat(p.location, boss.location) < WAKE && Math.abs(p.location.y - boss.location.y) < 4))) { s.target = p; if (s.roused) wakeUp(s, true); else parley(s); }
    s.roused = false;
    if (now % 40 === 0 && s.mode === "sleep") warnCreative(s);
    return;
  }
  speak(s);
  if (s.mode === "end") return drive(s, 0, 0);
  if (!s.fighters.length) { if (!s.forced && ++s.alone > ALONE) return fallAsleep(s); } else s.alone = 0;
  s.crowd = Math.max(1, s.fighters.length);
  if (s.mode === "parley") {
    // Sigue con la mirada a quien tenga delante
    const p = s.fighters.find((q) => q.isValid);
    if (!p) return s.alone > 60 ? fallAsleep(s) : undefined;
    if (!s.target?.isValid) s.target = p;
    face(s, yawTo(boss.location, s.target.location), 5);
    return s.roused ? wakeUp(s, true) : drive(s, 0, 0);
  }
  if (s.mode === "turn") return drive(s, 0, 0);
  if (now % 20 === 0) remark(s);

  const h = health(boss);
  if (s.fallen || (s.phase === 3 && h.currentValue <= 1.5)) return finish(s);
  if (s.pending || (s.phase < 3 && h.currentValue <= h.effectiveMax * PHASE_FLOOR[s.phase - 1] + 0.5)) return turnPhase(s);
  if (s.order) {
    // La ultima orden empieza en el acto: mientras la espera no recibe dano
    interrupt(s);
    s.order = s.broken = false;
    s.posture = s.down = 0;
    s.next = undefined;
    boss.setDynamicProperty(ORDER, true);
    pickTarget(s);
    return begin(s, "orden");
  }
  if (s.broken) { s.broken = false; sound(s, "random.anvil_land", 1.2, 0.7); bark(s, "broken", 0.7, "pain", 60); tell(s, "udaw.marshal.broken"); return fallOpen(s, POSTURE.down); }
  if (s.posture > 0 && now - s.postureAt > 80) s.posture = Math.max(0, s.posture - 0.2);

  if (now < s.until) {
    if (s.down > now) return drive(s, 0, 0);
    if (now < s.aim && s.target?.isValid) face(s, yawTo(boss.location, s.target.location), 9);
    const close = s.drive?.stop && s.target?.isValid && flat(s.target.location, boss.location) < 1.5;
    if (s.drive && now < s.drive.until && !close) drive(s, s.drive.x * s.drive.speed, s.drive.z * s.drive.speed); else drive(s, 0, 0);
    return;
  }
  if (s.down) { s.down = 0; setMove(s, undefined); }
  if (s.fetch) {
    // Va a por su estandarte, desarmado
    if (flat(boss.location, s.fetch.at) < 1.7 || now > s.fetch.until) {
      attempt(() => s.fetch.flag?.remove());
      s.fetch = undefined;
      attempt(() => boss.setProperty("udaw:armed", true));
      sound(s, "armor.equip_iron", 1.6, 0.7);
      s.rest = now + 12;
      return;
    }
    return walk(s, s.fetch.at, 1.2, SPEED[2] * 0.8);
  }
  const target = s.forced?.isValid ? s.target = s.forced : pickTarget(s);
  if (!target) return walk(s, s.home, 1, SPEED[0] * 0.7);
  if (now < s.rest) { face(s, yawTo(boss.location, target.location), 6); return drive(s, 0, 0); }
  if (s.next) { const name = s.next; s.next = undefined; return begin(s, name); }
  if (s.forced) { s.forced = undefined; return; }
  if (now % 3 === 0) { const name = choose(s); if (name) return begin(s, name); }
  // No sale de la azotea a por nadie
  const l = target.location, clamp = (v, c) => Math.max(c - ARENA, Math.min(c + ARENA, v));
  walk(s, { x: clamp(l.x, s.home.x), y: l.y, z: clamp(l.z, s.home.z) }, s.phase === 3 ? 3 : 2.2, SPEED[s.phase - 1]);
}

// ───────── Musica ─────────
function stopMusic(s) {
  for (const p of world.getAllPlayers()) if (s.music.has(p.id)) attempt(() => p.stopMusic());
  s.music.clear();
  s.untitled.clear();
}
function updateMusic(s) {
  if (["sleep", "parley", "end"].includes(s.mode)) return stopMusic(s);
  const here = new Set(s.fighters?.map((p) => p.id));
  for (const p of world.getAllPlayers()) {
    if (here.has(p.id) && !s.music.has(p.id)) { attempt(() => p.playMusic(MUSIC, { loop: true, volume: 1, fade: 0.8 })); s.music.add(p.id); s.untitled.add(p.id); }
    if (!here.has(p.id) && s.music.has(p.id)) { attempt(() => p.stopMusic()); s.music.delete(p.id); }
  }
}

// ───────── Registro ─────────
function register(boss) {
  if (boss.typeId !== BOSS || bosses.has(boss.id)) return bosses.get(boss.id);
  let home = attempt(() => JSON.parse(boss.getDynamicProperty(HOME) ?? "null"));
  if (!home) { home = { ...boss.location }; attempt(() => boss.setDynamicProperty(HOME, JSON.stringify(home))); }
  const s = {
    boss, home, floor: boss.location.y, yaw: boss.getRotation().y, phase: boss.getProperty("udaw:phase") ?? 1, mode: "sleep",
    queue: [], round: 0, fx: new Map(), cd: {}, grudges: new Map(), music: new Set(), fighters: undefined, target: undefined, targetUntil: 0,
    began: 0, until: 0, rest: 0, aim: 0, drive: undefined, last: "", wasBig: false, posture: 0, postureAt: 0, broken: false, down: 0,
    parry: 0, shot: -999, stuck: 0, alone: 0, crowd: 1, pending: false, order: false, fallen: false, over: false,
    speech: undefined, spoke: -999, hint: 0, untitled: new Set(), said: {}, nearAt: 0
  };
  bosses.set(boss.id, s);
  setMove(s, "espera");
  attempt(() => boss.setProperty("udaw:armed", true));
  return s;
}
function forget(id) {
  const s = bosses.get(id);
  if (!s) return;
  stopMusic(s);
  for (const e of s.fx.keys()) attempt(() => e.remove());
  bosses.delete(id);
}

system.runInterval(() => {
  for (const [id, s] of bosses) {
    if (!s.boss.isValid) { forget(id); continue; }
    try { step(s); if (system.currentTick % 20 === 0) updateMusic(s); } catch (e) { console.warn(`[mariscal] ${e}`); }
  }
}, 1);
system.runInterval(() => {
  for (const id of ["overworld", "nether", "the_end"]) attempt(() => { for (const e of world.getDimension(id).getEntities({ type: BOSS })) register(e); });
}, 100);

try {
  world.afterEvents.entitySpawn.subscribe((ev) => { attempt(() => register(ev.entity)); });
  world.afterEvents.entityLoad.subscribe((ev) => { attempt(() => register(ev.entity)); });
  world.afterEvents.entityRemove.subscribe((ev) => forget(ev.removedEntityId));
} catch (error) {
  console.warn(`[event] Could not subscribe to marshal entity events: ${error}`);
}

// ───────── Recibir daño ─────────
const ALWAYS = new Set([EntityDamageCause.selfDestruct, EntityDamageCause.void, EntityDamageCause.override]);
/** Aqui no se puede tocar el mundo: solo decidir el dano y dejar apuntado lo demas. */
function soften(ev) {
  const s = bosses.get(ev.hurtEntity.id);
  if (!s || s.over || ALWAYS.has(ev.damageSource.cause)) return;
  const boss = s.boss, attacker = ev.damageSource.damagingEntity, now = system.currentTick;
  if (s.mode === "sleep" || s.mode === "parley") { if (attacker?.typeId === "minecraft:player") s.roused = true; ev.cancel = true; return; }
  if (s.mode !== "fight") { ev.cancel = true; return; }
  if (attacker?.isValid) {
    const l = attacker.location, d = flat(l, boss.location);
    const covered = now < s.parry && Math.abs(wrap(yawTo(boss.location, l) - s.yaw)) < 75;
    if (d > SNIPE || covered) {
      ev.cancel = true;
      const melee = covered && !ev.damageSource.damagingProjectile && d < 6;
      system.run(() => {
        if (!boss.isValid) return;
        sound(s, "item.shield.block", 1.4, 0.7);
        if (melee && attacker.isValid) { attempt(() => attacker.applyDamage(5, { cause: EntityDamageCause.entityAttack, damagingEntity: boss })); push(attacker, boss.location, 1.1, 0.3); }
      });
      return;
    }
  }
  const h = health(boss), max = h.effectiveMax;
  let floor = s.phase < 3 ? max * PHASE_FLOOR[s.phase - 1] : 1;
  const waiting = s.phase === 3 && !boss.getDynamicProperty(ORDER);
  if (waiting) floor = max * LAST_ORDER;
  const damage = ev.damage * (s.down > now ? DOWN_BONUS : 1) / (1 + CROWD * (s.crowd - 1));
  const left = h.currentValue - floor;
  if (damage < left) { ev.damage = damage; return; }
  // El golpe final se apunta aqui: el juego redondea el dano, y la vida puede no llegar nunca a 1
  if (waiting) s.order = true; else if (s.phase < 3) s.pending = true; else s.fallen = true;
  if (left > 0.01) ev.damage = left; else ev.cancel = true;
}

try {
  world.beforeEvents.entityHurt.subscribe(soften, { entityFilter: { type: BOSS } });
} catch (error) {
  console.warn(`[event] Could not subscribe to world.beforeEvents.entityHurt: ${error}`);
}
try {
  world.afterEvents.entityHurt.subscribe((ev) => {
    const s = bosses.get(ev.hurtEntity.id), who = ev.damageSource.damagingEntity, now = system.currentTick;
    if (!s || !who?.isValid || who.id === s.boss.id || !who.getComponent("minecraft:health")) return;
    if (ev.damageSource.damagingProjectile) s.shot = now;
    s.lastHitBy = who;
    s.grudges.set(who.id, { entity: who, until: now + 300, damage: (s.grudges.get(who.id)?.damage ?? 0) + ev.damage });
  }, { entityTypes: [BOSS] });
  // Cuando da un golpe cada jugador, acierte o no con el dano, para desviar con el sable
  world.afterEvents.entityHitEntity.subscribe((ev) => {
    if (ev.hitEntity?.typeId !== BOSS || ev.damagingEntity.typeId !== "minecraft:player") return;
    const g = guardOf(ev.damagingEntity);
    g.before = g.swing;
    g.swing = system.currentTick;
  });
  world.afterEvents.playerLeave.subscribe((ev) => guards.delete(ev.playerId));
  world.afterEvents.entityDie.subscribe((ev) => {
    const s = bosses.get(attempt(() => ev.damageSource.damagingEntity?.id));
    if (s) bark(s, "kill", 1, "talk", 40);
  }, { entityTypes: ["minecraft:player"] });
} catch (error) {
  console.warn(`[event] Could not subscribe to marshal combat events: ${error}`);
}

// ───────── Prueba ─────────
function test(player, words) {
  const dimension = player.dimension;
  const near = dimension.getEntities({ type: BOSS, location: player.location, maxDistance: 48, closest: 1 })[0];
  if (!words[0]) {
    const v = player.getViewDirection(), l = player.location, d = Math.hypot(v.x, v.z) || 1;
    dimension.spawnEntity(BOSS, { x: l.x + v.x / d * 6, y: l.y, z: l.z + v.z / d * 6 });
    player.sendMessage(t("udaw.marshal.placed"));
    return;
  }
  const s = near && register(near);
  if (!s) return player.sendMessage(t("udaw.marshal.none"));
  if (/^(fase|phase)$/.test(words[0]) && /^[123]$/.test(words[1] ?? "")) {
    const phase = Number(words[1]), h = health(s.boss);
    interrupt(s);
    setPhase(s, phase);
    s.boss.setDynamicProperty(ORDER, undefined);
    h.setCurrentValue(h.effectiveMax * [1, ...PHASE_FLOOR][phase - 1]);
    setMove(s, s.mode === "sleep" ? "espera" : undefined);
    s.until = 0;
    s.pending = false;
    if (s.mode === "parley") return wakeUp(s);
    if (s.mode !== "sleep") s.mode = "fight";
    return;
  }
  const names = MOVES.slice(0, 24), name = names[Number(words[0]) - 1] ?? names.find((n) => n === words[0].toLowerCase());
  if (!name) return player.sendMessage({ text: names.map((n, i) => `${i + 1} ${n}`).join(", ") });
  interrupt(s);
  attempt(() => s.boss.triggerEvent("udaw:awaken"));
  setMove(s, undefined);
  s.mode = "fight";
  s.alone = s.until = s.down = 0;
  s.rest = system.currentTick + 6;
  if (s.phase !== ATTACKS[name].phase) {
    setPhase(s, ATTACKS[name].phase);
    const h = health(s.boss);
    h.setCurrentValue(h.effectiveMax * [1, ...PHASE_FLOOR][s.phase - 1]);
  }
  s.next = name;
  s.forced = player;                                 // aunque este en creativo
}

try {
  system.afterEvents.scriptEventReceive.subscribe((ev) => {
    if (ev.id !== "udaw:marshal" || ev.sourceEntity?.typeId !== "minecraft:player") return;
    const player = /** @type {import("@minecraft/server").Player} */ (ev.sourceEntity);
    try { test(player, ev.message.trim().split(/\s+/).filter(Boolean)); } catch (e) { player.sendMessage(`[mariscal] ${e}`); }
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to scriptEventReceive: ${error}`);
}
