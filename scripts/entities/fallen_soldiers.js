/* Los caidos vuelven.
 *
 * Una tropa muerta por un zombi deja su cuerpo unos segundos. Puede levantarse
 * como zombi, con su nombre y su arma, si nadie quema el cuerpo ni llega el
 * medico. Los que se levantan y se pierden de vista vuelven en una raid. */

import { world, system, ItemStack } from "@minecraft/server";
import { isZombie, resolveAttacker } from "../globalVar/zombies.js";
import { addSpecialCase } from "./plague_doctor.js";
import { impactDust } from "../fx.js";

const BODY = "udaw:fallen_soldier";
const RISEN = "udaw:zombie_soldier";
const TAG_ITEM = "udaw:dog_tag";
const KIND = "udaw:kind";           // 0 espadachin, 1 piquero, 2 mosquetero
const STAGE = "udaw:stage";         // 0 caido, 1 convirtiendose, 2 en paz
const TYPES = ["udaw:swordman", "udaw:pikeman", "udaw:musketeer"];
const ROSTER = "udaw:fallen_roster";
const ANIM = "animation.fallen_soldier.";

// ───────── Ajustes ─────────
const RISE_CHANCE = 0.6;
const WAIT = 240;                   // 12 s para evitarlo
const TURNING = 60;                 // los ultimos 3 s, el cuerpo se sacude
const FADE = 160;                   // cuanto queda el cuerpo cuando ya no hay peligro
const FORGET_RANGE = 72;            // sin jugadores a esta distancia...
const FORGET_TIME = 1200;           // ...un minuto, se va a esperar la raid
const MAX_ROSTER = 12;

const NAMES = ["Aldric", "Alonso", "Anselmo", "Bastián", "Beltrán", "Berthold", "Bruno", "Casimir", "Conrad", "Dámaso", "Diego", "Edmund", "Elías", "Emeric", "Fabián", "Federico", "Gaspar", "Godric", "Gonzalo", "Hernán", "Hugo", "Íñigo", "Jacques", "Joaquín", "Klaus", "Lázaro", "Leopold", "Lope", "Lucio", "Marcel", "Martín", "Mateo", "Nuno", "Osric", "Otto", "Pascual", "Ramiro", "Rodrigo", "Rufus", "Sancho", "Tomás", "Ulrich", "Valentín", "Vasco", "Walter", "Yago"];

const bodies = new Map();           // id -> { entity, name, kind, day, age, rises, done }
const risen = new Map();            // id -> { entity, name, kind, day, alone, shot }
const attempt = (fn) => { try { return fn(); } catch { return undefined; } };
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const today = () => attempt(() => world.getDay()) ?? 0;
const around = (entity, r) => entity.dimension.getPlayers({ location: entity.location, maxDistance: r });
const particle = (entity, id, dy = 0.3) => attempt(() => {
  const l = entity.location;
  entity.dimension.spawnParticle(id, { x: l.x + (Math.random() - 0.5) * 0.8, y: l.y + dy, z: l.z + (Math.random() - 0.5) * 1.4 });
});
const sound = (entity, id, volume = 1, pitch = 1) => attempt(() => entity.dimension.playSound(id, entity.location, { volume, pitch }));
/** Aviso sobre la barra. Los nombres propios van como texto, no como clave. */
const tell = (players, key, name) => {
  for (const p of players) attempt(() => p.onScreenDisplay.setActionBar({ rawtext: [{ translate: key, with: [name] }] }));
};

function dogTag(s, at, dimension) {
  attempt(() => {
    const item = new ItemStack(TAG_ITEM, 1);
    item.nameTag = `§r§f${s.name}`;
    item.setLore([{ rawtext: [{ translate: `entity.${TYPES[s.kind]}.name` }] }, { rawtext: [{ translate: "udaw.dog_tag.day", with: [String(s.day)] }] }]);
    dimension.spawnItem(item, { x: at.x, y: at.y + 0.5, z: at.z });
  });
}

// ───────── Lista de los que andan perdidos ─────────
const readRoster = () => attempt(() => JSON.parse(world.getDynamicProperty(ROSTER) ?? "[]")) ?? [];
const writeRoster = (list) => attempt(() => world.setDynamicProperty(ROSTER, JSON.stringify(list.slice(-MAX_ROSTER))));

/** Saca de la lista a los que vuelven con esta oleada. */
export function takeFallen(max) {
  const list = readRoster();
  if (!list.length || max < 1) return [];
  const back = list.splice(0, max);
  writeRoster(list);
  return back.map(([name, kind, day]) => ({ name, kind, day }));
}

// ───────── El cuerpo ─────────
function layBody(who, at, yaw, dimension, stage) {
  const entity = dimension.spawnEntity(BODY, at);
  entity.setRotation({ x: 0, y: yaw });
  entity.setProperty(KIND, who.kind);
  entity.setProperty(STAGE, stage);
  entity.nameTag = who.name;
  entity.setDynamicProperty("udaw:day", who.day);
  const s = { ...who, entity, age: 0, rises: stage === 0 && Math.random() < RISE_CHANCE, done: stage === 2 ? 0 : undefined };
  bodies.set(entity.id, s);
  return s;
}

/** Ya no se levantara: deja su placa y se desvanece poco despues. */
function rest(s, peaceful) {
  if (s.done !== undefined || !s.entity.isValid) return;
  s.done = s.age;
  s.entity.setProperty(STAGE, 2);
  dogTag(s, s.entity.location, s.entity.dimension);
  if (peaceful) {
    for (let i = 0; i < 8; i++) particle(s.entity, "minecraft:villager_happy", 0.3 + Math.random());
    tell(around(s.entity, 32), "udaw.fallen.rest", s.name);
  }
}

function rise(s) {
  const { entity } = s, at = entity.location, yaw = entity.getRotation().y, dimension = entity.dimension;
  const players = around(entity, 40);
  bodies.delete(entity.id);
  entity.remove();
  const zombie = dimension.spawnEntity(RISEN, at);
  zombie.setRotation({ x: 0, y: yaw });
  dress(zombie, s);
  attempt(() => zombie.addEffect("slowness", 50, { amplifier: 255, showParticles: false }));
  attempt(() => zombie.addEffect("weakness", 50, { amplifier: 255, showParticles: false }));
  attempt(() => zombie.playAnimation(`${ANIM}rise`, { controller: "udaw_fallen" }));
  sound(zombie, "mob.zombie.ambient", 1.4, 0.7);
  tell(players, "udaw.fallen.rose", s.name);
}

function stepBody(s) {
  const { entity } = s;
  s.age += 5;
  if (s.done !== undefined) {
    if (s.age - s.done >= FADE) { particle(entity, "minecraft:large_explosion"); bodies.delete(entity.id); entity.remove(); }
    return;
  }
  if (s.rises && s.age >= WAIT - TURNING) {
    if (entity.getProperty(STAGE) === 0) { entity.setProperty(STAGE, 1); sound(entity, "mob.zombie.hurt", 0.8, 0.6); }
    if (s.age % 15 === 0) particle(entity, "minecraft:basic_smoke_particle");
  }
  if (s.age >= WAIT) (s.rises ? rise : rest)(s);
}

// ───────── El que se levanto ─────────
/** Le pone nombre y arma. Sin datos (huevo), se inventa uno. */
export function dress(zombie, who) {
  const kind = who?.kind ?? Math.floor(Math.random() * 3);
  const s = { entity: zombie, name: who?.name ?? NAMES[Math.floor(Math.random() * NAMES.length)], kind, day: who?.day ?? today(), alone: 0 };
  risen.set(zombie.id, s);
  zombie.setProperty(KIND, kind);
  zombie.nameTag = s.name;
  zombie.setDynamicProperty("udaw:day", s.day);
  return s;
}

/** Sale de la tierra con la oleada y se avisa de quien era. */
export function returnWithRaid(zombie, who, players) {
  dress(zombie, who);
  zombie.playAnimation(`${ANIM}dig_out`, { controller: "udaw_fallen" });
  for (const p of players) attempt(() => p.sendMessage({ rawtext: [{ text: "§c" }, { translate: "udaw.fallen.returned", with: [who.name] }] }));
}

function stepRisen(s) {
  const { entity } = s;
  // Al mosquetero le quedaba una bala: la gasta en cuanto ve a alguien
  if (s.kind === 2 && !s.shot && system.currentTick - (s.since ??= system.currentTick) > 60) {
    const target = around(entity, 16).filter((p) => flat(p.location, entity.location) > 5 && !/creative|spectator/i.test(String(p.getGameMode())))[0];
    if (target && !entity.getBlockFromViewDirection({ maxDistance: 3 })) { s.shot = true; lastShot(entity, target); }
  }
  // Sin nadie cerca, se marcha: volvera en una raid. Los de la raid en curso se quedan.
  if (entity.hasTag("udaw_raid_zombie")) return;
  s.alone = around(entity, FORGET_RANGE).length ? 0 : s.alone + 20;
  if (s.alone < FORGET_TIME) return;
  writeRoster([...readRoster(), [s.name, s.kind, s.day]]);
  risen.delete(entity.id);
  entity.remove();
}

function lastShot(entity, target) {
  const aim = () => {
    const a = entity.location, b = target.location;
    entity.setRotation({ x: 0, y: (Math.atan2(-(b.x - a.x), b.z - a.z) * 180) / Math.PI });
  };
  aim();
  attempt(() => entity.addEffect("slowness", 28, { amplifier: 255, showParticles: false }));
  attempt(() => entity.playAnimation(`${ANIM}shoot`, { controller: "udaw_fallen" }));
  system.runTimeout(() => attempt(() => {
    if (!entity.isValid || !target.isValid) return;
    aim();
    const a = entity.location, b = target.location, f = entity.getViewDirection();
    const from = { x: a.x + f.x * 1.2, y: a.y + 1.4, z: a.z + f.z * 1.2 };
    const d = { x: b.x - from.x, y: b.y + 1 - from.y, z: b.z - from.z }, l = Math.hypot(d.x, d.y, d.z) || 1;
    const ball = entity.dimension.spawnEntity("udaw:pillagerbullet", from);
    const projectile = ball.getComponent("minecraft:projectile");
    projectile.owner = entity;
    projectile.shoot({ x: (d.x / l) * 2.2, y: (d.y / l) * 2.2 + l * 0.003, z: (d.z / l) * 2.2 }, { uncertainty: 3 });
    entity.dimension.playSound("arquebusshot", from, { volume: 1, pitch: 0.9 });
    entity.dimension.spawnParticle("minecraft:campfire_smoke_particle", from);
  }), 18);
}

// ───────── Muertes ─────────
try {
  world.afterEvents.entityDie.subscribe((ev) => {
    const dead = ev.deadEntity, id = dead.id;
    const body = bodies.get(id);
    if (body) {                       // el cuerpo ardio
      bodies.delete(id);
      if (body.done !== undefined) return;
      attempt(() => {
        const l = dead.location, dimension = dead.dimension;
        dogTag(body, l, dimension);
        for (let i = 0; i < 6; i++) dimension.spawnParticle("minecraft:basic_flame_particle", { x: l.x + Math.random() - 0.5, y: l.y + 0.3, z: l.z + Math.random() - 0.5 });
        tell(dimension.getPlayers({ location: l, maxDistance: 32 }), "udaw.fallen.burned", body.name);
      });
      return;
    }
    const zombie = risen.get(id);
    if (zombie) {                     // descansa de una vez
      risen.delete(id);
      attempt(() => {
        const l = dead.location, yaw = dead.getRotation().y, dimension = dead.dimension;
        dogTag(zombie, l, dimension);
        layBody(zombie, l, yaw, dimension, 2);
        dead.remove();
      });
      return;
    }
    const kind = TYPES.indexOf(dead.typeId);
    if (kind < 0 || !isZombie(resolveAttacker(ev.damageSource))) return;
    attempt(() => {
      const l = dead.location, yaw = dead.getRotation().y, dimension = dead.dimension;
      const s = layBody({ name: dead.nameTag || "?", kind, day: today() }, l, yaw, dimension, 0);
      impactDust(dimension, l);
      tell(around(s.entity, 32), "udaw.fallen.fell", s.name);
      dead.remove();                  // sin la caida de lado de Minecraft
    });
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to world.entityDie: ${error}`);
}

// ───────── El medico les da descanso ─────────
addSpecialCase({
  anim: "rite",
  ticks: 72,
  find(doctor) {
    const at = doctor.location;
    let best;
    for (const s of bodies.values()) {
      if (s.done !== undefined || !s.entity.isValid || s.entity.dimension.id !== doctor.dimension.id) continue;
      const d = flat(s.entity.location, at);
      if (d <= 20 && Math.abs(s.entity.location.y - at.y) < 6 && (!best || d < best.d)) best = { d, entity: s.entity };
    }
    return best?.entity;
  },
  treat(entity) { const s = bodies.get(entity.id); if (s) rest(s, true); }
});

// ───────── Altas ─────────
function meet(entity) {
  const id = entity.typeId;
  if (TYPES.includes(id)) {
    if (!entity.nameTag) entity.nameTag = NAMES[Math.floor(Math.random() * NAMES.length)];
  } else if (id === RISEN && !risen.has(entity.id)) {
    const name = entity.nameTag;
    dress(entity, name ? { name, kind: entity.getProperty(KIND), day: entity.getDynamicProperty("udaw:day") } : undefined);
  } else if (id === BODY && !bodies.has(entity.id)) {
    // Se cerro el mundo con el cuerpo en el suelo: vuelve a empezar la cuenta
    const done = entity.getProperty(STAGE) === 2;
    bodies.set(entity.id, { entity, name: entity.nameTag, kind: entity.getProperty(KIND), day: entity.getDynamicProperty("udaw:day") ?? today(), age: 0, rises: !done && Math.random() < RISE_CHANCE, done: done ? 0 : undefined });
  }
}

try {
  // Un tick despues: a quien lo crea le da tiempo a ponerle nombre
  world.afterEvents.entitySpawn.subscribe((ev) => { system.run(() => attempt(() => meet(ev.entity))); });
  world.afterEvents.entityLoad.subscribe((ev) => { attempt(() => meet(ev.entity)); });
} catch (error) {
  console.warn(`[event] Could not subscribe to world.entitySpawn/entityLoad: ${error}`);
}
system.run(() => {
  for (const id of ["overworld", "nether", "the_end"]) {
    attempt(() => {
      const dimension = world.getDimension(id);
      for (const type of [...TYPES, RISEN, BODY]) for (const e of dimension.getEntities({ type })) meet(e);
    });
  }
});

const run = (map, step) => {
  for (const [id, s] of map) {
    if (!s.entity.isValid) { map.delete(id); continue; }
    try { step(s); } catch (e) { console.warn(`[caidos] ${e}`); }
  }
};
system.runInterval(() => run(bodies, stepBody), 5);
system.runInterval(() => run(risen, stepRisen), 20);
