/* Golem zombi: un zombi metido en el cascaron de un golem de hierro.
 *
 * El punetazo es del motor (behavior.delayed_attack); este script pone el golpe
 * sismico, la embestida, el lanzamiento de zombis, el rebote de las balas y el
 * aturdimiento. Un solo bucle recorre solo los golems vivos. */

import { world, system, EntityDamageCause, GameMode, MolangVariableMap } from "@minecraft/server";
import { isZombie, resolveAttacker } from "../globalVar/zombies.js";
import { impactDust } from "../fx.js";

const GOLEM = "udaw:zombie_golem";
const ANIM = "animation.zombie_golem.";

// ───────── Ajustes ─────────
const THINK_EVERY = 5;
const SIGHT = 26;
const REST = 30;                    // ticks entre un ataque especial y el siguiente
const STUN_TICKS = 60;              // 3 segundos
const STUN_IMMUNITY = 80;           // tras levantarse, las balas solo rebotan
const BOUNCE_CHANCE = 0.65;         // el resto lo aturden
const STUN_SHOT_DAMAGE = 0.5;       // parte del dano que entra con el tiro que aturde
const GRAB_RANGE = 6;
const DIG_UPS = 3;                  // zombis que puede sacar del suelo en toda su vida

const BULLETS = new Set(["udaw:bullet", "udaw:bullet2", "udaw:bullet3", "udaw:bullet_kalthoff", "udaw:bullet_lorenzoni", "udaw:musket_ball", "udaw:pillagerbullet"]);
const CANNONBALLS = new Set(["udaw:cannonbullet", "udaw:pillagercannonbullet"]);
// Los pesados no se dejan lanzar
const TOO_HEAVY = new Set([GOLEM, "udaw:zombie_ravager", "udaw:zombie_cuirassier"]);
const PREY = ["illager", "ravager", "villager", "irongolem", "snowgolem", "witch", "udaw_squad"];
const NOT_PREY = { excludeFamilies: ["zombie", "inanimate"], excludeTypes: ["minecraft:item", "minecraft:xp_orb", "minecraft:arrow"] };

// ───────── Utilidades ─────────
const golems = new Map();           // id -> estado
export const attempt = (fn) => { try { return fn(); } catch { return undefined; } };
export const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
export const dirTo = (a, b) => {
  const x = b.x - a.x, z = b.z - a.z, l = Math.hypot(x, z) || 1;
  return { x: x / l, z: z / l };
};
export const yawOf = (d) => (Math.atan2(-d.x, d.z) * 180) / Math.PI;
const play = (e, name, blendOutTime = 0.2) => attempt(() => e.playAnimation(ANIM + name, { controller: "udaw_golem", blendOutTime }));
const sound = (e, id, volume = 1.5, pitch = 1) => attempt(() => e.dimension.playSound(id, e.location, { volume, pitch }));
const sparks = (dim, at, direction) => attempt(() => {
  const vars = new MolangVariableMap();
  vars.setVector3("variable.direction", direction);
  dim.spawnParticle("udaw:gun_sparks", at, vars);
});
const face = (e, at) => e.setRotation({ x: 0, y: yawOf(dirTo(e.location, at)) });

function isFoe(e) {
  if (e.typeId === "minecraft:player") {
    const mode = e.getGameMode();
    return mode !== GameMode.Creative && mode !== GameMode.Spectator;
  }
  return PREY.some((family) => e.matches({ families: [family] }));
}
export const foes = (golem, r, at = golem.location) =>
  golem.dimension.getEntities({ ...NOT_PREY, location: at, maxDistance: r }).filter((e) => attempt(() => isFoe(e)));

export const hurt = (victim, golem, amount) =>
  attempt(() => victim.applyDamage(amount, { cause: EntityDamageCause.entityAttack, damagingEntity: golem }));
export const knock = (victim, d, h, v) => attempt(() => victim.applyKnockback({ x: d.x * h, z: d.z * h }, v));

/** Empieza un movimiento. Los pasos programados se anulan solos si algo lo corta. */
function begin(s, name, ticks) {
  const move = { name };
  s.move = move;
  s.golem.triggerEvent("udaw:busy");
  move.after = (delay, fn) => system.runTimeout(() => {
    if (s.move !== move || !s.golem.isValid) return;
    try { fn(); } catch (e) { console.warn(`[golem] ${e}`); }
  }, delay);
  if (ticks) move.after(ticks, () => finish(s));
  return move;
}

function finish(s) {
  s.move = undefined;
  s.next = system.currentTick + REST;
  attempt(() => s.golem.triggerEvent("udaw:free"));
}

// ───────── 1) Golpe sismico ─────────
// Onda por el suelo: saltando a tiempo se esquiva
function slam(s) {
  const { golem } = s;
  const move = begin(s, "slam", 38);
  play(golem, "slam");
  sound(golem, "mob.irongolem.throw", 2, 0.5);
  move.after(18, () => {
    const c = golem.location, f = golem.getViewDirection();
    sound(golem, "random.explode", 1.5, 0.7);
    sound(golem, "mob.irongolem.hit", 2, 0.5);
    impactDust(golem.dimension, { x: c.x + f.x * 1.8, y: c.y + 0.1, z: c.z + f.z * 1.8 });
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      impactDust(golem.dimension, { x: c.x + Math.cos(a) * 3.6, y: c.y + 0.1, z: c.z + Math.sin(a) * 3.6 });
    }
    for (const v of foes(golem, 5.5)) {
      if (!v.isOnGround || Math.abs(v.location.y - c.y) > 2) continue;
      hurt(v, golem, Math.round(12 - flat(c, v.location)));
      knock(v, dirTo(c, v.location), 1.2, 0.65);
    }
  });
}

// ───────── 2) Embestida ─────────
// Si no encuentra a nadie y choca con un muro, se aturde el solo
function charge(s, target) {
  const { golem } = s;
  const move = begin(s, "charge");
  face(golem, target.location);
  play(golem, "windup");
  sound(golem, "cuirassier_charge", 1.5, 0.6);
  move.after(22, () => {
    const d = dirTo(golem.location, target.isValid ? target.location : { x: golem.location.x + golem.getViewDirection().x, z: golem.location.z + golem.getViewDirection().z });
    const yaw = yawOf(d), hit = new Set();
    let n = 0, last, blocked = 0;
    play(golem, "charge");
    const run = system.runInterval(() => {
      if (s.move !== move || !golem.isValid) { system.clearRun(run); return; }
      const at = golem.location;
      blocked = last && flat(at, last) < 0.08 ? blocked + 1 : 0;
      last = at;
      if (blocked >= 3) {
        system.clearRun(run);
        impactDust(golem.dimension, { x: at.x + d.x, y: at.y + 1.2, z: at.z + d.z });
        sound(golem, "random.explode", 1, 1.2);
        stun(s);
        return;
      }
      if (n++ >= 30) { system.clearRun(run); move.after(8, () => finish(s)); return; }
      const v = golem.getVelocity();
      golem.setRotation({ x: 0, y: yaw });
      golem.applyImpulse({ x: d.x * 0.5 - v.x, y: 0, z: d.z * 0.5 - v.z });
      if (n % 5 === 0) {
        sound(golem, "mob.irongolem.walk", 2, 0.6);
        impactDust(golem.dimension, at);
      }
      for (const victim of foes(golem, 2.3)) {
        if (hit.has(victim.id)) continue;
        hit.add(victim.id);
        hurt(victim, golem, 11);
        knock(victim, d, 2.4, 0.55);
        sound(golem, "mob.irongolem.hit", 2, 0.7);
      }
    }, 1);
  });
}

// ───────── 3) Lanzar un zombi ─────────
const AIR_DRAG = 0.91, GRAVITY = 0.08, FALL_DRAG = 0.98;

/** Velocidad inicial para caer sobre `to` en `ticks`, con el rozamiento del aire. */
export function lob(from, to, ticks) {
  const reach = (1 - AIR_DRAG ** ticks) / (1 - AIR_DRAG);
  let fallen = 0, speed = 0, lift = 0, gain = 1;
  for (let i = 0; i < ticks; i++) {
    fallen += speed; lift += gain;
    speed = (speed - GRAVITY) * FALL_DRAG; gain *= FALL_DRAG;
  }
  return { x: (to.x - from.x) / reach, y: (to.y - from.y - fallen) / lift, z: (to.z - from.z) / reach };
}

const throwable = (golem) => golem.dimension
  .getEntities({ families: ["zombie"], location: golem.location, maxDistance: GRAB_RANGE })
  .filter((z) => !TOO_HEAVY.has(z.typeId) && isZombie(z) && !z.getComponent("minecraft:riding"))
  .sort((a, b) => flat(a.location, golem.location) - flat(b.location, golem.location))[0];

function hurl(s, target, found) {
  const { golem } = s, dim = golem.dimension;
  const move = begin(s, "throw", 56);
  face(golem, (found ?? target).location);
  play(golem, "throw");
  let ammo = found;
  if (!ammo) {
    // No hay ninguno cerca: saca uno de debajo de la tierra
    s.digUps++;
    const f = golem.getViewDirection(), at = golem.location;
    const hole = { x: at.x + f.x * 1.8, y: at.y, z: at.z + f.z * 1.8 };
    impactDust(dim, hole);
    sound(golem, "dig.gravel", 2, 0.6);
    ammo = dim.spawnEntity("udaw:zombiecomun", hole);
  }
  s.held = ammo;
  move.after(9, () => {
    if (!ammo.isValid) return;
    const from = ammo.location, at = golem.location;
    ammo.applyImpulse(lob(from, { x: at.x, y: at.y + 3, z: at.z }, 6));
    sound(golem, "mob.irongolem.throw", 1.5, 0.7);
  });
  move.after(14, () => { if (ammo.isValid) golem.getComponent("minecraft:rideable")?.addRider(ammo); });
  for (const w of [16, 24, 32]) move.after(w, () => { if (target.isValid) face(golem, target.location); });
  move.after(36, () => {
    if (!drop(s) || !target.isValid) return;
    const f = dirTo(golem.location, target.location), at = golem.location;
    const from = { x: at.x + f.x * 1.3, y: at.y + 3, z: at.z + f.z * 1.3 };
    const goal = target.location, lead = target.getVelocity();
    const ticks = Math.round(12 + flat(from, goal) * 0.5);
    goal.x += lead.x * ticks * 0.6; goal.z += lead.z * ticks * 0.6;
    ammo.teleport(from, { facingLocation: goal });
    ammo.clearVelocity();
    ammo.applyImpulse(lob(from, goal, ticks));
    ammo.addEffect("resistance", ticks + 20, { amplifier: 4, showParticles: false });
    sound(golem, "mob.irongolem.throw", 2, 0.8);
    follow(golem, ammo);
  });
}

/** Suelta al zombi que lleva encima. Devuelve si seguia ahi. */
function drop(s) {
  const zombie = s.held;
  s.held = undefined;
  if (!zombie?.isValid) return false;
  attempt(() => s.golem.getComponent("minecraft:rideable")?.ejectRider(zombie));
  return true;
}

/** El zombi volador golpea a quien pille en el aire o donde caiga. */
function follow(golem, zombie) {
  let n = 0;
  const run = system.runInterval(() => {
    if (!zombie.isValid || !golem.isValid || n++ > 60) { system.clearRun(run); return; }
    if (n < 3) return;
    const at = zombie.location;
    const landed = n > 5 && zombie.isOnGround;
    const hits = foes(golem, landed ? 2.4 : 1.7, at);
    if (!landed && !hits.length) return;
    system.clearRun(run);
    impactDust(zombie.dimension, at);
    sound(zombie, "mob.irongolem.hit", 1.2, 1.2);
    const v = zombie.getVelocity(), l = Math.hypot(v.x, v.z) || 1;
    for (const victim of hits) {
      hurt(victim, golem, 7);
      knock(victim, { x: v.x / l, z: v.z / l }, 1.1, 0.4);
    }
  }, 1);
}

// ───────── Balas ─────────
function stun(s) {
  drop(s);
  const { golem } = s;
  s.stunnedUntil = system.currentTick + STUN_TICKS;
  s.stunSafeUntil = s.stunnedUntil + STUN_IMMUNITY;
  const move = begin(s, "stun", STUN_TICKS);
  play(golem, "stun");
  sound(golem, "mob.irongolem.crack", 2, 0.8);
  move.after(20, () => sound(golem, "mob.zombie.hurt", 1, 0.8));
}

const bulletOf = (source) => {
  for (const e of [source.damagingProjectile, source.damagingEntity]) {
    const id = attempt(() => e?.typeId);
    if (BULLETS.has(id) || CANNONBALLS.has(id)) return id;
  }
  return undefined;
};

try {
  world.beforeEvents.entityHurt.subscribe((ev) => {
    const s = golems.get(ev.hurtEntity.id);
    if (!s || ev.damageSource.cause !== EntityDamageCause.projectile) return;
    const now = system.currentTick;
    if (now < s.stunnedUntil) return;            // aturdido no tiene defensa
    const bullet = bulletOf(ev.damageSource);
    if (!bullet) return;
    const heavy = CANNONBALLS.has(bullet);
    if (!heavy && (now < s.stunSafeUntil || Math.random() < BOUNCE_CHANCE)) {
      ev.cancel = true;
      system.run(() => { if (s.golem.isValid) bounce(s); });
      return;
    }
    if (!heavy) ev.damage *= STUN_SHOT_DAMAGE;
    s.stunnedUntil = now + STUN_TICKS;           // desde ya: una rafaga no lo aturde dos veces
    system.run(() => { if (s.golem.isValid) stun(s); });
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to world.beforeEvents.entityHurt: ${error}`);
}

function bounce(s) {
  const { golem } = s;
  const at = golem.location, f = golem.getViewDirection();
  const side = Math.random() - 0.5;
  sparks(golem.dimension, { x: at.x + f.x * 0.9 - f.z * side, y: at.y + 1.3 + Math.random() * 0.8, z: at.z + f.z * 0.9 + f.x * side }, { x: f.x + side, y: 0.5, z: f.z - side });
  sound(golem, "random.anvil_land", 0.6, 1.7 + Math.random() * 0.3);
  if (!s.move) play(golem, "bounce");
}

// ───────── Punetazo: levanta por los aires ─────────
try {
  world.afterEvents.entityHurt.subscribe((ev) => {
    const golem = ev.damageSource.damagingEntity;
    const s = golem && golems.get(golem.id);
    if (!s || s.move || !golem.isValid || !ev.hurtEntity.isValid || ev.damageSource.cause !== EntityDamageCause.entityAttack) return;
    knock(ev.hurtEntity, dirTo(golem.location, ev.hurtEntity.location), 0.7, 0.7);
    sound(golem, "mob.irongolem.throw", 1.5, 0.8);
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to world.entityHurt: ${error}`);
}

// ───────── Cerebro ─────────
function think(s) {
  const { golem } = s, now = system.currentTick;
  if (s.move || now < s.next) return;
  const near = foes(golem, SIGHT);
  if (!near.length) return;
  const at = golem.location;
  let target = near[0];
  for (const e of near) if (flat(e.location, at) < flat(target.location, at)) target = e;
  const d = flat(target.location, at), dy = Math.abs(target.location.y - at.y);
  const ready = (name) => now >= (s.cooldown[name] ?? 0);
  const options = [];
  if (d < 4.5 && dy < 2 && golem.isOnGround && ready("slam")) {
    const crowd = near.filter((e) => flat(e.location, at) < 5).length;
    options.push(["slam", 2 + crowd * 2, 140, () => slam(s)]);
  }
  if (d >= 6 && d <= 17 && dy < 2.5 && ready("charge")) options.push(["charge", 4, 200, () => charge(s, target)]);
  if (d >= 6 && d <= 24 && ready("throw")) {
    const ammo = throwable(golem);
    if (ammo || (s.digUps < DIG_UPS && golem.isOnGround)) options.push(["throw", ammo ? 6 : 3, 180, () => hurl(s, target, ammo)]);
  }
  // Cuerpo a cuerpo manda el punetazo: el golpe sismico no sale siempre que puede
  if (!options.length || (d < 4.5 && Math.random() > 0.25)) return;
  let roll = Math.random() * options.reduce((sum, o) => sum + o[1], 0);
  const [name, , cooldown, run] = options.find((o) => (roll -= o[1]) <= 0) ?? options[0];
  s.cooldown[name] = now + cooldown;
  run();
}

function register(golem) {
  if (golem.typeId !== GOLEM || golems.has(golem.id)) return golems.get(golem.id);
  const s = { golem, cooldown: {}, next: system.currentTick + 40, stunnedUntil: 0, stunSafeUntil: 0, digUps: 0 };
  golems.set(golem.id, s);
  // Si el mundo se cerro a mitad de un ataque, se habria quedado inmovil
  attempt(() => golem.triggerEvent("udaw:free"));
  return s;
}

/** Sale del suelo (oleadas) o se levanta del sitio donde cayo el golem. */
export function golemEntrance(golem, animation) {
  const s = register(golem);
  if (!s) return;
  begin(s, "entrance", 50);
  play(golem, animation);
  sound(golem, "mob.irongolem.crack", 2, 0.6);
  impactDust(golem.dimension, golem.location);
}

system.runInterval(() => {
  for (const [id, s] of golems) {
    if (!s.golem.isValid) { golems.delete(id); continue; }
    try { think(s); } catch (e) { console.warn(`[golem] ${e}`); }
  }
}, THINK_EVERY);

try {
  world.afterEvents.entitySpawn.subscribe((ev) => { attempt(() => register(ev.entity)); });
  world.afterEvents.entityLoad.subscribe((ev) => { attempt(() => register(ev.entity)); });
} catch (error) {
  console.warn(`[event] Could not subscribe to world.entitySpawn/entityLoad: ${error}`);
}
// Al recargar los scripts con golems ya cargados
system.run(() => {
  for (const id of ["overworld", "nether", "the_end"]) {
    attempt(() => { for (const e of world.getDimension(id).getEntities({ type: GOLEM })) register(e); });
  }
});

// ───────── Origen: un zombi se mete en el golem que acaban de matar ─────────
// Vale cualquier no muerto (esqueletos, ahogados, el jinete...), pero no la lava
// ni las caidas, para no estropear las granjas de hierro.
const UNDEAD_FAMILIES = ["undead", "udaw_halloween_boss"];
export const isUndead = (e) => !!e && (isZombie(e) || !!attempt(() => UNDEAD_FAMILIES.some((f) => e.matches({ families: [f] }))));
try {
  world.afterEvents.entityDie.subscribe((ev) => {
    if (ev.deadEntity.typeId === GOLEM) {
      const s = golems.get(ev.deadEntity.id);
      if (s) { s.move = undefined; drop(s); golems.delete(ev.deadEntity.id); }
      return;
    }
    if (ev.deadEntity.typeId !== "minecraft:iron_golem" || !isUndead(resolveAttacker(ev.damageSource))) return;
    attempt(() => {
      const { dimension, location } = ev.deadEntity;
      const yaw = ev.deadEntity.getRotation().y;
      const pilot = dimension.getEntities({ families: ["zombie"], location, maxDistance: 12, excludeFamilies: ["inanimate"] })
        .filter((z) => !TOO_HEAVY.has(z.typeId) && !z.typeId.includes("corpse") && !z.nameTag)
        .sort((a, b) => flat(a.location, location) - flat(b.location, location))[0];
      if (!pilot) return;
      system.runTimeout(() => attempt(() => {
        if (pilot.isValid) pilot.applyImpulse(lob(pilot.location, { x: location.x, y: location.y + 1, z: location.z }, 9));
      }), 11);
      system.runTimeout(() => attempt(() => {
        if (!pilot.isValid) return;
        pilot.remove();
        const golem = dimension.spawnEntity(GOLEM, location);
        golem.setRotation({ x: 0, y: yaw });
        golemEntrance(golem, "awaken");
      }), 20);
    });
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to world.entityDie: ${error}`);
}
