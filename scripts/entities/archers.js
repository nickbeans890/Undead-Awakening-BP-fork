/* Zombis arqueros e incendiario trabajando juntos.
 *   - Tres o mas arqueros cerca sueltan una lluvia de flechas donde estas: un circulo
 *     en el suelo avisa y da tiempo a salir. A cubierto no la intentan.
 *   - Con un incendiario al lado, sus flechas salen ardiendo.
 *   - Un incendiario que muere ardiendo deja un charco de fuego (no quema bloques). */

import { world, system } from "@minecraft/server";
import { dangerRing } from "../fx.js";
import { attempt, begin, burning, eachTick, face, flat, herd, isFire, preyOf, riding, sound } from "./zombie_kit.js";

const ARCHER = "udaw:zombierange", IGNITER = "udaw:zombie_igniter";
const GROUP = 3, GROUP_RANGE = 12, MAX_GROUP = 6;
const RANGE = [9, 30];
const COOLDOWN = [340, 520];
const DRAW = 26, FALL_AT = 46;          // suelta las flechas; empiezan a caer
const RADIUS = 3.2, PER_ARCHER = 6, FALL_HEIGHT = 13, FALL_SPEED = 1.3, FALL_TICKS = 16;
const ARROW_LIFE = 60;                  // las que quedan clavadas se retiran
const LIGHT_RANGE = 7;

const POOL_RADIUS = 2, POOL_TICKS = 120, POOL_BURN = 3;

// ───────── Incendiario ─────────
const igniters = herd(IGNITER, { think(s) { s.burning = burning(s.entity); } });

const litBy = (dimension, at) => [...igniters.values()].some(({ entity }) => entity.isValid && entity.dimension.id === dimension.id && flat(entity.location, at) < LIGHT_RANGE && Math.abs(entity.location.y - at.y) < 4);

function firePool(dimension, at) {
  attempt(() => dimension.playSound("mob.ghast.fireball", at, { volume: 1, pitch: 0.8 }));
  eachTick((n) => {
    for (let i = 0; i < 3; i++) {
      const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * POOL_RADIUS;
      attempt(() => dimension.spawnParticle("minecraft:basic_flame_particle", { x: at.x + Math.cos(a) * r, y: at.y + 0.1, z: at.z + Math.sin(a) * r }));
    }
    if (n % 5 === 0) for (const e of attempt(() => dimension.getEntities({ location: at, maxDistance: POOL_RADIUS, excludeTypes: ["minecraft:item", "minecraft:xp_orb"], excludeFamilies: ["inanimate"] })) ?? []) {
      if (Math.abs(e.location.y - at.y) < 1.2 && !e.isInWater) attempt(() => e.setOnFire(POOL_BURN, true));
    }
    if (n % 20 === 0) attempt(() => dimension.playSound("fire.fire", at, { volume: 1.2 }));
    return n * 2 < POOL_TICKS;
  }, 2);
}

// ───────── Lluvia de flechas ─────────
const openSky = (target) => !attempt(() => target.dimension.getBlockFromRay(target.getHeadLocation(), { x: 0, y: 1, z: 0 }, { maxDistance: FALL_HEIGHT + 3, includePassableBlocks: false, includeLiquidBlocks: false }));

/** `flight`: retirarla a los tantos ticks. */
function arrow(owner, dimension, at, velocity, fiery, flight) {
  const a = dimension.spawnEntity("minecraft:arrow", at);
  const projectile = a.getComponent("minecraft:projectile");
  if (owner.isValid) projectile.owner = owner;
  projectile.shoot(velocity);
  if (fiery) attempt(() => a.setOnFire(10, false));
  system.runTimeout(() => { if (a.isValid) a.remove(); }, flight);
}

function volley(group, target) {
  const { dimension } = target, at = target.location;
  const fiery = group.some((s) => litBy(dimension, s.entity.location));
  dangerRing(dimension, at, RADIUS, (FALL_AT + FALL_TICKS) / 20);
  attempt(() => dimension.playSound("crossbow.loading.start", at, { volume: 2, pitch: 0.7 }));
  for (const s of group) {
    const { entity } = s;
    const move = begin(s, "volley", 1, DRAW + 14);
    face(entity, at);
    move.after(DRAW, () => {
      const from = entity.getHeadLocation(), f = entity.getViewDirection();
      sound(entity, "random.bow", 1.4, 0.8);
      // Estas dos solo se ven subir: las que caen son otras
      for (let i = 0; i < 2; i++) arrow(entity, dimension, { x: from.x, y: from.y + 0.6, z: from.z }, { x: f.x * 0.5 + (Math.random() - 0.5) * 0.3, y: 2.2, z: f.z * 0.5 + (Math.random() - 0.5) * 0.3 }, fiery, 12);
      system.runTimeout(() => {
        for (let i = 0; i < PER_ARCHER; i++) system.runTimeout(() => attempt(() => {
          const a = Math.random() * Math.PI * 2, r = i ? Math.random() * RADIUS : 0.3;       // la primera, al centro
          arrow(entity, dimension, { x: at.x + Math.cos(a) * r, y: at.y + FALL_HEIGHT, z: at.z + Math.sin(a) * r }, { x: 0, y: -FALL_SPEED, z: 0 }, fiery, ARROW_LIFE);
        }), i * 3);
      }, FALL_AT - DRAW);
    });
  }
}

const archers = herd(ARCHER, {
  every: 20,
  think(s, now) {
    const { entity } = s;
    if (riding(entity)) return;
    const target = preyOf(s, RANGE[1]);
    if (!target || flat(entity.location, target.location) < RANGE[0]) return;
    const group = [s];
    for (const o of archers.values()) {
      if (group.length >= MAX_GROUP) break;
      if (o === s || o.move || now < o.next || !o.entity.isValid || o.entity.dimension.id !== entity.dimension.id) continue;
      if (flat(o.entity.location, entity.location) <= GROUP_RANGE && !riding(o.entity)) group.push(o);
    }
    if (group.length < GROUP || !openSky(target)) return;
    const next = now + COOLDOWN[0] + Math.random() * (COOLDOWN[1] - COOLDOWN[0]);
    for (const o of group) o.next = next;
    volley(group, target);
  }
});

// Flechas normales: el incendiario se las enciende al salir
try {
  world.afterEvents.entitySpawn.subscribe((ev) => {
    if (!igniters.size || attempt(() => ev.entity.typeId) !== "minecraft:arrow") return;
    const flying = ev.entity;
    system.run(() => attempt(() => {
      const owner = flying.isValid && flying.getComponent("minecraft:projectile")?.owner;
      if (owner && archers.has(owner.id) && litBy(owner.dimension, owner.location)) flying.setOnFire(10, false);
    }));
  });
  // Que una flecha ardiendo prenda no depende de como la dispararan
  world.afterEvents.projectileHitEntity.subscribe((ev) => {
    if (ev.projectile?.typeId !== "minecraft:arrow" || !ev.source || !archers.has(ev.source.id) || !burning(ev.projectile)) return;
    attempt(() => ev.getEntityHit().entity?.setOnFire(4, true));
  });
  world.afterEvents.entityHurt.subscribe((ev) => {
    const s = igniters.get(ev.hurtEntity.id);
    if (s && isFire(ev.damageSource.cause)) s.burnedAt = system.currentTick;
  });
  world.afterEvents.entityDie.subscribe((ev) => {
    const s = igniters.get(ev.deadEntity.id);
    if (!s) return;
    igniters.delete(ev.deadEntity.id);
    if (s.burning || isFire(ev.damageSource.cause) || system.currentTick - (s.burnedAt ?? -99) < 30) attempt(() => firePool(ev.deadEntity.dimension, ev.deadEntity.location));
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to world events: ${error}`);
}
