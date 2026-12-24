/* Zombi TNT (udaw:zombietnt): algunos lanzan el barril encendido en vez de llevarlo
 * hasta ti, y siguen a punetazos. Si a uno con barril le alcanza el fuego, revienta
 * casi en el acto y se lleva por delante a los suyos. El fusible de cerca es del motor. */

import { world, system } from "@minecraft/server";
import { corpseLook } from "../corpse.js";
import { dangerRing } from "../fx.js";
import { lob } from "./zombie_golem.js";
import { attempt, begin, burning, eachTick, face, finish, flat, herd, isFire, preyOf, riding, sees, sound } from "./zombie_kit.js";

const BARREL = "udaw:tnt_barrel";
const THROWER_CHANCE = 0.4;
const RANGE = [8, 15];
const THROW_TICKS = 34, RELEASE = 20, FLIGHT = 24;
const FUSE = 46;                        // desde que lo suelta
const BARREL_POWER = 3, BODY_POWER = 4;
const FIZZ = 8;                         // aviso cuando le da el fuego

const spread = () => (Math.random() - 0.5) * 1.6;

/** El mismo dano siempre; los bloques solo si la regla mobGriefing lo permite. */
function explode(dimension, at, power, source) {
  attempt(() => dimension.createExplosion(at, power, { breaksBlocks: world.gameRules.mobGriefing, causesFire: false, source: source?.isValid ? source : undefined }));
}

function hurl(s, target) {
  const { entity } = s, { dimension } = entity;
  const move = begin(s, "throw", 1, THROW_TICKS);
  face(entity, target.location);
  sound(entity, "random.fuse", 1.4, 1);
  sound(entity, "mob.zombie.say", 1.4, 0.8);
  move.after(RELEASE - 6, () => { if (target.isValid) face(entity, target.location); });
  move.after(RELEASE, () => {
    if (!s.armed) return;
    const goal = target.isValid ? target.location : { x: entity.location.x + entity.getViewDirection().x * 10, y: entity.location.y, z: entity.location.z + entity.getViewDirection().z * 10 };
    const from = { x: entity.location.x, y: entity.location.y + 2.2, z: entity.location.z };
    const at = { x: goal.x + spread(), y: goal.y, z: goal.z + spread() };
    disarm(s);
    const barrel = dimension.spawnEntity(BARREL, from);
    barrel.applyImpulse(lob(from, at, FLIGHT));
    sound(entity, "mob.irongolem.throw", 1, 1.2);
    eachTick((n) => {
      if (!barrel.isValid) return false;
      const here = barrel.location;
      attempt(() => dimension.spawnParticle("minecraft:basic_flame_particle", { x: here.x, y: here.y + 0.8, z: here.z }));
      // Avisa donde ha quedado
      if (n === FLIGHT + 2) dangerRing(dimension, here, BARREL_POWER, 1);
      if (n < FUSE) return true;
      barrel.remove();
      explode(dimension, { x: here.x, y: here.y + 0.4, z: here.z }, BARREL_POWER, entity);
      return false;
    });
  });
}

function disarm(s) {
  s.armed = false;
  s.entity.setProperty("udaw:armed", false);
  s.entity.triggerEvent("udaw:disarm");
  corpseLook.set(s.entity.id, "udaw:corpse_zombietnt_unarmed");
}

function ignite(s) {
  const { entity } = s, { dimension } = entity;
  s.armed = false;                      // ya no se le puede encender otra vez
  let at = entity.location;
  sound(entity, "random.fuse", 2, 1.6);
  eachTick((n) => {
    if (entity.isValid) at = entity.location;
    attempt(() => dimension.spawnParticle("minecraft:lava_particle", { x: at.x, y: at.y + 1, z: at.z }));
    if (n < FIZZ) return true;
    corpseLook.set(entity.id, "udaw:corpse_zombietnt_unarmed");
    attempt(() => entity.setProperty("udaw:armed", false));
    explode(dimension, { x: at.x, y: at.y + 0.8, z: at.z }, BODY_POWER);
    if (entity.isValid) attempt(() => entity.kill());
    return false;
  });
}

const bombers = herd("udaw:zombietnt", {
  meet(s) {
    s.armed = s.entity.getProperty("udaw:armed") !== false;
    s.thrower = Math.random() < THROWER_CHANCE;
    if (!s.armed) corpseLook.set(s.entity.id, "udaw:corpse_zombietnt_unarmed");
    s.rest = s.armed ? "udaw:free" : "udaw:disarm";
  },
  think(s) {
    const { entity } = s;
    if (!s.armed) return;
    if (burning(entity)) { ignite(s); return; }
    if (!s.thrower || !entity.isOnGround || riding(entity) || entity.hasComponent("minecraft:is_baby")) return;
    const target = preyOf(s, RANGE[1]);
    if (!target || flat(entity.location, target.location) < RANGE[0] || !sees(entity, target)) return;
    s.rest = "udaw:disarm";
    hurl(s, target);
  }
});

try {
  world.afterEvents.entityHurt.subscribe((ev) => {
    const s = bombers.get(ev.hurtEntity.id);
    if (s?.armed && isFire(ev.damageSource.cause)) attempt(() => ignite(s));
  });
  // Un barril a medias al cerrar el mundo
  const stray = (entity) => { if (attempt(() => entity.typeId) === BARREL) entity.remove(); };
  world.afterEvents.entityLoad.subscribe((ev) => { attempt(() => stray(ev.entity)); });
} catch (error) {
  console.warn(`[event] Could not subscribe to world.entityHurt/entityLoad: ${error}`);
}
