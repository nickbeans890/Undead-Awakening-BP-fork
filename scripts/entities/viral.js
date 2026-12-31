/* Virales (udaw:zombie_viral): el cuerpo de un jugador que muere con mas del 40 %
 * de infeccion se levanta a los pocos segundos y va primero a por el.
 *
 * Lleva una COPIA de su armadura y de lo que tenia en la mano (los objetos de
 * verdad caen al suelo como siempre) y de eso depende su clase, udaw:kind:
 *   0 corredor   a cuatro patas: salta encima, tira al suelo y arana
 *   1 coracero   con alguna pieza pesada: bloquea, retrocede y embiste
 *   2 duelista   con un arma cuerpo a cuerpo: estocada, finta y parada
 *
 * Pruebas: /scriptevent udaw:viral [0|1|2] saca el tuyo con lo que lleves puesto. */

import { world, system, Difficulty, EquipmentSlot, InputPermissionCategory, ItemLockMode, ItemStack, MolangVariableMap } from "@minecraft/server";
import { t } from "../i18n.js";
import { hasHeavyChestplate } from "../globalVar/u.js";
import { act, attempt, begin, dirTo, eachTick, expose, face, finish, flat, foesAround, herd, hold, hurt, isHeld, isTarget, knock, preyOf, release, riding, sees, sound } from "./zombie_kit.js";

const TYPE = "udaw:zombie_viral";
const RUNNER = 0, HEAVY = 1, DUELIST = 2;
const HUNTED = "udaw_hunted", PINNED = "udaw_pinned";       // etiquetas del jugador
const REGISTRY = "udaw:virals";                             // jugador -> su viral en curso
// Posturas (udaw:act)
const LYING = 1, RISING = 2, CROUCH = 3, LEAP = 4, CLAW = 5, DAZED = 6, GUARD = 7, ROAR = 8, CHARGE = 9, WIND = 10, THRUST = 11, PARRY = 12, SLASH = 13, HOP = 14;

// ───────── Ajustes ─────────
export const RISE_FROM = 40;            // hace falta MAS de esta infeccion
const LIE = 60, GET_UP = 30;            // 3 s en el suelo y se levanta
const LIFE = 10 * 60 * 1000;            // se marcha a los 10 minutos reales
const STRAY = 40;                       // se aparta de tus cosas antes de cazar
const STUN = 60;                        // lo que lo aturde un disparo
// Corredor
const LEAP_RANGE = [2.6, 7], LEAP_WIND = 14, LEAP_REST = 90, MISS = 45;
const PIN = 70, CLAW_EVERY = 12, CLAW_DAMAGE = 2, WIGGLES = 6, PULL_OFF = 5, MERCY = 160;
// Coracero
const CHARGE_RANGE = [4, 13], CHARGE_WIND = 24, CHARGE_TICKS = 34, CHARGE_SPEED = 0.48, CHARGE_REST = 110, CHARGE_DAMAGE = 8;
const GUARD_TICKS = 30, GUARD_REST = 80, DOWN = 56;
// Duelista
const THRUST_WIND = 15, PARRY_FROM = 6, DUEL_REST = [22, 40], PARRY_TICKS = 18, STAGGER = 45;

const WEAPON = /_(sword|axe|spear|sable)$|:(trident|mace|halberd)$|bayonet/;
const HEAVY_PIECE = /^udaw:heavy_\w+_(helmet|chestplate)$/;
const FIREARM = /^udaw:(bullet|cannonbullet|musket_ball|grenade)/;
const TIER = [["netherite", 8], ["diamond", 7], ["iron", 6], ["copper", 5], ["stone", 5]];
const SLOTS = [[EquipmentSlot.Mainhand, "slot.weapon.mainhand"], [EquipmentSlot.Head, "slot.armor.head"], [EquipmentSlot.Chest, "slot.armor.chest"], [EquipmentSlot.Legs, "slot.armor.legs"], [EquipmentSlot.Feet, "slot.armor.feet"]];

const between = (a, b) => a + Math.random() * (b - a);
const idOf = (item) => item?.typeId ?? "";
const kindOf = (gear) => gear.some((i) => HEAVY_PIECE.test(idOf(i))) ? HEAVY : WEAPON.test(idOf(gear[0])) ? DUELIST : RUNNER;
const infectionOf = (p) => Number(attempt(() => p.getDynamicProperty("udaw:infection"))) || 0;

function edgeOf(id) {
  if (/halberd|trident|mace/.test(id)) return 9;
  return (TIER.find(([name]) => id.includes(name))?.[1] ?? 4) + (/sable/.test(id) ? 1 : 0);
}

// ───────── Lo que llevaba puesto ─────────
// Al morir ya se ha caido todo: se apunta justo antes de cada golpe.
const worn = new Map();                 // jugador -> { gear, tick }
const gearOf = (p) => {
  const e = p.getComponent("minecraft:equippable");
  return SLOTS.map(([slot]) => e?.getEquipment(slot));
};
const remember = (p) => attempt(() => { if (infectionOf(p) > RISE_FROM) worn.set(p.id, { gear: gearOf(p), tick: system.currentTick }); });

/** La copia va marcada: si el motor la soltara, se borra al aparecer. */
function dress(entity, gear) {
  const equipment = attempt(() => entity.getComponent("minecraft:equippable"));
  let spells = 0;
  SLOTS.forEach(([slot, command], i) => {
    const item = gear[i];
    if (!item) return;
    const done = equipment && attempt(() => {
      const copy = item.clone();
      copy.amount = 1;
      copy.keepOnDeath = true;
      copy.lockMode = ItemLockMode.slot;
      return equipment.setEquipment(slot, copy);
    });
    if (done) return;
    attempt(() => entity.runCommand(`replaceitem entity @s ${command} 0 ${item.typeId} 1 0 {"minecraft:keep_on_death":{},"minecraft:item_lock":{"mode":"lock_in_slot"}}`));
    // Por comando se pierden los encantamientos: se compensa con resistencia
    if (i) for (const { type, level } of attempt(() => item.getComponent("minecraft:enchantable")?.getEnchantments()) ?? []) if (/protection/.test(type.id)) spells += level;
  });
  return Math.min(2, Math.floor(spells / 6));
}
const isCopy = (item) => item?.keepOnDeath === true && item.lockMode === ItemLockMode.slot;

// ───────── Uno por jugador ─────────
const readRegistry = () => attempt(() => JSON.parse(world.getDynamicProperty(REGISTRY) ?? "{}")) ?? {};
const writeRegistry = (r) => attempt(() => world.setDynamicProperty(REGISTRY, JSON.stringify(r)));
const isUp = (token) => token !== undefined && Date.now() - Number(token) < LIFE;
const playerById = (id) => world.getAllPlayers().find((p) => p.id === id);

function forget(owner, token) {
  const all = readRegistry();
  if (!owner || all[owner] !== token) return;
  delete all[owner];
  writeRegistry(all);
  attempt(() => playerById(owner)?.removeTag(HUNTED));
}

function vanish(s) {
  const { entity } = s, l = entity.location;
  for (let i = 0; i < 8; i++) attempt(() => entity.dimension.spawnParticle("minecraft:basic_smoke_particle", { x: l.x + between(-0.4, 0.4), y: l.y + between(0.1, 1.4), z: l.z + between(-0.4, 0.4) }));
  forget(s.owner, s.token);
  entity.remove();
}

/** Levanta el cuerpo del jugador. Devuelve la entidad, o nada si ahi no se puede. */
function raise(player, gear, kind = kindOf(gear), at = player.location) {
  const { dimension } = player;
  if (attempt(() => world.getDifficulty()) === Difficulty.Peaceful || at.y <= dimension.heightRange.min) return undefined;
  if (attempt(() => dimension.getBlock(at)?.typeId.includes("lava"))) return undefined;
  const entity = attempt(() => dimension.spawnEntity(TYPE, at));
  if (!entity) return undefined;
  const all = readRegistry(), token = `${Date.now()}`;
  for (const s of virals.values()) if (s.owner === player.id && s.entity.isValid) vanish(s);
  for (const id in all) if (!isUp(all[id])) delete all[id];
  all[player.id] = token;
  writeRegistry(all);
  entity.setRotation({ x: 0, y: player.getRotation().y });
  entity.nameTag = player.name;
  for (const [key, value] of [["owner", player.id], ["token", token], ["kind", kind], ["edge", edgeOf(idOf(gear[0]))], ["long", /halberd|spear|trident/.test(idOf(gear[0]))], ["born", Date.now()], ["tough", dress(entity, gear)]]) entity.setDynamicProperty(`udaw:${key}`, value);
  attempt(() => player.addTag(HUNTED));
  return entity;
}

/** Lo llama infection.js cuando muere un jugador, antes de ponerle la infeccion a 0. */
export function playerDied(player, infection) {
  const last = worn.get(player.id);
  worn.delete(player.id);
  if (!(infection > RISE_FROM)) return;
  const gear = last && system.currentTick - last.tick <= 40 ? last.gear : attempt(() => gearOf(player)) ?? [];
  const { name } = player, entity = attempt(() => raise(player, gear));
  if (entity) system.runTimeout(() => {
    if (entity.isValid) for (const p of entity.dimension.getPlayers({ location: entity.location, maxDistance: 40 })) attempt(() => p.onScreenDisplay.setActionBar(t("udaw.viral.rose", name)));
  }, LIE);
}

// Con el huevo, uno de cada clase al azar y con algo que ensenar
const SAMPLES = [[], ["minecraft:iron_axe", "udaw:heavy_iron_helmet", "udaw:heavy_iron_chestplate", "minecraft:iron_leggings", "minecraft:iron_boots"], ["udaw:iron_sable", undefined, "minecraft:chainmail_chestplate"]];
const sampleOf = (kind) => SAMPLES[kind].map((id) => id && attempt(() => new ItemStack(id, 1)));

// ───────── Movimiento ─────────
/** Lo lleva a esa velocidad por el suelo, sin tocar la caida. */
const drive = (e, d, speed) => { const v = e.getVelocity(); e.applyImpulse({ x: d.x * speed - v.x, y: 0, z: d.z * speed - v.z }); };
const dust = (e) => attempt(() => e.dimension.spawnParticle("udaw:impact_dust", e.location));
const health = (e) => attempt(() => e.getComponent("minecraft:health").currentValue) ?? 0;
const pace = (s, ticks) => { s.next = system.currentTick + ticks; };
const anim = (p, id) => attempt(() => p.playAnimation(id, { blendOutTime: 0.2, controller: "udaw_viral_victim" }));

function flash(s, rgb) {
  const { entity } = s, h = entity.getHeadLocation(), v = entity.getViewDirection();
  attempt(() => {
    const vars = new MolangVariableMap();
    ["r", "g", "b"].forEach((c, i) => vars.setFloat(`variable.${c}`, rgb[i]));
    vars.setFloat("variable.size", 0.6);
    entity.dimension.spawnParticle("udaw:marshal_cue", { x: h.x + v.x * 0.7, y: h.y, z: h.z + v.z * 0.7 }, vars);
  });
}

/** Indefenso un rato: recibe el doble. */
function daze(s, ticks) {
  s.guarding = s.open = false;
  const move = begin(s, "dazed", DAZED, ticks);
  expose(s.entity, ticks);
  sound(s.entity, "mob.zombie.hurt", 1.1, 0.7);
  return move;
}

/** true si el golpe se lo come el escudo: agachado, con el puesto y de cara. */
function shielded(p, from) {
  if (p.typeId !== "minecraft:player" || !p.isSneaking) return false;
  const e = attempt(() => p.getComponent("minecraft:equippable"));
  if (![EquipmentSlot.Offhand, EquipmentSlot.Mainhand].some((slot) => idOf(attempt(() => e?.getEquipment(slot))) === "minecraft:shield")) return false;
  const v = p.getViewDirection(), d = dirTo(p.location, from);
  if (v.x * d.x + v.z * d.z < 0.15) return false;
  sound(p, "item.shield.block", 1.2, 0.95);
  return true;
}

// ───────── Jugadores en el suelo ─────────
const spared = new Map();               // jugador -> tick hasta el que nadie lo vuelve a tirar
const setFree = (p, free) => {
  for (const c of [InputPermissionCategory.LateralMovement, InputPermissionCategory.Jump]) attempt(() => p.inputPermissions.setPermissionCategory(c, free));
  attempt(() => (free ? p.removeTag(PINNED) : p.addTag(PINNED)));
};
const canFall = (e) => e.typeId === "minecraft:player" && !hasHeavyChestplate(e) && !isHeld(e) && system.currentTick >= (spared.get(e.id) ?? 0) && !riding(e);

function standUp(p) {
  spared.set(p.id, system.currentTick + MERCY);
  if (!p.isValid) return;
  release(p);
  setFree(p, true);
  if (health(p) > 0) anim(p, "animation.humanoid.viral_get_up");
}

function knockDown(p, by) {
  if (!canFall(p)) { knock(p, dirTo(by.location, p.location), 1.1, 0.3); return; }
  hold(p, DOWN);
  setFree(p, false);
  anim(p, "animation.humanoid.viral_pinned");
  system.runTimeout(() => standUp(p), DOWN);
}

// ───────── Corredor ─────────
function pounce(s, prey) {
  const { entity } = s, move = begin(s, "crouch", CROUCH);
  sound(entity, "mob.zombie.say", 1.6, 1.45);
  flash(s, [0.3, 1, 0.4]);
  eachTick((n) => { if (!move.on() || !prey.isValid || n > LEAP_WIND - 5) return false; face(entity, prey.location); return true; });
  move.after(LEAP_WIND, () => {
    if (!prey.isValid) { finish(s); return; }
    const d = dirTo(entity.location, prey.location), far = Math.min(1.15, Math.max(0.45, flat(entity.location, prey.location) / 6.2));
    act(entity, LEAP);
    entity.applyImpulse({ x: d.x * far, y: 0.38, z: d.z * far });
    dust(entity);
    eachTick((n) => {
      if (!move.on()) return false;
      const at = entity.location, hit = foesAround(entity.dimension, at, 2.4).find((e) => flat(e.location, at) < 1.6 && Math.abs(e.location.y - at.y) < 1.9);
      if (hit) { landOn(s, hit); return false; }
      if ((n > 4 && entity.isOnGround) || n > 30) { pace(s, LEAP_REST); dust(entity); daze(s, MISS); return false; }
      return true;
    });
  });
}

function landOn(s, victim) {
  const { entity } = s, d = dirTo(entity.location, victim.location);
  pace(s, LEAP_REST);
  if (shielded(victim, entity.location)) { knock(entity, { x: -d.x, z: -d.z }, 0.9, 0.25); daze(s, MISS); return; }
  if (canFall(victim)) { pin(s, victim); return; }
  hurt(victim, entity, 5);
  knock(victim, d, 0.8, 0.2);
  knock(entity, { x: -d.x, z: -d.z }, 0.5, 0.2);
  begin(s, "hop", HOP, 16);
}

function pin(s, victim) {
  const { entity } = s, move = begin(s, "claw", CLAW);
  const grip = s.grip = { taken: 0, wiggles: 0, sneaking: victim.isSneaking };
  hold(victim, PIN);
  setFree(victim, false);
  hurt(victim, entity, CLAW_DAMAGE);
  anim(victim, "animation.humanoid.viral_pinned");
  sound(victim, "mob.irongolem.throw", 0.8, 1.2);
  attempt(() => victim.onScreenDisplay.setActionBar(t("udaw.viral.struggle")));
  eachTick((n) => {
    const holding = move.on() && victim.isValid && health(victim) > 0 && isTarget(victim) && n < PIN && flat(victim.location, entity.location) < 3.5;
    const beaten = grip.wiggles >= WIGGLES || grip.taken >= PULL_OFF;
    if (!holding || beaten) { letGo(s, move, victim, beaten); return false; }
    // En el teclado se pulsa y en el movil se conmuta: cuentan los dos cambios
    if (victim.isSneaking !== grip.sneaking) { grip.sneaking = victim.isSneaking; grip.wiggles++; sound(victim, "armor.equip_leather", 0.9, 1.2); }
    if (n % 4 === 0) {
      const v = victim.getViewDirection(), l = Math.hypot(v.x, v.z) || 1, at = victim.location;
      attempt(() => entity.teleport({ x: at.x + (v.x / l) * 0.75, y: at.y, z: at.z + (v.z / l) * 0.75 }, { facingLocation: { x: at.x, y: at.y + 1, z: at.z } }));
    }
    if (n % CLAW_EVERY === CLAW_EVERY - 1) {
      hurt(victim, entity, CLAW_DAMAGE);
      sound(entity, "game.player.attack.strong", 0.8, 1.3);
      attempt(() => victim.runCommand("camerashake add @s 0.25 0.15 rotational"));
    }
    return true;
  });
}

function letGo(s, move, victim, beaten) {
  s.grip = undefined;
  standUp(victim);
  pace(s, LEAP_REST);
  if (!move.on()) return;
  const back = victim.isValid ? dirTo(victim.location, s.entity.location) : { x: 0, z: 0 };
  knock(s.entity, back, beaten ? 1.1 : 0.6, 0.3);
  if (beaten) daze(s, MISS); else begin(s, "hop", HOP, 16);
}

// ───────── Coracero ─────────
function ram(s, prey) {
  const { entity } = s, move = begin(s, "roar", ROAR);
  sound(entity, "cuirassier_charge", 1.5, 1.1);
  flash(s, [1, 0.35, 0.2]);
  let d = dirTo(entity.location, prey.location);
  eachTick((n) => { if (!move.on() || n >= CHARGE_WIND || !prey.isValid) return false; face(entity, prey.location); d = dirTo(entity.location, prey.location); return true; });
  move.after(CHARGE_WIND, () => {
    act(entity, CHARGE);
    let stuck = 0;
    eachTick((n) => {
      if (!move.on()) return false;
      if (n >= CHARGE_TICKS) { pace(s, CHARGE_REST); finish(s); return false; }
      // Corrige poco: apartandose de lado se le esquiva
      if (prey.isValid && n < 14) { const w = dirTo(entity.location, prey.location), x = d.x + w.x * 0.08, z = d.z + w.z * 0.08, l = Math.hypot(x, z) || 1; d = { x: x / l, z: z / l }; }
      const at = entity.location, v = entity.getVelocity();
      const hit = foesAround(entity.dimension, at, 2.6).find((e) => { const w = dirTo(at, e.location); return flat(e.location, at) < 1.9 && Math.abs(e.location.y - at.y) < 2 && w.x * d.x + w.z * d.z > 0.2; });
      if (hit) { crash(s, hit, d); return false; }
      stuck = n > 3 && Math.hypot(v.x, v.z) < 0.12 ? stuck + 1 : 0;
      if (stuck > 3) { pace(s, CHARGE_REST); sound(entity, "mob.irongolem.hit", 1.2, 0.8); dust(entity); daze(s, STAGGER); return false; }
      entity.setRotation({ x: 0, y: (Math.atan2(-d.x, d.z) * 180) / Math.PI });
      drive(entity, d, CHARGE_SPEED);
      if (n % 5 === 0) sound(entity, "step.stone", 1, 0.7);
      return true;
    });
  });
}

function crash(s, victim, d) {
  const { entity } = s;
  pace(s, CHARGE_REST);
  sound(entity, "mob.irongolem.hit", 1.3, 0.9);
  if (shielded(victim, entity.location)) { knock(victim, d, 0.9, 0.15); daze(s, STAGGER); return; }
  hurt(victim, entity, CHARGE_DAMAGE);
  if (victim.typeId === "minecraft:player") knockDown(victim, entity); else knock(victim, d, 1.4, 0.35);
  begin(s, "hop", HOP, 16);
}

function guard(s) {
  const { entity } = s, move = begin(s, "guard", GUARD);
  s.guarding = true;
  s.guardAt = system.currentTick + GUARD_REST;
  sound(entity, "armor.equip_iron", 1.2, 0.7);
  move.after(GUARD_TICKS, () => {
    s.guarding = false;
    const foe = foesAround(entity.dimension, entity.location, 2.8)[0];
    if (!foe) { finish(s); return; }
    face(entity, foe.location);
    act(entity, SLASH);
    move.after(6, () => { if (foe.isValid && flat(foe.location, entity.location) < 3 && !shielded(foe, entity.location)) { hurt(foe, entity, 6); knock(foe, dirTo(entity.location, foe.location), 0.8, 0.2); } });
    move.after(16, () => finish(s));
  });
}

function hopBack(s, from) {
  const { entity } = s, d = dirTo(from.location, entity.location), move = begin(s, "hop", HOP);
  s.guardAt = system.currentTick + GUARD_REST;
  entity.applyImpulse({ x: d.x * 0.7, y: 0.22, z: d.z * 0.7 });
  move.after(14, () => { if (from.isValid) ram(s, from); else finish(s); });
}

// ───────── Duelista ─────────
const reachOf = (s) => (s.long ? 4.2 : 2.9);

/** Golpea lo que tenga delante. Con escudo o parada, queda abierto. */
function strike(s, move, damage, reach) {
  const { entity } = s, at = entity.location, v = entity.getViewDirection(), l = Math.hypot(v.x, v.z) || 1;
  for (const e of foesAround(entity.dimension, at, reach + 1)) {
    const d = dirTo(at, e.location);
    if (flat(at, e.location) > reach || Math.abs(e.location.y - at.y) > 2 || (d.x * v.x + d.z * v.z) / l < 0.5) continue;
    if (shielded(e, at)) { system.run(() => { if (move.on()) daze(s, STAGGER); }); return true; }
    hurt(e, entity, damage);
    knock(e, d, 0.45, 0.12);
    return true;
  }
  return false;
}

function lunge(s, prey) {
  const { entity } = s, move = begin(s, "wind", WIND);
  s.open = false;
  sound(entity, "armor.equip_iron", 1, 1.5);
  eachTick((n) => { if (!move.on() || !prey.isValid || n > THRUST_WIND - 4) return false; face(entity, prey.location); return true; });
  move.after(PARRY_FROM, () => { s.open = true; flash(s, [1, 1, 1]); });
  move.after(THRUST_WIND, () => {
    const d = prey.isValid ? dirTo(entity.location, prey.location) : entity.getViewDirection();
    act(entity, THRUST);
    sound(entity, "game.player.attack.nodamage", 1.2, 0.8);
    entity.applyImpulse({ x: d.x * 0.75, y: 0.08, z: d.z * 0.75 });
    let done = false;
    eachTick((n) => {
      if (!move.on() || done) return false;
      if (n >= 2) s.open = false;
      done = strike(s, move, s.edge + 2, reachOf(s));
      return n < 6;
    });
    move.after(18, () => { rest(s); finish(s); });
  });
}

/** Amaga la estocada, se echa a un lado y corta. */
function feint(s, prey) {
  const { entity } = s, move = begin(s, "wind", WIND), side = Math.random() < 0.5 ? 1 : -1;
  sound(entity, "armor.equip_iron", 1, 1.5);
  face(entity, prey.location);
  move.after(8, () => {
    if (!prey.isValid) { finish(s); return; }
    const d = dirTo(entity.location, prey.location);
    act(entity, PARRY);
    entity.applyImpulse({ x: (-d.z * side) * 0.5 + d.x * 0.15, y: 0.1, z: (d.x * side) * 0.5 + d.z * 0.15 });
    move.after(8, () => slash(s, move, prey));
  });
}

function slash(s, move, prey) {
  const { entity } = s;
  if (prey.isValid) face(entity, prey.location);
  act(entity, SLASH);
  move.after(6, () => { sound(entity, "game.player.attack.nodamage", 1, 1); strike(s, move, s.edge, reachOf(s) + 0.3); });
  move.after(17, () => { rest(s); finish(s); });
}

function parry(s, from) {
  const { entity } = s, move = begin(s, "parry", PARRY);
  s.guarding = true;
  s.guardAt = system.currentTick + GUARD_REST;
  s.foe = from;
  face(entity, from.location);
  move.after(PARRY_TICKS, () => { s.guarding = false; finish(s); });
}
const rest = (s) => pace(s, between(...DUEL_REST));

// ───────── Los vivos ─────────
/** Se levanta, y si no tiene a nadie cerca se aparta de las cosas del muerto. */
function wake(s) {
  const { entity } = s, move = begin(s, "rise", LYING);
  move.after(LIE - 12, () => sound(entity, "mob.zombie.ambient", 1.3, 0.6));
  move.after(LIE, () => { act(entity, RISING); sound(entity, "mob.zombie.say", 1.6, 0.8); });
  move.after(LIE + GET_UP, () => {
    finish(s);
    if (foesAround(entity.dimension, entity.location, 14).length) return;
    let best, room = 3;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.random(), d = { x: Math.sin(a), y: 0, z: Math.cos(a) }, h = entity.getHeadLocation();
      const hit = attempt(() => entity.dimension.getBlockFromRay({ x: h.x, y: entity.location.y + 0.6, z: h.z }, d, { maxDistance: 10 }));
      const free = hit ? Math.hypot(hit.block.location.x - h.x, hit.block.location.z - h.z) : 10;
      if (free > room) { room = free; best = d; }
    }
    if (best) eachTick((n) => {
      if (!entity.isValid || s.move || n > STRAY) return false;
      const l = entity.location, ahead = attempt(() => entity.dimension.getBlockFromRay({ x: l.x + best.x * 1.5, y: l.y + 0.5, z: l.z + best.z * 1.5 }, { x: 0, y: -1, z: 0 }, { maxDistance: 4 }));
      if (!ahead) return false;         // un barranco
      entity.setRotation({ x: 0, y: (Math.atan2(-best.x, best.z) * 180) / Math.PI });
      drive(entity, best, 0.26);
      return true;
    });
  });
}

const chosen = (s, range) => {
  const { entity } = s, owner = s.owner && entity.dimension.getPlayers({ location: entity.location, maxDistance: range }).find((p) => p.id === s.owner);
  return owner && isTarget(owner) ? owner : preyOf(s, range);
};

const virals = herd(TYPE, {
  every: 4,
  meet(s, spawned) {
    const { entity } = s, get = (key) => entity.getDynamicProperty(`udaw:${key}`);
    if (get("kind") === undefined) {    // del huevo o de /summon
      const kind = Math.floor(Math.random() * 3), gear = sampleOf(kind);
      for (const [key, value] of [["kind", kind], ["edge", edgeOf(idOf(gear[0]))], ["long", false], ["born", Date.now()], ["tough", dress(entity, gear)]]) entity.setDynamicProperty(`udaw:${key}`, value);
    }
    Object.assign(s, { kind: get("kind"), owner: get("owner"), token: get("token"), edge: get("edge"), long: get("long"), born: get("born"), guardAt: 0 });
    // Mientras estaba descargado, su jugador ha muerto otra vez
    if (s.owner && readRegistry()[s.owner] !== s.token) { system.run(() => attempt(() => entity.remove())); return false; }
    s.rest = `udaw:free_${s.kind}`;
    entity.setProperty("udaw:kind", s.kind);
    entity.triggerEvent(`udaw:class_${s.kind}`);
    if (get("tough")) attempt(() => entity.addEffect("resistance", 20000000, { amplifier: get("tough") - 1, showParticles: false }));
    if (spawned) act(entity, LYING);
    if (spawned) system.runTimeout(() => attempt(() => { entity.getComponent("minecraft:health").resetToMaxValue(); wake(s); }), 1);
  },
  think(s, now) {
    const { entity } = s;
    if (Date.now() - s.born > LIFE) { vanish(s); return; }
    if (riding(entity) || !entity.isOnGround) return;
    const range = s.kind === HEAVY ? CHARGE_RANGE[1] : s.kind === RUNNER ? LEAP_RANGE[1] : reachOf(s) + 2.4;
    const prey = chosen(s, range);
    if (!prey) return;
    const d = flat(prey.location, entity.location);
    if (Math.abs(prey.location.y - entity.location.y) > 2.2 || !sees(entity, prey)) return;
    if (s.kind === RUNNER) { if (d >= LEAP_RANGE[0] && !isHeld(prey)) pounce(s, prey); }
    else if (s.kind === HEAVY) { if (d >= CHARGE_RANGE[0]) ram(s, prey); }
    else if (Math.random() < 0.35) feint(s, prey);
    else if (d < 2.2 && Math.random() < 0.4) slash(s, begin(s, "slash", SLASH), prey);
    else lunge(s, prey);
  }
});

// ───────── Golpes que recibe ─────────
try {
  world.beforeEvents.entityHurt.subscribe((ev) => {
    const { hurtEntity, damageSource } = ev;
    if (hurtEntity.typeId === "minecraft:player") { remember(hurtEntity); return; }
    const s = virals.get(hurtEntity.id);
    if (!s?.guarding) return;
    const melee = damageSource.cause === "entityAttack", shot = damageSource.cause === "projectile";
    if (!melee && !(shot && s.kind === HEAVY)) return;
    if (shot && FIREARM.test(attempt(() => damageSource.damagingProjectile?.typeId ?? damageSource.damagingEntity?.typeId) ?? "")) return;
    ev.cancel = true;
    system.run(() => {
      if (!s.guarding || !s.entity.isValid) return;
      sound(s.entity, "random.anvil_land", 0.45, 1.8);
      // El duelista devuelve el golpe en cuanto para el tuyo
      if (s.kind === DUELIST && s.move) { s.guarding = false; const foe = s.foe; if (foe?.isValid) slash(s, begin(s, "slash", SLASH), foe); }
    });
  });
  world.afterEvents.entityHurt.subscribe((ev) => {
    const s = virals.get(ev.hurtEntity.id);
    if (!s || !s.entity.isValid || health(s.entity) <= 0) return;
    const { damageSource } = ev, by = damageSource.damagingEntity;
    if (s.grip) { s.grip.taken += ev.damage; return; }
    if (s.kind === HEAVY && FIREARM.test(attempt(() => damageSource.damagingProjectile?.typeId) ?? "")) {
      if (s.move?.name !== "rise" && s.move?.name !== "dazed") { s.guarding = false; pace(s, STUN); daze(s, STUN); }
      return;
    }
    if (damageSource.cause !== "entityAttack" || !by?.isValid) return;
    if (s.move?.name === "wind" && s.open) {          // le has parado la estocada
      s.open = false;
      sound(s.entity, "random.anvil_land", 0.6, 1.9);
      knock(s.entity, dirTo(by.location, s.entity.location), 0.7, 0.15);
      rest(s);
      daze(s, STAGGER);
      return;
    }
    if (s.move || s.kind === RUNNER || system.currentTick < s.guardAt) return;
    const roll = Math.random();
    if (s.kind === DUELIST) { if (roll < 0.35) parry(s, by); }
    else if (roll < 0.45) guard(s);
    else if (roll < 0.7) hopBack(s, by);
  });
  world.afterEvents.entityDie.subscribe((ev) => {
    const { deadEntity } = ev, s = virals.get(attempt(() => deadEntity.id));
    if (!s) return;
    const name = attempt(() => deadEntity.nameTag), near = s.owner ? attempt(() => deadEntity.dimension.getPlayers({ location: deadEntity.location, maxDistance: 40 })) ?? [] : [];
    for (const p of near) attempt(() => p.onScreenDisplay.setActionBar(t("udaw.viral.rest", name)));
    forget(s.owner, s.token);
  });
  world.afterEvents.entitySpawn.subscribe((ev) => {
    const { entity } = ev;
    if (attempt(() => entity.typeId) === "minecraft:item" && attempt(() => isCopy(entity.getComponent("minecraft:item").itemStack))) entity.remove();
  });
  world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
    if (player.hasTag(PINNED)) setFree(player, true);
    const hunted = isUp(readRegistry()[player.id]);
    if (hunted && !initialSpawn) system.runTimeout(() => attempt(() => player.sendMessage(t("udaw.viral.hunts"))), 40);
    if (!hunted) player.removeTag(HUNTED);
  });
  world.afterEvents.playerLeave.subscribe(({ playerId }) => { worn.delete(playerId); spared.delete(playerId); });
  system.afterEvents.scriptEventReceive.subscribe(({ id, message, sourceEntity }) => {
    if (id !== "udaw:viral" || sourceEntity?.typeId !== "minecraft:player") return;
    const v = sourceEntity.getViewDirection(), l = sourceEntity.location, h = Math.hypot(v.x, v.z) || 1, kind = Number.parseInt(message, 10);
    const forced = kind >= 0 && kind <= 2, gear = gearOf(sourceEntity);
    const plain = !gear.some(Boolean);
    raise(sourceEntity, forced && plain ? sampleOf(kind) : gear, forced ? kind : undefined, { x: l.x + (v.x / h) * 6, y: l.y + 0.2, z: l.z + (v.z / h) * 6 });
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to viral events: ${error}`);
}

// Hay muertes sin golpe (caidas, /kill): se apunta tambien cada segundo
system.runInterval(() => { for (const p of world.getAllPlayers()) if (health(p) > 0) remember(p); }, 20);
