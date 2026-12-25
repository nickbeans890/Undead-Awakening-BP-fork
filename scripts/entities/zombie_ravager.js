/* Ravager zombi: el propio ravager, que se vuelve a levantar.
 *
 * El mordisco es del motor (behavior.delayed_attack). Este script pone la embestida,
 * la cornada, el pisoton, la coz y el rugido. Las animaciones las elige el controlador
 * con udaw:move, que sigue el orden de MOVES (tools/generate-zombie-ravager.mjs, en el RP).
 *
 * Su punto debil es la embestida: si choca con un muro se queda aturdido y recibe mas dano. */

import { world, system } from "@minecraft/server";
import { isZombie, resolveAttacker } from "../globalVar/zombies.js";
import { impactDust } from "../fx.js";
import { attempt, dirTo, flat, foes, hurt, isUndead, knock, yawOf } from "./zombie_golem.js";

const RAVAGER = "udaw:zombie_ravager";
const MOVES = ["gore", "windup", "charge", "skid", "stun", "stomp", "kick", "roar", "awaken"];

// ───────── Ajustes ─────────
const THINK_EVERY = 5;
const SIGHT = 26;
const REST = 24;                    // ticks entre un ataque y el siguiente
const WINDUP = 26, RUN_TICKS = 38, RUN_SPEED = 0.55, STEER_TICKS = 6, STEER = 1.5;
const STUN_TICKS = 80, STUN_DAMAGE = 1.5;
const COOLDOWN = { gore: 90, charge: 170, stomp: 150, kick: 80, roar: 600 };

// ───────── Utilidades ─────────
const ravagers = new Map();         // id -> estado
const sound = (e, id, volume = 1.5, pitch = 1) => attempt(() => e.dimension.playSound(id, e.location, { volume, pitch }));
const look = (e, yaw) => e.setRotation({ x: 0, y: yaw });
const face = (e, at) => look(e, yawOf(dirTo(e.location, at)));
const ahead = (e) => { const f = e.getViewDirection(), l = Math.hypot(f.x, f.z) || 1; return { x: f.x / l, z: f.z / l }; };
const turn = (from, to) => ((to - from + 540) % 360 + 360) % 360 - 180;
const beyond = (at, d, r, y = 0.1) => ({ x: at.x + d.x * r, y: at.y + y, z: at.z + d.z * r });
/** 1 si `at` esta justo delante, -1 si esta justo detras. */
const facing = (e, at) => { const f = ahead(e), d = dirTo(e.location, at); return f.x * d.x + f.z * d.z; };

/** Empieza un movimiento. Los pasos programados se anulan solos si algo lo corta. */
function begin(s, name, ticks) {
  const { ravager } = s, move = { name };
  s.move = move;
  ravager.triggerEvent("udaw:busy");
  ravager.setProperty("udaw:move", MOVES.indexOf(name) + 1);
  move.after = (delay, fn) => system.runTimeout(() => {
    if (s.move !== move || !ravager.isValid) return;
    try { fn(); } catch (e) { console.warn(`[ravager] ${e}`); }
  }, delay);
  if (ticks) move.after(ticks, () => finish(s));
  return move;
}

function finish(s) {
  s.move = undefined;
  s.next = system.currentTick + REST;
  attempt(() => s.ravager.setProperty("udaw:move", 0));
  attempt(() => s.ravager.triggerEvent("udaw:free"));
}

// ───────── 1) Embestida ─────────
// Escarba el suelo y sale disparado. Al principio corrige un poco el rumbo; despues ya no puede girar
function charge(s, target) {
  const { ravager } = s, move = begin(s, "windup");
  face(ravager, target.location);
  sound(ravager, "mob.ravager.ambient", 2, 0.6);
  for (const w of [8, 16]) move.after(w, () => { sound(ravager, "dig.gravel", 1.6, 0.6); impactDust(ravager.dimension, beyond(ravager.location, ahead(ravager), 0.8)); });
  for (const w of [6, 12, 18, 24]) move.after(w, () => { if (target.isValid) face(ravager, target.location); });
  move.after(WINDUP, () => run(s, target));
}

function run(s, target) {
  const { ravager } = s, move = begin(s, "charge"), hit = new Set();
  let yaw = target.isValid ? yawOf(dirTo(ravager.location, target.location)) : yawOf(ahead(ravager));
  let n = 0, last, blocked = 0;
  sound(ravager, "mob.ravager.roar", 1.6, 0.9);
  const loop = system.runInterval(() => {
    if (s.move !== move || !ravager.isValid) { system.clearRun(loop); return; }
    const at = ravager.location;
    if (n < STEER_TICKS && target.isValid) {
      yaw += Math.max(-STEER, Math.min(STEER, turn(yaw, yawOf(dirTo(at, target.location)))));
    }
    const a = (yaw * Math.PI) / 180, d = { x: -Math.sin(a), z: Math.cos(a) };
    // Menos de media velocidad es un muro de frente; si solo lo roza, sigue
    blocked = last && flat(at, last) < RUN_SPEED / 2 ? blocked + 1 : 0;
    last = at;
    if (blocked >= 3) {
      system.clearRun(loop);
      crash(s, beyond(at, d, 1.4, 1.2), d);
      return;
    }
    if (n++ >= RUN_TICKS) { system.clearRun(loop); skid(s, d); return; }
    const v = ravager.getVelocity();
    look(ravager, yaw);
    ravager.applyImpulse({ x: d.x * RUN_SPEED - v.x, y: 0, z: d.z * RUN_SPEED - v.z });
    if (n % 5 === 0) {
      sound(ravager, "mob.ravager.step", 2, 0.7);
      impactDust(ravager.dimension, beyond(at, d, -0.8));
    }
    for (const victim of foes(ravager, 2, beyond(at, d, 0.7, 0))) {
      if (hit.has(victim.id)) continue;
      hit.add(victim.id);
      hurt(victim, ravager, 13);
      knock(victim, d, 2.6, 0.6);
      sound(ravager, "mob.ravager.bite", 2, 0.7);
    }
  }, 1);
}

function skid(s, d) {
  const { ravager } = s, move = begin(s, "skid", 14);
  sound(ravager, "dig.gravel", 2, 0.5);
  for (const w of [1, 3, 5]) move.after(w, () => {
    impactDust(ravager.dimension, beyond(ravager.location, d, 1));
    ravager.applyImpulse({ x: d.x * 0.12, y: 0, z: d.z * 0.12 });
  });
}

function crash(s, at, d) {
  const { ravager } = s;
  impactDust(ravager.dimension, at);
  impactDust(ravager.dimension, beyond(ravager.location, d, 1.2));
  sound(ravager, "random.explode", 1, 1.1);
  stun(s);
}

/** Se queda aturdido y, al recuperarse, ruge para quitarse de encima a quien se haya quedado cerca. */
function stun(s) {
  const { ravager } = s, move = begin(s, "stun");
  s.stunnedUntil = system.currentTick + STUN_TICKS;
  sound(ravager, "mob.ravager.stun", 2, 0.8);
  move.after(STUN_TICKS, () => {
    if (foes(ravager, 5).length) roar(s);
    else finish(s);
  });
}

// ───────── 2) Cornada ─────────
// Mete la cabeza por debajo y lanza hacia arriba lo que tenga delante
function gore(s, target) {
  const { ravager } = s, move = begin(s, "gore", 28);
  face(ravager, target.location);
  sound(ravager, "mob.ravager.ambient", 1.5, 0.9);
  move.after(6, () => { if (target.isValid) face(ravager, target.location); });
  move.after(12, () => {
    const d = ahead(ravager), at = ravager.location;
    sound(ravager, "mob.ravager.bite", 1.6, 0.7);
    for (const v of foes(ravager, 3.6)) {
      if (facing(ravager, v.location) < 0.5 || Math.abs(v.location.y - at.y) > 2.2) continue;
      hurt(v, ravager, 9);
      knock(v, d, 0.5, 0.95);
    }
  });
}

// ───────── 3) Pisoton ─────────
// La onda avanza en abanico hacia delante: se salta cuando llega
function stomp(s, target) {
  const { ravager } = s, move = begin(s, "stomp", 38), hit = new Set();
  face(ravager, target.location);
  sound(ravager, "mob.ravager.ambient", 2, 0.7);
  for (const w of [6, 12]) move.after(w, () => { if (target.isValid) face(ravager, target.location); });
  move.after(20, () => {
    const at = ravager.location, a = Math.atan2(ahead(ravager).z, ahead(ravager).x);
    sound(ravager, "random.explode", 1.5, 0.7);
    sound(ravager, "mob.ravager.step", 2, 0.5);
    [1.6, 3.6, 5.6, 7.6].forEach((r, i) => move.after(1 + i * 3, () => {
      const wide = i < 1 ? [0] : [-0.5, 0, 0.5];
      for (const w of wide) impactDust(ravager.dimension, beyond(at, { x: Math.cos(a + w), z: Math.sin(a + w) }, r));
      for (const v of foes(ravager, r + 1.2, at)) {
        const far = flat(v.location, at), d = dirTo(at, v.location);
        if (hit.has(v.id) || far < r - 1.2 || !v.isOnGround || Math.abs(v.location.y - at.y) > 1.6) continue;
        if (d.x * Math.cos(a) + d.z * Math.sin(a) < 0.7) continue;
        hit.add(v.id);
        hurt(v, ravager, 11 - i * 2);
        knock(v, d, 0.8, 0.6);
      }
    }));
  });
}

// ───────── 4) Coz ─────────
function kick(s) {
  const { ravager } = s, move = begin(s, "kick", 23);
  sound(ravager, "mob.ravager.ambient", 1.5, 1.1);
  move.after(10, () => {
    const at = ravager.location, d = ahead(ravager);
    sound(ravager, "mob.ravager.step", 2, 1);
    impactDust(ravager.dimension, beyond(at, d, -2, 0.6));
    for (const v of foes(ravager, 3.8)) {
      if (facing(ravager, v.location) > -0.4 || Math.abs(v.location.y - at.y) > 2) continue;
      hurt(v, ravager, 8);
      knock(v, { x: -d.x, z: -d.z }, 2.2, 0.5);
    }
  });
}

// ───────── 5) Rugido ─────────
// Aparta a quien este pegado y anima a los zombis de alrededor
function roar(s) {
  const { ravager } = s, move = begin(s, "roar", 46);
  s.cooldown.roar = system.currentTick + COOLDOWN.roar;
  move.after(12, () => {
    const at = ravager.location;
    sound(ravager, "mob.ravager.roar", 3, 0.7);
    for (let i = 0; i < 8; i++) impactDust(ravager.dimension, beyond(at, { x: Math.cos(i * Math.PI / 4), z: Math.sin(i * Math.PI / 4) }, 2.6));
    for (const v of foes(ravager, 4.5)) {
      hurt(v, ravager, 4);
      knock(v, dirTo(at, v.location), 2, 0.45);
    }
    for (const z of ravager.dimension.getEntities({ families: ["zombie"], location: at, maxDistance: 16 })) {
      if (z.id !== ravager.id && isZombie(z)) attempt(() => z.addEffect("speed", 120, { amplifier: 0, showParticles: false }));
    }
  });
}

// ───────── Cerebro ─────────
function think(s) {
  const { ravager } = s, now = system.currentTick;
  if (s.move || now < s.next || !ravager.isOnGround) return;
  const at = ravager.location;
  const near = foes(ravager, SIGHT).sort((a, b) => flat(a.location, at) - flat(b.location, at));
  if (!near.length) return;
  const target = near[0], d = flat(target.location, at), dy = Math.abs(target.location.y - at.y);
  const ready = (name) => now >= (s.cooldown[name] ?? 0);
  const front = facing(ravager, target.location);
  const options = [];
  if (d < 3.6 && dy < 2 && front < -0.4 && ready("kick")) options.push(["kick", 8, () => kick(s)]);
  if (d < 3.4 && dy < 2 && front > 0.3 && ready("gore")) options.push(["gore", 4, () => gore(s, target)]);
  if (d < 7 && dy < 1.6 && ready("stomp")) options.push(["stomp", 2, () => stomp(s, target)]);
  if (d >= 6 && d <= 18 && dy < 2.5 && ready("charge")) options.push(["charge", 6, () => charge(s, target)]);
  if (d < 14 && ready("roar")) options.push(["roar", 1, () => roar(s)]);
  // De cerca manda el mordisco, salvo que lo tenga detras
  if (!options.length || (d < 3.6 && front > -0.4 && Math.random() > 0.3)) return;
  let roll = Math.random() * options.reduce((sum, o) => sum + o[1], 0);
  const [name, , go] = options.find((o) => (roll -= o[1]) <= 0) ?? options[0];
  s.cooldown[name] = now + COOLDOWN[name];
  go();
}

function register(ravager) {
  if (ravager.typeId !== RAVAGER || ravagers.has(ravager.id)) return ravagers.get(ravager.id);
  const s = { ravager, cooldown: { roar: system.currentTick + 100 }, next: 0, stunnedUntil: 0 };
  ravagers.set(ravager.id, s);
  // Si el mundo se cerro a mitad de un ataque, se habria quedado inmovil
  finish(s);
  return s;
}

/** Se levanta de donde cayo. Tambien es su entrada en las oleadas. */
export function ravagerEntrance(ravager) {
  const s = register(ravager);
  if (!s) return;
  const { dimension, location } = ravager, move = begin(s, "awaken", 70);
  attempt(() => dimension.spawnParticle("udaw:veteran_souls", { x: location.x, y: location.y + 0.3, z: location.z }));
  sound(ravager, "mob.ravager.ambient", 1.6, 0.5);
  move.after(28, () => { sound(ravager, "mob.ravager.step", 2, 0.6); impactDust(dimension, ravager.location); });
  move.after(56, () => sound(ravager, "mob.ravager.celebrate", 2, 0.6));
}

system.runInterval(() => {
  for (const [id, s] of ravagers) {
    if (!s.ravager.isValid) { ravagers.delete(id); continue; }
    try { think(s); } catch (e) { console.warn(`[ravager] ${e}`); }
  }
}, THINK_EVERY);

const listen = (name, signal, fn, options) => {
  try { options ? signal.subscribe(fn, options) : signal.subscribe(fn); } catch (error) { console.warn(`[event] Could not subscribe to ${name}: ${error}`); }
};
listen("entitySpawn", world.afterEvents.entitySpawn, (ev) => { attempt(() => register(ev.entity)); });
listen("entityLoad", world.afterEvents.entityLoad, (ev) => { attempt(() => register(ev.entity)); });
// Al recargar los scripts con ravagers ya cargados
system.run(() => {
  for (const id of ["overworld", "nether", "the_end"]) {
    attempt(() => { for (const e of world.getDimension(id).getEntities({ type: RAVAGER })) register(e); });
  }
});

// Aturdido no tiene defensa
listen("beforeEvents.entityHurt", world.beforeEvents.entityHurt, (ev) => {
  const s = ravagers.get(ev.hurtEntity.id);
  if (s && system.currentTick < s.stunnedUntil) ev.damage *= STUN_DAMAGE;
});
// Como al ravager normal, un escudo puede dejarlo aturdido
listen("dataDrivenEntityTrigger", world.afterEvents.dataDrivenEntityTrigger, (ev) => {
  const s = ravagers.get(ev.entity.id);
  if (s && !s.move) attempt(() => stun(s));
}, { entityTypes: [RAVAGER], eventTypes: ["udaw:blocked"] });

// ───────── Origen: el ravager al que matan los no muertos se vuelve a levantar ─────────
listen("entityDie", world.afterEvents.entityDie, (ev) => {
  const { deadEntity: dead, damageSource } = ev;
  if (dead.typeId === RAVAGER) {
    const s = ravagers.get(dead.id);
    if (s) { s.move = undefined; ravagers.delete(dead.id); }
    return;
  }
  if (dead.typeId !== "minecraft:ravager" || !isUndead(resolveAttacker(damageSource))) return;
  attempt(() => {
    const { dimension, location, nameTag } = dead, { y } = dead.getRotation();
    // Cuando el cuerpo del ravager acaba de caer y desaparece
    system.runTimeout(() => attempt(() => {
      const ravager = dimension.spawnEntity(RAVAGER, location);
      look(ravager, y);
      if (nameTag) ravager.nameTag = nameTag;
      ravagerEntrance(ravager);
    }), 20);
  });
});
