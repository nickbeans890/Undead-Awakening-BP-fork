/* Farolero (udaw:zombie_lantern): las noches de niebla sostiene una luz sobre el
 * agua que parece un barco. Al acercarte levanta los brazos y los demas salen a tu
 * alrededor. Se le distingue porque su luz no se mece.
 *
 * Solo aparece con niebla (mist.js). Para probarlo: /summon udaw:zombie_lantern
 * sobre el mar, a mas de 13 bloques. */

import { world, system } from "@minecraft/server";
import { waterSplash } from "../fx.js";
import { t } from "../i18n.js";
import { isMisty } from "../mist.js";
import { attempt, begin, eachTick, face, finish, flat, herd, isTarget, sound } from "./zombie_kit.js";
import { SHIP, bob, isWater, steer, surfaceAt, wet } from "./sea_kit.js";

const TYPE = "udaw:zombie_lantern";
const REVEALED = "udaw_revealed", FROM_MIST = "udaw_from_mist";

// ───────── Ajustes ─────────
const ROLL_EVERY = 600, CHANCE = 0.35;  // con niebla y en el mar, cada medio minuto
const APART = 110;                      // uno solo por zona
const SPAWN = [34, 46];
const CLOSE = 13;                       // a esta distancia se descubre
const WAIST = 1;                        // cuanto cuerpo queda bajo el agua
const BELL_EVERY = [160, 280];
const REVEAL = 36, CALL = 14;
const PACK = ["udaw:zombie_boarder", "udaw:zombie_boarder", "udaw:zombie_fisher", "udaw:zombie_ballast"];
const PACK_SIZE = 3, PACK_MAX = 6;      // uno mas por cada jugador extra
const RING = [5, 9];

const between = (a, b) => a + Math.random() * (b - a);
const victims = (entity, maxDistance) => entity.dimension.getPlayers({ location: entity.location, maxDistance }).filter(isTarget);

function lure(s) {
  const { entity } = s;
  const move = begin(s, "lure", 1);
  let bell = between(40, 120);
  s.startled = false;
  eachTick((n) => {
    if (!move.on()) return false;
    if (!wet(entity, 0.1)) { finish(s); return false; }
    steer(entity, { x: 0, y: bob(entity, WAIST), z: 0 });
    if (n >= bell) {
      bell = n + between(...BELL_EVERY);
      sound(entity, "udaw.distant.ship_bell", 1.2, 0.9);
    }
    if (n % 5) return true;
    const near = victims(entity, 60).sort((a, b) => flat(a.location, entity.location) - flat(b.location, entity.location))[0];
    if (near) face(entity, near.location);
    const far = near ? flat(near.location, entity.location) : Infinity;
    if (s.startled || far < CLOSE) { reveal(s, near); return false; }
    // Se acabo la niebla: apaga la luz y se hunde
    if (!isMisty() && far > CLOSE * 2 && entity.hasTag(FROM_MIST)) { waterSplash(entity.dimension, entity.location); entity.remove(); return false; }
    return true;
  });
}

function reveal(s, target) {
  const { entity } = s;
  s.lure = false;
  entity.addTag(REVEALED);
  const move = begin(s, "reveal", 2, REVEAL);
  sound(entity, "mob.zombie.say", 1.8, 0.45);
  eachTick(() => {
    if (!move.on()) return false;
    if (wet(entity, 0.1)) steer(entity, { x: 0, y: bob(entity, WAIST), z: 0 });
    return true;
  });
  move.after(CALL, () => {
    sound(entity, "block.bell.hit", 3, 0.6);
    const prey = victims(entity, 24);
    for (const p of prey) p.onScreenDisplay.setActionBar(t("udaw.sea.reveal"));
    ambush(entity, target?.isValid ? target : entity, Math.min(PACK_MAX, PACK_SIZE + Math.max(0, prey.length - 1)));
  });
}

function ambush(entity, around, count) {
  const { dimension } = entity, at = around.location, turn = Math.random() * Math.PI * 2;
  const pack = Array.from({ length: count }, () => PACK[Math.floor(Math.random() * PACK.length)]);
  if (dimension.getEntities({ type: SHIP, location: at, maxDistance: 20 }).length) pack.push("udaw:zombie_caulker");
  pack.forEach((type, i) => attempt(() => {
    const a = turn + (i / pack.length) * Math.PI * 2, r = between(...RING);
    const x = at.x + Math.cos(a) * r, z = at.z + Math.sin(a) * r, y = surfaceAt(dimension, x, z, entity.location.y, 5);
    if (y === undefined) return;
    const diver = dimension.spawnEntity(type, { x, y: isWater(dimension, x, y - 3, z) ? y - 2.6 : y - 1.8, z });
    diver.applyImpulse({ x: 0, y: 0.35, z: 0 });
    system.runTimeout(() => waterSplash(dimension, { x, y, z }), 8 + i * 2);
  }));
  attempt(() => dimension.playSound("random.splash", at, { volume: 1.4, pitch: 0.7 }));
}

const bearers = herd(TYPE, {
  every: 4,
  meet(s) { s.lure = !s.entity.hasTag(REVEALED); },
  think(s) { if (s.lure && wet(s.entity, 0.1)) lure(s); }
});

// ───────── Aparicion ─────────
system.runInterval(() => {
  if (!isMisty()) return;
  for (const p of world.getAllPlayers()) attempt(() => {
    const { dimension, location: l } = p;
    if (!isTarget(p) || dimension.id !== "minecraft:overworld" || Math.random() > CHANCE) return;
    if (!dimension.getBiome(l).id.includes("ocean")) return;
    if (dimension.getEntities({ type: TYPE, location: l, maxDistance: APART }).length) return;
    const a = Math.random() * Math.PI * 2, r = between(...SPAWN);
    const x = l.x + Math.cos(a) * r, z = l.z + Math.sin(a) * r, y = surfaceAt(dimension, x, z, l.y);
    if (y !== undefined) dimension.spawnEntity(TYPE, { x, y: y - WAIST, z }).addTag(FROM_MIST);
  });
}, ROLL_EVERY);

try {
  world.afterEvents.entityHurt.subscribe((ev) => {
    const s = bearers.get(ev.hurtEntity.id);
    if (s?.lure) s.startled = true;
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to world.entityHurt: ${error}`);
}
