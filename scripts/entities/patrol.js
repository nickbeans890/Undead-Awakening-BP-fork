/* Patrulla de pillagers: un oficial y de 3 a 5 soldados que marchan por el mundo.
 *
 * El script decide el puesto de cada uno; el camino hasta alli lo hace el motor.
 * Cada miembro persigue a una entidad invisible (udaw:patrol_post) con la etiqueta
 * de su numero: al marchar va delante de el y al formar se coloca en el enemigo,
 * para que lo mire. Los grupos udaw:post_N, march, hurry y stand estan en
 * pillager_soldier.json y pillager_officer.json; udaw:free es su IA normal.
 *
 * Fases: march -> form -> aim (sable en alto) -> reload -> aim...
 * Si alguien se les echa encima pasan a skirmish, y sin oficial huyen o pelean solos.
 *
 * Para probarla sin esperar: /scriptevent udaw:patrol */

import { world, system, GameMode, ItemStack } from "@minecraft/server";
import { isPassable } from "../siege.js";
import { muzzleOf } from "./pillager.js";
import { lob } from "./zombie_golem.js";

const SOLDIER = "udaw:pillager_soldier";
const OFFICER = "udaw:pillager_officer";
const POST = "udaw:patrol_post";
const GRENADE = "udaw:grenade";
const BULLET = "udaw:pillagerbullet";
const NEXT_KEY = "udaw:patrol_next";

// ───────── Ajustes ─────────
const ROLL_EVERY = 1200;                // una tirada por minuto
const CHANCE = 0.2;
const COOLDOWN = [48000, 72000];        // de dos a tres dias de juego
const DAY = [1000, 10500];
const SOLDIERS = [3, 5];
const SPAWN_AT = [34, 44];              // distancia al jugador
const PASS_AT = [6, 12];                // a que distancia pasa si nadie la ve
const ROUTE = 110;
const VILLAGE = 48;                     // sin aldeanos a esta distancia
const FAR = 62;                         // en calma y tan lejos, se marcha
const MAX_CALM = 6000;

const SPEED = 0.13;                     // bloques por tick
const LEAD = 2.5;                       // el puesto va por delante: asi no se paran
const SPACING = 1.6;
const SEE_PLAYER = 26;
const SEE_SNEAKING = 13;
const SEE_MOB = 18;
const LOSE = 38;
const TOO_CLOSE = 4.5;                  // rompe la formacion
const FORM_MIN = 25, FORM_MAX = 90;
const SIGNAL = 28;                      // sable en alto: el aviso
const AFTER_CUT = 14;
const HIDDEN_MAX = 440;                 // escondido tanto tiempo, van a buscarlo
const GRENADE_AFTER = 50;               // escondido esto, granada
const GRENADE_EVERY = 260;
const GRENADE_RANGE = [7, 18];
const FUSE = 56;
const SKIRMISH_MIN = 160;
const FLEE_CHANCE = 0.4;
const FLEE_TICKS = 300;
const STEP = 2;

const patrols = new Set();
const memberOf = new Map();             // id -> patrulla
const between = ([a, b]) => a + Math.random() * (b - a);
const attempt = (fn) => { try { return fn(); } catch { return undefined; } };
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const alive = (e) => attempt(() => e.isValid && (e.getComponent("minecraft:health")?.currentValue ?? 0) > 0) === true;
const canPlay = (p) => { const m = p.getGameMode(); return m !== GameMode.Creative && m !== GameMode.Spectator; };
const order = (m, event) => attempt(() => m.entity.triggerEvent(event));
const pose = (m, value) => attempt(() => m.entity.setProperty("udaw:pose", value));
const loaded = (m) => attempt(() => m.entity.getProperty("udaw:loaded")) !== false;
const sound = (at, dimension, id, volume, pitch) => attempt(() => dimension.playSound(id, at, { volume, pitch }));

// ───────── Terreno ─────────
/** Altura a la que se puede estar de pie cerca de `y`, o nada. */
export function floorAt(dimension, x, z, y, up = 4, down = 6) {
  const at = (h) => attempt(() => dimension.getBlock({ x: Math.floor(x), y: h, z: Math.floor(z) }));
  const from = Math.floor(y) + up;
  let head = at(from + 1), feet = at(from);
  for (let h = from; h >= Math.floor(y) - down; h--) {
    const under = at(h - 1);
    if (!under || !feet) return undefined;
    if (isPassable(head) && isPassable(feet) && !feet.isLiquid && !isPassable(under)) return /leaves/.test(under.typeId) ? undefined : h;
    if (feet.isLiquid) return undefined;
    head = feet; feet = under;
  }
  return undefined;
}

/** El suelo de verdad, por debajo de las copas de los arboles. */
export function ground(dimension, x, z) {
  const top = attempt(() => dimension.getTopmostBlock({ x: Math.floor(x), z: Math.floor(z) }));
  return top && floorAt(dimension, x, z, top.location.y + 1, 0, 24);
}

/** ¿Hay linea de vision entre los dos puntos? */
function clear(dimension, from, to) {
  const d = { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z };
  const length = Math.hypot(d.x, d.y, d.z);
  if (length < 1) return true;
  return !dimension.getBlockFromRay(from, { x: d.x / length, y: d.y / length, z: d.z / length }, { maxDistance: length - 0.5, includePassableBlocks: false, includeLiquidBlocks: false });
}

/** Rumbo que se puede andar, lo mas parecido posible al que lleva a la meta. */
function steer(s) {
  const goal = Math.atan2(s.goal.z - s.at.z, s.goal.x - s.at.x);
  let best = goal, score = -1;
  for (const turn of [0, 0.35, -0.35, 0.8, -0.8, 1.3, -1.3, 1.9, -1.9]) {
    const a = goal + turn;
    let y = s.at.y, reach = 0;
    for (const d of [3, 6, 9]) {
      const next = floorAt(s.dimension, s.at.x + Math.cos(a) * d, s.at.z + Math.sin(a) * d, y, 3, 4);
      if (next === undefined) break;
      y = next; reach = d;
    }
    // Llegar mas lejos pesa mas que ir recto; no dar bandazos, tambien
    const value = reach - Math.abs(turn) * 1.5 - Math.abs(Math.atan2(Math.sin(a - s.heading), Math.cos(a - s.heading))) * 0.8;
    if (reach > 0 && value > score) { best = a; score = value; }
  }
  const turn = Math.atan2(Math.sin(best - s.heading), Math.cos(best - s.heading));
  s.heading += Math.max(-0.35, Math.min(0.35, turn));
}

// ───────── Puestos ─────────
const forward = (s) => ({ x: Math.cos(s.heading), z: Math.sin(s.heading) });

function movePost(m, to) {
  attempt(() => { if (m.post?.isValid) m.post.teleport(to); });
}

/** Sitio en la columna: el oficial en cabeza y los soldados de dos en dos. */
function marchSlot(s, m, lead) {
  const f = forward(s), row = Math.floor((m.slot - 1) / 2);
  const along = (m.slot === 0 ? 0 : -2.1 - row * 1.8) + lead;
  const aside = m.slot === 0 ? 0 : m.slot % 2 ? 0.8 : -0.8;
  return { x: s.at.x + f.x * along - f.z * aside, y: s.at.y, z: s.at.z + f.z * along + f.x * aside };
}

/** Sitios en la linea, de cara al enemigo. Si uno esta ocupado por un arbol, el hueco mas cercano. */
function lineUp(s) {
  const f = forward(s), side = { x: -f.z, z: f.x };
  const soldiers = s.members.filter((m) => m.slot !== 0);
  // Cada uno al lado que le queda mas cerca, para que no se crucen
  soldiers.sort((a, b) => {
    const [p, q] = [a.entity.location, b.entity.location];
    return (p.x - q.x) * side.x + (p.z - q.z) * side.z;
  });
  const taken = [];
  const place = (m, across, ahead) => {
    for (const [dx, dz] of [[0, 0], [0, -1.2], [0, 1.2], [0.8, 0], [-0.8, 0], [0, -2.4], [1.6, -1.2], [-1.6, -1.2]]) {
      const x = s.at.x + side.x * (across + dx) + f.x * (ahead + dz), z = s.at.z + side.z * (across + dx) + f.z * (ahead + dz);
      const y = floorAt(s.dimension, x, z, s.at.y, 3, 4);
      if (y === undefined || taken.some((t) => flat(t, { x, z }) < 1)) continue;
      taken.push(m.place = { x, y, z });
      return;
    }
    m.place = { ...m.entity.location };       // sin hueco: se queda donde esta
  };
  const half = (soldiers.length - 1) / 2;
  soldiers.forEach((m, i) => place(m, (i - half) * SPACING, 0));
  const officer = s.members.find((m) => m.slot === 0);
  if (officer) place(officer, (half + 1.3) * SPACING, 1);
}

// ───────── Enemigos ─────────
function findEnemy(s) {
  const eye = attempt(() => s.members[0].entity.getHeadLocation());
  if (!eye) return undefined;
  const at = s.members[0].entity.location, dimension = s.dimension;
  let best, near = Infinity;
  const consider = (e, limit) => {
    const d = flat(e.location, at);
    if (d >= near || d > limit || Math.abs(e.location.y - at.y) > 14 || !alive(e)) return;
    if (!attempt(() => clear(dimension, eye, e.getHeadLocation()))) return;
    best = e; near = d;
  };
  for (const p of dimension.getPlayers({ location: at, maxDistance: SEE_PLAYER })) {
    if (!canPlay(p) || attempt(() => p.getEffect("invisibility"))) continue;
    consider(p, p.isSneaking && s.phase === "march" ? SEE_SNEAKING : SEE_PLAYER);
  }
  for (const family of ["zombie", "udaw_squad", "irongolem", "villager"]) {
    for (const e of dimension.getEntities({ families: [family], excludeFamilies: ["inanimate"], location: at, maxDistance: SEE_MOB, closest: 3 })) consider(e, SEE_MOB);
  }
  return best;
}

/** Actualiza a quien vigilan: si lo ven, desde cuando no y donde estaba. */
function watch(s) {
  s.enemySeen = false;
  if (s.enemy && (!alive(s.enemy) || s.enemy.dimension.id !== s.dimension.id || (s.enemy.typeId === "minecraft:player" && !canPlay(s.enemy)))) s.enemy = undefined;
  if (s.enemy && flat(s.enemy.location, s.members[0].entity.location) > LOSE) s.enemy = undefined;
  if (s.enemy) {
    const head = s.enemy.getHeadLocation();
    // Con que lo vea uno de ellos basta
    s.enemySeen = s.members.some((m) => attempt(() => clear(s.dimension, m.entity.getHeadLocation(), head)));
    if (s.enemySeen) { s.lastSeen = head; s.seenAt = s.age; }
  }
  if (!s.enemySeen) {
    const other = findEnemy(s);
    if (other) { s.enemy = other; s.enemySeen = true; s.lastSeen = other.getHeadLocation(); s.seenAt = s.age; }
  }
}
const hiddenFor = (s) => s.age - s.seenAt;
const nearest = (s, of = s.members) => (s.enemy ? Math.min(...of.map((m) => flat(m.entity.location, s.enemy.location))) : Infinity);

// ───────── Ordenes ─────────
function enter(s, phase) { s.phase = phase; s.since = s.age; }

function enlist(m, event) {
  if (!m.drilled) { order(m, `udaw:post_${m.slot}`); m.drilled = true; }
  order(m, event);
}

/** Vuelve a su IA normal, cargado o recargando segun estuviera. */
function release(m) {
  m.drilled = false;
  order(m, loaded(m) ? "udaw:release_loaded" : "udaw:release_empty");
}

function march(s) {
  enter(s, "march");
  s.enemy = undefined;
  const lead = s.members[0].entity.location;
  s.at = { x: lead.x, y: lead.y, z: lead.z };
  for (const m of s.members) enlist(m, "udaw:march");
}

function form(s) {
  enter(s, "form");
  const enemy = s.lastSeen;
  const all = s.members.map((m) => m.entity.location);
  s.at = { x: all.reduce((n, l) => n + l.x, 0) / all.length, y: s.members[0].entity.location.y, z: all.reduce((n, l) => n + l.z, 0) / all.length };
  s.heading = Math.atan2(enemy.z - s.at.z, enemy.x - s.at.x);
  lineUp(s);
  for (const m of s.members) {
    m.set = false;
    enlist(m, "udaw:hurry");
    movePost(m, m.place);
  }
  sound(s.members[0].entity.location, s.dimension, "mob.pillager.idle", 1.6, 0.8);
}

/** Quieto en su puesto, mirando al enemigo. */
function halt(m) {
  m.set = true;
  order(m, "udaw:stand");
  if (loaded(m)) pose(m, 4); else order(m, "udaw:fired");
}

function skirmish(s) {
  enter(s, "skirmish");
  for (const m of s.members) release(m);
}

/** Todos los puestos en el enemigo: la mirada los sigue a el. */
function lookAtEnemy(s) {
  const to = s.enemySeen ? s.enemy.getHeadLocation() : s.lastSeen;
  for (const m of s.members) if (m.drilled && m.set) movePost(m, { x: to.x, y: to.y - 0.3, z: to.z });
}

function signal(s) {
  enter(s, "aim");
  const officer = s.members[0];
  enlist(officer, "udaw:stand");
  officer.set = true;
  pose(officer, 5);
  s.cut = false;
  sound(officer.entity.location, s.dimension, "mob.pillager.celebrate", 2, 0.75);
}

function volley(s) {
  s.cut = true;
  pose(s.members[0], 6);
  sound(s.members[0].entity.location, s.dimension, "mob.pillager.hurt", 1.6, 0.7);
  const target = s.enemySeen ? s.enemy : undefined;
  for (const m of s.members) {
    if (m.slot === 0 || !loaded(m)) continue;
    system.runTimeout(() => attempt(() => { if (alive(m.entity) && m.drilled) shoot(m.entity, target?.isValid ? target.getHeadLocation() : s.lastSeen); }), 4 + Math.floor(Math.random() * 4));
  }
}

/** La recarga, el humo y el ruido los pone pillager.js al ver nacer la bala. */
function shoot(entity, at) {
  const { muzzle } = muzzleOf(entity);
  const far = Math.hypot(at.x - muzzle.x, at.z - muzzle.z);
  const off = () => (Math.random() - 0.5) * 2 * (0.25 + far * 0.035);
  const d = { x: at.x + off() - muzzle.x, y: at.y - 0.4 + off() * 0.6 + far * 0.015 - muzzle.y, z: at.z + off() - muzzle.z };
  const k = 3 / (Math.hypot(d.x, d.y, d.z) || 1);
  const bullet = entity.dimension.spawnEntity(BULLET, muzzle);
  const projectile = bullet.getComponent("minecraft:projectile");
  projectile.owner = entity;
  projectile.shoot({ x: d.x * k, y: d.y * k, z: d.z * k });
}

// ───────── Granada ─────────
function throwGrenade(s) {
  const m = s.members.find((q) => q.slot !== 0 && q.set && q.drilled && loaded(q) && !q.busy);
  const at = s.lastSeen;
  if (!m || !at) return;
  const far = flat(m.entity.location, at);
  if (far < GRENADE_RANGE[0] || far > GRENADE_RANGE[1]) return;
  s.nextGrenade = s.age + GRENADE_EVERY;
  m.busy = true;
  pose(m, 5);
  system.runTimeout(() => attempt(() => { if (alive(m.entity) && m.drilled) toss(m.entity, at); }), 12);
  system.runTimeout(() => { m.busy = false; if (alive(m.entity) && m.drilled && loaded(m)) pose(m, 4); }, 24);
}

function toss(soldier, at) {
  const { x, y, z } = soldier.location, dimension = soldier.dimension;
  const from = { x, y: y + 2.1, z };
  const spread = () => (Math.random() - 0.5) * 2;
  const grenade = dimension.spawnEntity(GRENADE, from);
  grenade.applyImpulse(lob(from, { x: at.x + spread(), y: at.y - 1.4, z: at.z + spread() }, 20));
  sound(from, dimension, "random.fuse", 1.4, 1);
  let left = FUSE;
  const timer = system.runInterval(() => {
    if (!grenade.isValid) { system.clearRun(timer); return; }
    const l = grenade.location;
    attempt(() => dimension.spawnParticle("minecraft:basic_smoke_particle", { x: l.x, y: l.y + 0.5, z: l.z }));
    left -= 2;
    if (left > 0) return;
    system.clearRun(timer);
    grenade.remove();
    // Hiere, pero no rompe lo que haya construido el jugador
    attempt(() => dimension.createExplosion({ x: l.x, y: l.y + 0.3, z: l.z }, 2, { breaksBlocks: false, causesFire: false, ...(soldier.isValid ? { source: soldier } : {}) }));
  }, 2);
}

// ───────── Fases ─────────
const PHASES = {
  march(s) {
    if (s.age % 10 === 0) {
      watch(s);
      if (s.enemy) { form(s); return; }
      steer(s);
    }
    // Si alguno se queda atras, los demas aflojan
    const f = forward(s);
    let lag = 0;
    for (const m of s.members) {
      const want = marchSlot(s, m, 0), l = m.entity.location;
      lag = Math.max(lag, (want.x - l.x) * f.x + (want.z - l.z) * f.z);
    }
    const pace = lag > 5 ? 0 : lag > 2 ? SPEED * 0.5 : SPEED;
    const x = s.at.x + f.x * pace * STEP, z = s.at.z + f.z * pace * STEP;
    const y = floorAt(s.dimension, x, z, s.at.y, 3, 4);
    if (pace && y !== undefined) { s.at = { x, y, z }; s.stuck = 0; } else s.stuck = (s.stuck ?? 0) + STEP;
    if (s.stuck > 120) {
      // Atascada: otra meta, desde donde este el oficial
      const l = s.members[0].entity.location, a = Math.random() * Math.PI * 2;
      s.at = { x: l.x, y: l.y, z: l.z };
      s.goal = { x: l.x + Math.cos(a) * 60, z: l.z + Math.sin(a) * 60 };
      s.stuck = 0;
    }
    if (s.age % 4 === 0) {
      for (const m of s.members) {
        const to = marchSlot(s, m, LEAD);
        movePost(m, { x: to.x, y: floorAt(s.dimension, to.x, to.z, s.at.y, 3, 4) ?? s.at.y, z: to.z });
      }
    }
    if (s.age % 20) return;
    const l = s.members[0].entity.location;
    const watched = s.dimension.getPlayers({ location: l, maxDistance: FAR }).length;
    if (!watched || (s.age - s.since > MAX_CALM && !s.dimension.getPlayers({ location: l, maxDistance: 40 }).length)) { disband(s); return; }
    if (flat(s.at, s.goal) < 6) {
      const f2 = forward(s);
      s.goal = { x: s.at.x + f2.x * 60, z: s.at.z + f2.z * 60 };
    }
  },

  form(s) {
    if (s.age % 6 === 0) watch(s);
    if (nearest(s) < TOO_CLOSE) { skirmish(s); return; }
    const spent = s.age - s.since;
    let ready = true;
    for (const m of s.members) {
      if (m.set) continue;
      if (flat(m.entity.location, m.place) < 1.1 || spent > FORM_MAX) halt(m); else ready = false;
    }
    lookAtEnemy(s);
    if (!ready || spent < FORM_MIN) return;
    if (s.members.every(loaded)) { signal(s); return; }
    release(s.members[0]);
    enter(s, "reload");
  },

  aim(s) {
    if (s.age % 6 === 0) watch(s);
    lookAtEnemy(s);
    const spent = s.age - s.since;
    if (!s.cut) {
      if (nearest(s) < TOO_CLOSE) { skirmish(s); return; }
      if (spent >= SIGNAL) volley(s);
      return;
    }
    if (spent < SIGNAL + AFTER_CUT) return;
    release(s.members[0]);              // el oficial cubre a los que recargan
    enter(s, "reload");
  },

  reload(s) {
    if (s.age % 6 === 0) watch(s);
    lookAtEnemy(s);
    const soldiers = s.members.filter((m) => m.slot !== 0);
    if (nearest(s, soldiers) < TOO_CLOSE) { skirmish(s); return; }
    if (!s.enemy) { if (hiddenFor(s) > 100) march(s); return; }
    if (hiddenFor(s) > HIDDEN_MAX) { skirmish(s); return; }
    if (hiddenFor(s) > GRENADE_AFTER && s.age >= s.nextGrenade) throwGrenade(s);
    if (!s.enemySeen || soldiers.some((m) => !loaded(m) || m.busy)) return;
    // Si el enemigo ha rodeado la linea o el oficial se ha ido lejos, otra vez a formar
    const to = Math.atan2(s.enemy.location.z - s.at.z, s.enemy.location.x - s.at.x) - s.heading;
    if (Math.cos(to) < 0.5 || flat(s.members[0].entity.location, s.at) > 9) form(s); else signal(s);
  },

  skirmish(s) {
    if (s.age % 10) return;
    watch(s);
    if (s.enemy) { if (s.age - s.since > SKIRMISH_MIN && s.enemySeen && nearest(s) > 9) form(s); return; }
    if (s.age - Math.max(s.seenAt, s.since) > 120) march(s);
  }
};

// ───────── Bajas ─────────
function drop(s, m) {
  s.members.splice(s.members.indexOf(m), 1);
  memberOf.delete(m.id);
  attempt(() => m.post.remove());
}

/** Sin oficial no hay orden: unos huyen y otros pelean por su cuenta. */
function rout(s) {
  patrols.delete(s);
  for (const m of s.members) {
    memberOf.delete(m.id);
    attempt(() => m.post.remove());
    if (Math.random() < FLEE_CHANCE) {
      order(m, "udaw:flee");
      system.runTimeout(() => { if (alive(m.entity)) release(m); }, FLEE_TICKS);
    } else release(m);
  }
}

/** Se pierde de vista: se van sin dejar nada. */
function disband(s) {
  patrols.delete(s);
  for (const m of s.members) {
    memberOf.delete(m.id);
    attempt(() => m.post.remove());
    attempt(() => m.entity.remove());
  }
}

system.runInterval(() => {
  for (const s of patrols) {
    try {
      s.age += STEP;
      for (const m of [...s.members]) if (!alive(m.entity)) drop(s, m);
      if (s.members[0]?.slot !== 0 || s.members.length < 2) { rout(s); continue; }
      PHASES[s.phase](s);
    } catch (e) {
      console.warn(`[patrulla] ${e}`);
      rout(s);
    }
  }
}, STEP);

// ───────── Aparicion ─────────
function findStart(player) {
  const at = player.location, view = player.getViewDirection();
  const heading = Math.atan2(view.z, view.x);
  for (let i = 0; i < 16; i++) {
    // Primero por los lados y la espalda: que no aparezca de la nada delante
    const angle = heading + (i % 2 ? 1 : -1) * (1.2 + Math.random() * 1.9);
    const far = between(SPAWN_AT);
    const x = at.x + Math.cos(angle) * far, z = at.z + Math.sin(angle) * far;
    const y = ground(player.dimension, x, z);
    if (y === undefined || Math.abs(y - at.y) > 20) continue;
    const room = [[2, 0], [-2, 0], [0, 2], [0, -2]].filter(([a, b]) => floorAt(player.dimension, x + a, z + b, y, 2, 2) !== undefined).length;
    if (room < 3) continue;
    return { at: { x, y, z }, far };
  }
  return undefined;
}

function muster(player) {
  const start = findStart(player);
  if (!start) return undefined;
  const { at, far } = start, dimension = player.dimension;
  const bend = Math.asin(between(PASS_AT) / far) * (Math.random() < 0.5 ? 1 : -1);
  const heading = Math.atan2(player.location.z - at.z, player.location.x - at.x) + bend;
  const s = {
    dimension, at, heading, members: [], phase: "march", age: 0, since: 0, seenAt: 0, nextGrenade: 0,
    goal: { x: at.x + Math.cos(heading) * ROUTE, z: at.z + Math.sin(heading) * ROUTE }
  };
  const soldiers = Math.round(between(SOLDIERS));
  for (let slot = 0; slot <= soldiers; slot++) {
    const to = marchSlot(s, { slot }, 0);
    to.y = floorAt(dimension, to.x, to.z, at.y, 3, 4);
    const spot = to.y === undefined ? at : to;
    const entity = dimension.spawnEntity(slot === 0 ? OFFICER : SOLDIER, spot);
    const post = dimension.spawnEntity(POST, spot);
    post.addTag(`udaw_post_${slot}`);
    entity.setRotation({ x: 0, y: (heading * 180) / Math.PI - 90 });
    const m = { id: entity.id, entity, post, slot, drilled: false };
    s.members.push(m);
    memberOf.set(entity.id, s);
  }
  patrols.add(s);
  // Los grupos con los que nacen se aplican primero
  system.runTimeout(() => attempt(() => { if (s.phase === "march" && patrols.has(s)) march(s); }), 2);
  // El cuerno, lejano y desde su lado (la grabacion vanilla ya viene a volumen 10)
  for (const p of dimension.getPlayers({ location: at, maxDistance: 90 })) {
    attempt(() => {
      const l = p.location, d = flat(at, l) || 1;
      p.playSound("raid.horn", { location: { x: l.x + ((at.x - l.x) / d) * 10, y: l.y + 1, z: l.z + ((at.z - l.z) / d) * 10 }, volume: 0.06, pitch: 0.9 });
    });
  }
  return s;
}

system.runInterval(() => {
  const time = world.getTimeOfDay();
  if (time < DAY[0] || time > DAY[1] || patrols.size || Math.random() >= CHANCE) return;
  const now = world.getAbsoluteTime();
  const next = world.getDynamicProperty(NEXT_KEY);
  // La primera no sale nada mas crear el mundo
  if (next === undefined) { world.setDynamicProperty(NEXT_KEY, now + COOLDOWN[0]); return; }
  // Si alguien atraso el reloj del mundo, la espera guardada no vale
  if (now < next && next - now <= COOLDOWN[1]) return;
  const ready = world.getAllPlayers().filter((p) => attempt(() => {
    if (!canPlay(p) || p.dimension.id !== "minecraft:overworld") return false;
    const at = p.location, roof = p.dimension.getTopmostBlock({ x: Math.floor(at.x), z: Math.floor(at.z) });
    if (!roof || roof.location.y > at.y + 12) return false;        // bajo tierra no la veria
    return !p.dimension.getEntities({ families: ["villager"], location: at, maxDistance: VILLAGE, closest: 1 }).length;
  }));
  const player = ready[Math.floor(Math.random() * ready.length)];
  if (player && attempt(() => muster(player))) world.setDynamicProperty(NEXT_KEY, now + Math.round(between(COOLDOWN)));
}, ROLL_EVERY);

// ───────── Avisos del mundo ─────────
try {
  // Un disparo desde lejos tambien los pone en guardia
  world.afterEvents.entityHurt.subscribe(({ hurtEntity, damageSource }) => {
    const s = memberOf.get(hurtEntity.id), by = damageSource.damagingEntity;
    if (!s || s.phase !== "march" || !by?.isValid) return;
    attempt(() => {
      if (!alive(by) || memberOf.has(by.id) || flat(by.location, hurtEntity.location) > LOSE) return;
      if (by.typeId === "minecraft:player" && !canPlay(by)) return;
      s.enemy = by; s.enemySeen = true; s.lastSeen = by.getHeadLocation(); s.seenAt = s.age;
      form(s);
    });
  });
  world.afterEvents.entityDie.subscribe(({ deadEntity, damageSource }) => {
    const s = memberOf.get(deadEntity.id);
    if (!s || s.members[0]?.id !== deadEntity.id) return;
    attempt(() => {
      const at = deadEntity.location;
      if (damageSource.damagingEntity?.typeId !== "minecraft:player") return;
      const loot = [new ItemStack("minecraft:gunpowder", 2 + Math.floor(Math.random() * 3)), new ItemStack("minecraft:iron_nugget", 4 + Math.floor(Math.random() * 5))];
      if (Math.random() < 0.25) loot.push(new ItemStack("udaw:iron_sable", 1));
      for (const item of loot) s.dimension.spawnItem(item, at);
    });
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to world.entityHurt/entityDie: ${error}`);
}

// Al cerrar el mundo se pierde la formacion: los que queden vuelven a su IA normal
function tidy(entity) {
  if (entity.typeId === POST || entity.typeId === GRENADE) { if (![...patrols].some((s) => s.members.some((m) => m.post.id === entity.id))) entity.remove(); return; }
  if ((entity.typeId !== SOLDIER && entity.typeId !== OFFICER) || memberOf.has(entity.id)) return;
  if (entity.getProperty("udaw:drill")) release({ entity });
  else if (!entity.getProperty("udaw:sentry")) entity.triggerEvent("udaw:resume");      // los de versiones anteriores no tenian este grupo
}
try {
  world.afterEvents.entityLoad.subscribe((ev) => { attempt(() => tidy(ev.entity)); });
} catch (error) {
  console.warn(`[event] Could not subscribe to world.entityLoad: ${error}`);
}
system.run(() => {
  for (const type of [POST, GRENADE, SOLDIER, OFFICER]) {
    attempt(() => { for (const e of world.getDimension("overworld").getEntities({ type })) attempt(() => tidy(e)); });
  }
});

try {
  system.afterEvents.scriptEventReceive.subscribe((ev) => {
    if (ev.id !== "udaw:patrol" || ev.sourceEntity?.typeId !== "minecraft:player") return;
    attempt(() => muster(ev.sourceEntity));
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to scriptEventReceive: ${error}`);
}
