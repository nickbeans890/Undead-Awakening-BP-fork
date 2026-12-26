/* La reconquista: una caravana lleva suministros a una aldea y pide escolta.
 *
 * Solo pasa con el vortice cerrado. El carro lo mueve el script; los cinco soldados
 * persiguen cada uno a su puesto invisible (udaw:patrol_post con la etiqueta
 * udaw_escort_N), igual que la patrulla. Al pelear los suelta y vuelven a su IA.
 *
 *   plan   espera lejos de la aldea; el carro aun no existe (se guarda en el mundo)
 *   wait   el carro ya esta ahi, parado, hasta que alguien se acerca
 *   road   camina mientras haya alguien cerca
 *   fight  hay enemigos: se para
 *   open   ha llegado: vende, y los soldados se quedan de guardia
 *
 * Una aldea a la que llego una caravana queda protegida: no aparecen zombis en ella.
 *
 * Para probarla: /scriptevent udaw:caravan (cerca de una aldea) */

import { world, system, GameMode, ItemStack, Difficulty, EntityInitializationCause } from "@minecraft/server";
import { t } from "../i18n.js";
import { woodSplinters } from "../fx.js";
import { isZombie } from "../globalVar/zombies.js";
import { isSilent } from "../silence.js";
import { isVortexSealed, withArea, column } from "./fortress.js";
import { floorAt, ground } from "./patrol.js";

const CART = "udaw:caravan";
const POST = "udaw:patrol_post";
const PLAN_KEY = "udaw:caravan_plan", NEXT_KEY = "udaw:caravan_next", VILLAGES_KEY = "udaw:villages";
const STATE = "udaw:caravan", HOME = "udaw:garrison";
const ESCORT = "udaw_escort", MEMBER = "udaw_caravan", GARRISON = "udaw_garrison", AMBUSHER = "udaw_ambush";

// ───────── Ajustes ─────────
const ROLL_EVERY = 1200, CHANCE = 0.25;
const COOLDOWN = [96000, 144000];       // de cuatro a seis dias de juego
const FIRST = 24000;                    // un dia despues de cerrar el vortice
const DAY = [500, 6500];
const REACH = 260;                      // la aldea, a esta distancia de algun jugador
const AWAY = [140, 190];                // de donde sale, respecto a la aldea
const WAITS = 11000;                    // si nadie va, se marcha
const CALL_EVERY = 800;
const APPEAR = 44;
const WAKE = 9;
const COMPANY = 26;                     // sin nadie a esta distancia, espera
const ALONE = 90, ALONE_MAX = 4800;

const SPEED = 0.105;                    // bloques por tick
const ARRIVED = 15, GOOD_ENOUGH = 36;
const THREAT = 14, CLEAR_OF = 17, CALM = 50, FIGHT_MAX = 1400;
const AMBUSH_AT = [0.25, 0.55, 0.82];
const AMBUSH = [4, 5, 7];
const KINDS = ["udaw:zombiecomun", "udaw:zombiecomun", "udaw:zombiecomun", "udaw:zombie_lance", "udaw:zombierange"];
const GUARDS = [["udaw:pikeman", 4.7, -1.3], ["udaw:swordman", 4.7, 1.3], ["udaw:musketeer", 0, -2.4], ["udaw:musketeer", 0, 2.4], ["udaw:pikeman", -4, 0]];
const LEAD = 2.5;
const STAYS = 24000;
const HERO = 48000;                     // mejores precios, dos dias
const VILLAGE_RADIUS = 44;              // sin zombis nuevos
const GARRISON_MAX = 6, GARRISON_LEASH = 30;
const WALK_HOME = 5;                    // numero de puesto de los que vuelven a su aldea

const attempt = (fn) => { try { return fn(); } catch { return undefined; } };
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const between = ([a, b]) => a + Math.random() * (b - a);
const overworld = () => world.getDimension("overworld");
const turnTo = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const people = () => overworld().getPlayers().filter((p) => p.getGameMode() !== GameMode.Spectator);
const closest = (at) => Math.min(Infinity, ...people().map((p) => flat(p.location, at)));
const health = (e) => e.getComponent("minecraft:health");
const order = (e, event) => attempt(() => e.triggerEvent(event));
const later = (range) => world.setDynamicProperty(NEXT_KEY, world.getAbsoluteTime() + Math.round(between(range)));

let run;                                // la caravana cargada
let plan;                               // la que espera sin haber aparecido
let planning = false;

// ───────── Aldeas ─────────
let villages;
const known = () => (villages ??= attempt(() => JSON.parse(world.getDynamicProperty(VILLAGES_KEY) ?? "[]")) ?? []);
const saveVillages = () => world.setDynamicProperty(VILLAGES_KEY, JSON.stringify(known()));

/** Apunta la aldea en la que esta el jugador: la mision necesita saber adonde ir. */
function survey(player) {
  const list = player.dimension.getEntities({ type: "minecraft:villager_v2", location: player.location, maxDistance: 40 });
  if (list.length < 3) return;
  const mid = list.reduce((m, e) => ({ x: m.x + e.location.x / list.length, z: m.z + e.location.z / list.length }), { x: 0, z: 0 });
  if (known().some((v) => flat(v, mid) < 72)) return;
  const l = list.sort((a, b) => flat(a.location, mid) - flat(b.location, mid))[0].location;
  known().push({ x: Math.floor(l.x), y: Math.floor(l.y), z: Math.floor(l.z) });
  if (villages.length > 24) villages.splice(Math.max(0, villages.findIndex((v) => !v.safe)), 1);
  saveVillages();
}

const safeVillageAt = (at) => known().find((v) => v.safe && flat(v, at) < VILLAGE_RADIUS && Math.abs(v.y - at.y) < 40);

// ───────── La llamada ─────────
const loadPlan = () => (plan === undefined ? (plan = attempt(() => JSON.parse(world.getDynamicProperty(PLAN_KEY))) ?? null) : plan);
function setPlan(next) { plan = next; world.setDynamicProperty(PLAN_KEY, next ? JSON.stringify(next) : undefined); }

function heading(from, to) {
  const dx = to.x - from.x, dz = to.z - from.z;
  return t(`udaw.direction.${Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? "este" : "oeste") : dz > 0 ? "sur" : "norte"}`);
}
const invited = (at) => people().filter((p) => flat(p.location, at) < REACH + AWAY[1]);

/** El cuerno, desde su lado, y por donde queda. */
function call(first) {
  for (const p of invited(plan)) {
    attempt(() => {
      const l = p.location, d = flat(l, plan) || 1, where = t("udaw.caravan.where", heading(l, plan), Math.round(d / 10) * 10);
      if (first) p.sendMessage({ rawtext: [...t("udaw.caravan.call").rawtext, { text: " " }, ...where.rawtext] });
      else p.onScreenDisplay.setActionBar(where);
      p.playSound("horn.call.0", { location: { x: l.x + ((plan.x - l.x) / d) * 10, y: l.y + 1, z: l.z + ((plan.z - l.z) / d) * 10 }, volume: 0.35, pitch: 0.9 });
    });
  }
}

/** Busca un sitio seco del que salir y lo anuncia. Devuelve si lo encontro. */
async function prepare(village) {
  planning = true;
  try {
    for (let i = 0; i < 10; i++) {
      const a = Math.random() * Math.PI * 2, far = between(AWAY);
      const spot = { x: Math.round(village.x + Math.cos(a) * far), y: 64, z: Math.round(village.z + Math.sin(a) * far) };
      const c = await withArea("caravan", { from: spot, to: spot }, (d) => column(d, spot.x, spot.z));
      if (!c || c.wet || c.home || Math.abs(c.y - village.y) > 30) continue;
      setPlan({ x: spot.x, y: c.y + 1, z: spot.z, village, until: world.getAbsoluteTime() + WAITS });
      call(true);
      return true;
    }
    return false;
  } finally { planning = false; }
}

/** La aldea mas cercana a un jugador; antes las que aun no estan protegidas. */
function pickVillage(players, far = REACH) {
  const reach = (v) => Math.min(...players.map((p) => flat(p.location, v)));
  return known().filter((v) => reach(v) < far).sort((a, b) => !!a.safe - !!b.safe || reach(a) - reach(b))[0];
}

function waitForSomeone() {
  const now = world.getAbsoluteTime();
  if (now > plan.until || plan.until - now > WAITS) {
    for (const p of invited(plan)) attempt(() => p.sendMessage(t("udaw.caravan.gone")));
    setPlan(null);
    return;
  }
  if (closest(plan) < APPEAR) { appear(); return; }
  if (system.currentTick % CALL_EVERY < 20) call(false);
}

function appear() {
  const dimension = overworld();
  for (let i = 0; i < 14; i++) {
    const at = { x: plan.x + (Math.random() - 0.5) * i * 2.5, z: plan.z + (Math.random() - 0.5) * i * 2.5 };
    const y = ground(dimension, at.x, at.z);
    if (y === undefined) continue;
    const { village } = plan, angle = Math.atan2(village.z - at.z, village.x - at.x);
    const cart = dimension.spawnEntity(CART, { ...at, y });
    run = begin(cart, { village, total: flat(at, village), ambush: 0, phase: "wait" }, angle);
    GUARDS.forEach(([type], slot) => {
      const to = place(run, slot, 0), spot = { ...to, y: floorAt(dimension, to.x, to.z, y, 3, 4) ?? y };
      enlist(run, dimension.spawnEntity(type, spot), slot);
    });
    keep(run);
    setPlan(null);
    return;
  }
  if ((plan.tries = (plan.tries ?? 0) + 1) > 8) setPlan(null);
}

// ───────── El carro y su gente ─────────
function begin(cart, saved, angle) {
  const { x, y, z } = cart.location;
  return { cart, ...saved, heading: angle, at: { x, y, z }, y, tilt: 0, guards: [], age: 0, calm: 0, since: 0, alone: 0, best: Infinity, record: Infinity, bestAt: 0, blocked: 0, ignore: 0 };
}
const keep = (s) => attempt(() => s.cart.setDynamicProperty(STATE, JSON.stringify({ village: s.village, total: s.total, ambush: s.ambush, phase: s.phase, until: s.until, heading: s.heading })));

function enlist(s, entity, slot) {
  entity.addTag(MEMBER);
  entity.setDynamicProperty("udaw:escort_slot", slot);
  s.guards.push({ entity, slot });
  // Los grupos con los que nace se aplican primero
  system.runTimeout(() => { if (run === s && s.phase !== "fight" && s.phase !== "open") march(s); }, 3);
}

function march(s) {
  for (const g of s.guards) {
    if (!g.entity.isValid) continue;
    g.entity.addTag(ESCORT);                                         // squad.js los deja en paz
    // Lo que squad.js supiera de ellos ya no vale
    for (const key of ["udaw:captain", "udaw:mount_enabled"]) attempt(() => g.entity.setDynamicProperty(key, false));
    attempt(() => g.entity.setDynamicProperty("udaw:squad", undefined));
    order(g.entity, `udaw:escort_${g.slot}`);
  }
}
function release(s) {
  for (const g of s.guards) attempt(() => { g.entity.removeTag(ESCORT); order(g.entity, "udaw:escort_end"); });
}
function dropPosts(s) { for (const g of s.guards) { attempt(() => g.post?.remove()); g.post = undefined; } }

/** El sitio de cada uno alrededor del carro. */
function place(s, slot, lead) {
  const [, along, aside] = GUARDS[slot], f = { x: Math.cos(s.heading), z: Math.sin(s.heading) };
  return { x: s.at.x + f.x * (along + lead) - f.z * aside, y: s.at.y, z: s.at.z + f.z * (along + lead) + f.x * aside };
}
function movePosts(s, lead) {
  for (const g of s.guards) {
    const to = place(s, g.slot, lead);
    to.y = floorAt(s.cart.dimension, to.x, to.z, s.at.y, 3, 4) ?? s.at.y;
    if (g.post?.isValid) { attempt(() => g.post.teleport(to)); continue; }
    g.post = attempt(() => s.cart.dimension.spawnEntity(POST, to));
    attempt(() => g.post.addTag(`${ESCORT}_${g.slot}`));
  }
}

const say = (s, message, range = 48) => { for (const p of people()) if (flat(p.location, s.at) < range) attempt(() => p.onScreenDisplay.setActionBar(message)); };
const left = (s) => Math.max(0, Math.round((flat(s.at, s.village) - ARRIVED) / 5) * 5);
const report = (s) => { const h = health(s.cart); say(s, t("udaw.caravan.road", left(s), Math.ceil(h.currentValue), Math.round(h.effectiveMax))); };

// ───────── El camino ─────────
/** Por donde puede ir el carro: suelo firme, o agua que pueda vadear. */
function roadAt(s, x, z, y) {
  const wide = s.climb ? Math.min(40, 12 * (s.blocked - 2)) : 3, floor = floorAt(s.cart.dimension, x, z, y, wide, wide + 2);
  if (floor !== undefined) return { y: floor, wet: false };
  for (let h = Math.floor(y) + wide; h >= Math.floor(y) - wide - 2; h--) {
    const b = attempt(() => s.cart.dimension.getBlock({ x: Math.floor(x), y: h, z: Math.floor(z) }));
    if (!b) return undefined;
    if (b.isAir) continue;
    if (b.isLiquid && /water/.test(b.typeId)) return { y: h + 0.4, wet: true };
    if (s.climb && !b.isLiquid) return { y: h + 1, wet: true };      // por encima de lo que haya
    return undefined;
  }
  return undefined;
}

function steer(s) {
  let goal = Math.atan2(s.village.z - s.at.z, s.village.x - s.at.x);
  if (s.detour && s.age < s.detour.until) goal = s.detour.angle;
  let best, score = -Infinity;
  const ford = s.blocked > 1 ? 0 : 3;                              // al agua, solo si no hay otro paso
  for (const turn of [0, 0.3, -0.3, 0.7, -0.7, 1.2, -1.2, 1.8, -1.8, 2.6, -2.6]) {
    if (s.climb && Math.abs(turn) > 0.7) continue;
    const a = goal + turn, c = Math.cos(a), n = Math.sin(a);
    let y = s.at.y, reach = 0;
    for (const d of [2, 4, 6, 9]) {
      const next = roadAt(s, s.at.x + c * d, s.at.z + n * d, y);
      if (!next) break;
      // El carro ocupa sitio a los lados
      if (d <= 4 && [1, -1].some((k) => !roadAt(s, s.at.x + c * d - n * k, s.at.z + n * d + c * k, next.y))) break;
      y = next.y;
      reach = next.wet ? Math.max(reach, d - ford) : d;
    }
    const value = reach - Math.abs(turn) * 1.6 - Math.abs(turnTo(a - s.heading)) * 0.7;
    if (reach > 0 && value > score) { best = a; score = value; }
  }
  s.open = best !== undefined;
  if (s.open) s.aim = best;
}

/** Si lleva un rato sin acercarse, da un rodeo; y si tampoco, pasa por encima. */
function unstick(s) {
  const d = flat(s.at, s.village);
  if (d < s.record - 4) { s.record = d; s.blocked = 0; s.climb = false; }          // mas cerca que nunca: ya ha pasado
  if (d < s.best - 2) { s.best = d; s.bestAt = s.age; return; }
  if (s.age - s.bestAt < 260) return;
  s.bestAt = s.age;
  s.blocked++;
  const side = s.blocked % 2 ? 1 : -1;
  s.climb = s.blocked > 3;
  s.detour = s.climb ? undefined : { angle: Math.atan2(s.village.z - s.at.z, s.village.x - s.at.x) + side * (1 + Math.random() * 0.8), until: s.age + 170 };
  if (s.detour) s.best = d + 20;
}

/** Lleva el carro a donde deberia estar. Con impulsos: asi se mueve sin tirones. */
function drive(s, moving) {
  const { cart } = s;
  if (moving && s.open) {
    s.heading += Math.max(-0.045, Math.min(0.045, turnTo((s.aim ?? s.heading) - s.heading)));
    const pace = Math.cos(turnTo((s.aim ?? s.heading) - s.heading)) > 0.5 ? SPEED : SPEED * 0.3;
    s.at.x += Math.cos(s.heading) * pace;
    s.at.z += Math.sin(s.heading) * pace;
  }
  if (s.age % 4 === 0) {
    // Altura e inclinacion: lo que haya bajo la mula y bajo el carro
    const c = Math.cos(s.heading), n = Math.sin(s.heading);
    const front = roadAt(s, s.at.x + c * 1.6, s.at.z + n * 1.6, s.at.y)?.y ?? s.at.y, back = roadAt(s, s.at.x - c * 1.2, s.at.z - n * 1.2, s.at.y)?.y ?? s.at.y;
    const mid = roadAt(s, s.at.x, s.at.z, s.at.y)?.y ?? s.at.y;
    s.at.y = mid;
    s.goalY = (front + back + mid) / 3;
    const tilt = Math.max(-28, Math.min(28, (Math.atan2(front - back, 2.8) * 180) / Math.PI));
    if (Math.abs(tilt - s.tilt) > 1) attempt(() => cart.setProperty("udaw:tilt", (s.tilt = tilt)));
  }
  if (s.rolling !== (moving && s.open)) attempt(() => cart.setProperty("udaw:rolling", (s.rolling = !!(moving && s.open))));
  s.y += ((s.goalY ?? s.at.y) - s.y) * 0.18;
  const l = cart.location, v = cart.getVelocity(), pull = (goal, now) => Math.max(-0.4, Math.min(0.4, (goal - now) * 0.35));
  if (flat(l, s.at) > 6 || Math.abs(l.y - s.y) > 6) attempt(() => cart.teleport({ x: s.at.x, y: s.y, z: s.at.z }));
  else cart.applyImpulse({ x: pull(s.at.x, l.x) - v.x, y: pull(s.y, l.y) - v.y, z: pull(s.at.z, l.z) - v.z });
  if (s.age % 2 === 0) cart.setRotation({ x: 0, y: (s.heading * 180) / Math.PI - 90 });
}

// ───────── Los ataques ─────────
function enemies(s, range) {
  return s.cart.dimension.getEntities({ families: ["monster"], excludeFamilies: ["inanimate"], location: s.at, maxDistance: range })
    .filter((e) => Math.abs(e.location.y - s.at.y) < 5 && (health(e)?.currentValue ?? 0) > 0);
}

/** Salen del suelo a los dos lados del camino. */
function ambush(s) {
  const extra = Math.max(0, people().filter((p) => flat(p.location, s.at) < 40).length - 1);
  const count = Math.min(13, AMBUSH[s.ambush] + extra * 2), { dimension } = s.cart;
  s.ambush++;
  let out = 0;
  for (let i = 0; i < count * 3 && out < count; i++) {
    const a = s.heading + (i % 2 ? 1 : -1) * between([0.35, 1.2]), r = between([11, 17]);
    const x = s.at.x + Math.cos(a) * r, z = s.at.z + Math.sin(a) * r, y = floorAt(dimension, x, z, s.at.y, 6, 8);
    if (y === undefined) continue;
    const e = attempt(() => dimension.spawnEntity(KINDS[out % KINDS.length], { x, y, z }));
    if (!e) continue;
    out++;
    e.addTag(AMBUSHER);
    attempt(() => e.playAnimation("animation.zombie.spawn"));
    attempt(() => e.addEffect("slowness", 60, { amplifier: 250, showParticles: false }));
  }
  if (!out) return;
  attempt(() => dimension.playSound("mob.zombie.say", s.at, { volume: 2, pitch: 0.7 }));
  say(s, t("udaw.caravan.ambush"));
  fight(s);
}

function fight(s) {
  if (s.phase === "fight") return;
  s.phase = "fight";
  s.since = s.age;
  s.calm = 0;
  attempt(() => s.cart.dimension.playSound("mob.horse.angry", s.at, { volume: 1.4, pitch: 0.75 }));
  release(s);
}

function goOn(s) {
  s.phase = "road";
  s.bestAt = s.age;
  march(s);
  report(s);
  keep(s);
}

// ───────── La llegada ─────────
function cargo(share) {
  const some = (id, a, b) => { const n = Math.round(between([a, b]) * share); return n > 0 ? [new ItemStack(id, n)] : []; };
  return [...some("minecraft:gunpowder", 10, 18), ...some("minecraft:iron_nugget", 24, 40), ...some("minecraft:emerald", 8, 14), ...some("minecraft:bread", 6, 12), ...some("udaw:oil_bottle", 2, 4), ...some("minecraft:golden_apple", 1, 2)];
}

function arrive(s) {
  s.phase = "open";
  s.until = world.getAbsoluteTime() + STAYS;
  release(s);
  dropPosts(s);
  order(s.cart, "udaw:open");
  const { dimension } = s.cart, h = health(s.cart), share = 0.4 + 0.6 * (h.currentValue / h.effectiveMax);
  for (const item of cargo(share)) attempt(() => dimension.spawnItem(item, { x: s.at.x, y: s.at.y + 1, z: s.at.z }));
  // Se queda de guardia quien quepa; el resto se ira con el carro
  let posted = dimension.getEntities({ tags: [GARRISON], location: s.village, maxDistance: 64 }).length;
  for (const g of s.guards) {
    if (!g.entity.isValid || posted >= GARRISON_MAX) continue;
    posted++;
    g.entity.removeTag(MEMBER);
    g.entity.addTag(GARRISON);
    g.entity.setDynamicProperty(HOME, JSON.stringify(s.village));
  }
  s.guards = [];
  const village = known().find((v) => flat(v, s.village) < 8);
  if (village && !village.safe) { village.safe = true; saveVillages(); }
  attempt(() => dimension.playSound("block.bell.hit", s.at, { volume: 3, pitch: 1 }));
  for (const p of people()) {
    if (flat(p.location, s.at) > 64) continue;
    attempt(() => p.sendMessage(t("udaw.caravan.arrived")));
    attempt(() => p.addEffect("village_hero", HERO, { amplifier: 0, showParticles: false }));
  }
  keep(s);
}

function leave(s) {
  const { dimension } = s.cart;
  for (const e of dimension.getEntities({ tags: [MEMBER], location: s.at, maxDistance: 64 })) attempt(() => e.remove());
  dropPosts(s);
  attempt(() => s.cart.remove());
  if (run === s) run = undefined;
}

// ───────── Cada tick ─────────
function step(s) {
  if (!s.cart.isValid) { dropPosts(s); run = undefined; return; }       // se ha descargado: volvera con entityLoad
  s.age++;
  const slow = s.age % 10 === 0;
  if (s.phase === "open") {
    drive(s, false);
    if (s.age % 100 === 0 && (world.getAbsoluteTime() > s.until || s.until - world.getAbsoluteTime() > STAYS) && closest(s.at) > 40) leave(s);
    return;
  }
  const near = slow || s.near === undefined ? (s.near = closest(s.at)) : s.near;
  if (s.phase === "wait") {
    drive(s, false);
    if (slow) movePosts(s, 0.6);
    if (near < WAKE) { goOn(s); attempt(() => s.cart.dimension.playSound("mob.villager.yes", s.at, { volume: 1.2 })); }
  } else if (s.phase === "road") {
    if (s.age % 10 === 5) steer(s);
    const moving = near < COMPANY;
    if (moving && slow) unstick(s); else if (!moving) s.bestAt = s.age;
    drive(s, moving);
    if (s.age % 4 === 0) movePosts(s, moving && s.open ? LEAD : 0.6);
    if (moving && s.age % 44 === 0) attempt(() => s.cart.dimension.playSound("mob.horse.breathe", s.at, { volume: 0.5, pitch: 0.8 }));
    if (s.age % 300 === 0) { if (moving) report(s); else say(s, t("udaw.caravan.waits"), 90); keep(s); }
    if (slow) {
      s.guards = s.guards.filter((g) => g.entity.isValid || void attempt(() => g.post?.remove()));
      const d = flat(s.at, s.village);
      if (d < ARRIVED || (d < GOOD_ENOUGH && s.blocked > 1)) { arrive(s); return; }
      if (s.age > s.ignore && enemies(s, THREAT).length) { fight(s); return; }
      if (moving && s.ambush < AMBUSH_AT.length && 1 - d / s.total > AMBUSH_AT[s.ambush]) {
        if (isSilent() || world.getDifficulty() === Difficulty.Peaceful) s.ambush++; else ambush(s);
      }
    }
  } else if (s.phase === "fight") {
    drive(s, false);
    if (slow) {
      s.calm = enemies(s, CLEAR_OF).length ? 0 : s.calm + 10;
      const stale = s.age - s.since > FIGHT_MAX;                        // uno atrapado en una cueva no la para para siempre
      if (stale) s.ignore = s.age + 400;
      if (s.calm >= CALM || stale) goOn(s);
    }
  }
  if (slow) s.alone = near > ALONE ? s.alone + 10 : 0;
  if (s.alone > ALONE_MAX) leave(s);
}

system.runInterval(() => {
  if (!run) return;
  try { step(run); } catch (e) { console.warn(`[caravana] ${e}`); }
}, 1);

// ───────── La guardia de las aldeas ─────────
function guardVillages() {
  const seen = new Set();
  for (const p of people()) {
    for (const e of p.dimension.getEntities({ tags: [GARRISON], location: p.location, maxDistance: 96 })) {
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      attempt(() => {
        const home = JSON.parse(e.getDynamicProperty(HOME)), d = flat(e.location, home), walking = e.hasTag(ESCORT);
        const busy = e.dimension.getEntities({ families: ["monster"], location: e.location, maxDistance: 16, closest: 1 }).length > 0;
        const posts = e.dimension.getEntities({ type: POST, tags: [`${ESCORT}_${WALK_HOME}`], location: home, maxDistance: 3 });
        if (walking && (d < 9 || busy)) {
          e.removeTag(ESCORT);
          order(e, "udaw:escort_end");
          for (const q of posts) q.remove();
        } else if (!busy && d > GARRISON_LEASH + 14) {
          if (closest(e.location) > 24 || d > 70) e.teleport({ x: home.x + 0.5, y: home.y, z: home.z + 0.5 });
        } else if (!busy && d > GARRISON_LEASH) {
          if (!posts.length) e.dimension.spawnEntity(POST, { x: home.x + 0.5, y: home.y, z: home.z + 0.5 }).addTag(`${ESCORT}_${WALK_HOME}`);
          if (!walking) { e.addTag(ESCORT); order(e, `udaw:escort_${WALK_HOME}`); }
        }
      });
    }
  }
}

system.runInterval(() => {
  try {
    for (const p of people()) survey(p);
    guardVillages();
  } catch (e) { console.warn(`[caravana] ${e}`); }
}, 200);

system.runInterval(() => {
  try { if (!run && !planning && loadPlan()) waitForSomeone(); } catch (e) { console.warn(`[caravana] ${e}`); }
}, 20);

system.runInterval(() => {
  try {
    if (run || planning || loadPlan() || !isVortexSealed() || world.getDifficulty() === Difficulty.Peaceful) return;
    const now = world.getAbsoluteTime(), next = world.getDynamicProperty(NEXT_KEY), time = world.getTimeOfDay();
    if (next === undefined) { later([FIRST, FIRST]); return; }
    if ((now < next && next - now <= COOLDOWN[1]) || time < DAY[0] || time > DAY[1] || Math.random() >= CHANCE) return;
    const players = people(), village = players.length ? pickVillage(players) : undefined;
    if (village) prepare(village).then((found) => { if (found) later(COOLDOWN); }, (e) => console.warn(`[caravana] ${e}`));
  } catch (e) { console.warn(`[caravana] ${e}`); }
}, ROLL_EVERY);

// ───────── Avisos del mundo ─────────
/** Un carro que vuelve a cargarse: sigue por donde iba, con los que le queden. */
function adopt(cart) {
  if (cart.typeId !== CART || run?.cart.id === cart.id) return;
  const saved = attempt(() => JSON.parse(cart.getDynamicProperty(STATE)));
  // Uno puesto a mano, o que sobra
  if (!saved || (run && run.cart.isValid)) { cart.remove(); return; }
  if (saved.phase === "fight") saved.phase = "road";
  const s = run = begin(cart, saved, saved.heading ?? 0);
  s.open = false;
  if (s.phase === "open") { order(cart, "udaw:open"); return; }
  system.runTimeout(() => attempt(() => {
    if (run !== s || !cart.isValid) return;
    for (const e of cart.dimension.getEntities({ tags: [MEMBER], location: cart.location, maxDistance: 64 })) {
      const slot = e.getDynamicProperty("udaw:escort_slot");
      if (GUARDS[slot] && !s.guards.some((g) => g.slot === slot)) enlist(s, e, slot);
    }
  }), 20);
}
try {
  world.afterEvents.entityLoad.subscribe(({ entity }) => { attempt(() => adopt(entity)); });
} catch (error) {
  console.warn(`[event] Could not subscribe to world.entityLoad: ${error}`);
}
system.runTimeout(() => attempt(() => { for (const e of overworld().getEntities({ type: CART })) adopt(e); }), 20);

try {
  world.afterEvents.entityHurt.subscribe(({ hurtEntity, damageSource }) => {
    if (!run || run.phase === "wait" || run.phase === "open") return;
    attempt(() => {
      const mine = hurtEntity.id === run.cart.id;
      if (!mine && !run.guards.some((g) => g.entity.id === hurtEntity.id)) return;
      if (run.phase === "road" && damageSource.damagingEntity?.matches({ families: ["monster"] })) fight(run);
      if (!mine) return;
      woodSplinters(hurtEntity.dimension, { x: run.at.x, y: run.at.y + 1, z: run.at.z });
      const h = health(hurtEntity);
      if (h.currentValue > 0 && h.currentValue < h.effectiveMax * 0.4 && !run.warned) { run.warned = true; say(run, t("udaw.caravan.breaking")); }
    });
  });
  world.afterEvents.entityDie.subscribe(({ deadEntity }) => {
    const s = run;
    if (!s || deadEntity.id !== s.cart.id) return;
    run = undefined;
    release(s);
    dropPosts(s);
    for (const g of s.guards) attempt(() => g.entity.removeTag(MEMBER));
    if (s.phase === "open") return;
    const { dimension } = deadEntity;
    for (const item of cargo(0.3)) attempt(() => dimension.spawnItem(item, { x: s.at.x, y: s.at.y + 1, z: s.at.z }));
    for (const p of people()) if (flat(p.location, s.at) < 90) attempt(() => p.sendMessage(t("udaw.caravan.lost")));
  });
  // En una aldea protegida no nacen zombis. Los que aparecen solos lo hacen lejos de
  // todo jugador; los de un asedio o un evento llevan etiqueta
  world.afterEvents.entitySpawn.subscribe(({ entity, cause }) => {
    if (cause !== EntityInitializationCause.Spawned || !known().some((v) => v.safe) || !isZombie(entity)) return;
    system.run(() => attempt(() => {
      if (!entity.isValid || entity.dimension.id !== "minecraft:overworld" || entity.nameTag || entity.getTags().some((tag) => tag.startsWith("udaw_"))) return;
      if (safeVillageAt(entity.location) && closest(entity.location) > 22) entity.remove();
    }));
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to world.entityHurt/entityDie/entitySpawn: ${error}`);
}

try {
  system.afterEvents.scriptEventReceive.subscribe(({ id, sourceEntity }) => {
    if (id !== "udaw:caravan" || sourceEntity?.typeId !== "minecraft:player") return;
    attempt(() => {
      if (run?.cart.isValid) leave(run);
      setPlan(null);
      survey(sourceEntity);
      const village = pickVillage([sourceEntity], 600);
      if (!village) { sourceEntity.sendMessage(t("udaw.caravan.no_village")); return; }
      if (!planning) prepare(village).then((found) => { if (!found) sourceEntity.sendMessage(t("udaw.caravan.no_way")); });
    });
  }, { namespaces: ["udaw"] });
} catch (error) {
  console.warn(`[event] Could not subscribe to scriptEventReceive: ${error}`);
}
