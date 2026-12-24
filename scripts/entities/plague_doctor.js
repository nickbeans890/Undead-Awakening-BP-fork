/* Medico de la plaga: cura a las tropas y baja la infeccion del jugador.
 *
 * No pelea. El script elige al paciente y le pone una etiqueta; el camino hasta
 * el lo hace el motor (grupo udaw:tend, que persigue a quien la lleve). */

import { world, system, GameMode } from "@minecraft/server";
import { treatInfection } from "../infection.js";

const DOCTOR = "udaw:plague_doctor";
const PATIENT_TAG = "udaw_patient";
const ANIM = "animation.plague_doctor.";

// ───────── Ajustes ─────────
const THINK_EVERY = 10;
const SIGHT = 20;                   // hasta donde busca heridos
const REACH = 3;                    // distancia para curar a una tropa
const REACH_PLAYER = 7;             // al jugador le basta con tenerlo cerca
const HURT_BELOW = 0.75;            // parte de la vida por debajo de la cual atiende
const TROOP_HEAL = 8;
const PLAYER_HEAL = 4;
const INFECTION_FROM = 15;          // a partir de que infeccion lo trata
const INFECTION_HEAL = 8;
const REST = 80;                    // ticks entre dos curas
const PLAYER_REST = 700;            // el mismo jugador, como mucho cada 35 s
const CHASE_LIMIT = 200;            // si no llega en 10 s, prueba con otro

const doctors = new Map();          // id -> estado
const playerReady = new Map();      // id del jugador -> tick
const attempt = (fn) => { try { return fn(); } catch { return undefined; } };
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const health = (e) => attempt(() => e.getComponent("minecraft:health"));
const canPlay = (p) => { const m = p.getGameMode(); return m !== GameMode.Creative && m !== GameMode.Spectator; };
const face = (e, at) => {
  const l = e.location;
  attempt(() => e.setRotation({ x: 0, y: (Math.atan2(-(at.x - l.x), at.z - l.z) * 180) / Math.PI }));
};

// Otros sistemas pueden dar pacientes propios: { find(doctor) -> entidad, treat(entidad), anim, ticks }
const specialCases = [];
export function addSpecialCase(entry) { specialCases.push(entry); }

/** Cuanto necesita al medico: 0 nada, 1 al borde de la muerte. */
function need(entity) {
  const h = health(entity);
  if (!h || h.currentValue <= 0) return 0;
  const missing = 1 - h.currentValue / h.effectiveMax;
  if (entity.typeId !== "minecraft:player") return missing > 1 - HURT_BELOW ? missing : 0;
  if (!canPlay(entity) || system.currentTick < (playerReady.get(entity.id) ?? 0)) return 0;
  const infection = Number(entity.getDynamicProperty("udaw:infection")) || 0;
  return Math.max(missing > 0.4 ? missing : 0, infection >= INFECTION_FROM ? 0.3 + infection / 150 : 0);
}

function findPatient(s) {
  const { doctor } = s, at = doctor.location, dimension = doctor.dimension;
  for (const c of specialCases) {
    const entity = attempt(() => c.find(doctor));
    if (entity) return { entity, special: c };
  }
  const crowd = [
    ...dimension.getEntities({ families: ["udaw_squad"], location: at, maxDistance: SIGHT }),
    ...dimension.getEntities({ type: DOCTOR, location: at, maxDistance: SIGHT }),
    ...dimension.getPlayers({ location: at, maxDistance: SIGHT })
  ];
  let best, score = 0;
  for (const e of crowd) {
    if (e.id === doctor.id || (s.gaveUp === e.id && system.currentTick < s.gaveUpUntil)) continue;
    const n = attempt(() => need(e)) ?? 0;
    // Que dos medicos no vayan al mismo teniendo otro herido
    const value = n - dist(at, e.location) * 0.01 - (e.hasTag(PATIENT_TAG) && s.patient?.id !== e.id ? 0.4 : 0);
    if (n > 0 && (!best || value > score)) { best = e; score = value; }
  }
  return best && { entity: best };
}

function release(s) {
  const p = s.patient;
  s.patient = s.special = undefined;
  if (p?.isValid) attempt(() => p.removeTag(PATIENT_TAG));
}

function treat(s) {
  const { doctor, patient, special } = s;
  s.busy = true;
  doctor.triggerEvent("udaw:busy");
  face(doctor, patient.location);
  attempt(() => doctor.playAnimation(ANIM + (special?.anim ?? "heal"), { controller: "udaw_doctor", blendOutTime: 0.2 }));
  const length = special?.ticks ?? 40;
  system.runTimeout(() => {
    if (!doctor.isValid || !patient.isValid) return;
    // Se ha alejado mientras tanto
    if (dist(doctor.location, patient.location) > (patient.typeId === "minecraft:player" ? REACH_PLAYER : REACH) + 3) return;
    face(doctor, patient.location);
    if (special) { attempt(() => special.treat(patient, doctor)); return; }
    heal(patient);
    provoke(doctor);
  }, Math.round(length * 0.6));
  system.runTimeout(() => {
    release(s);
    s.busy = false;
    s.next = system.currentTick + REST;
    if (doctor.isValid) attempt(() => doctor.triggerEvent("udaw:follow"));
  }, length);
}

function heal(patient) {
  const h = health(patient);
  const isPlayer = patient.typeId === "minecraft:player";
  if (!h || h.currentValue <= 0) return;
  h.setCurrentValue(Math.min(h.effectiveMax, h.currentValue + (isPlayer ? PLAYER_HEAL : TROOP_HEAL)));
  if (isPlayer) {
    playerReady.set(patient.id, system.currentTick + PLAYER_REST);
    treatInfection(patient, INFECTION_HEAL);
  }
  const l = patient.location;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    attempt(() => patient.dimension.spawnParticle("minecraft:villager_happy", { x: l.x + Math.cos(a) * 0.6, y: l.y + 0.5 + (i % 3) * 0.6, z: l.z + Math.sin(a) * 0.6 }));
  }
  attempt(() => patient.dimension.playSound("udaw.zombie.remedy", l, { volume: 0.8, pitch: 1.1 }));
}

/** El olor del remedio irrita a los zombis: los dos mas cercanos van a por el. */
function provoke(doctor) {
  attempt(() => {
    for (const z of doctor.dimension.getEntities({ families: ["zombie"], location: doctor.location, maxDistance: 12, closest: 2 })) {
      z.applyDamage(1, { cause: "entityAttack", damagingEntity: doctor });
    }
  });
}

function think(s) {
  const { doctor } = s, now = system.currentTick;
  if (s.busy || now < s.next) return;
  if (s.patient && (!s.patient.isValid || now > s.since + CHASE_LIMIT || (!s.special && !need(s.patient)))) {
    if (s.patient.isValid) { s.gaveUp = s.patient.id; s.gaveUpUntil = now + 200; }
    release(s);
    doctor.triggerEvent("udaw:follow");
  }
  if (!s.patient || !s.special) {
    const found = findPatient(s);
    if (!found) return;
    if (found.entity.id !== s.patient?.id) {
      release(s);
      s.patient = found.entity;
      s.special = found.special;
      s.since = now;
      s.patient.addTag(PATIENT_TAG);
      doctor.triggerEvent("udaw:tend");
    }
  }
  const reach = s.patient.typeId === "minecraft:player" ? REACH_PLAYER : REACH;
  if (dist(doctor.location, s.patient.location) <= reach) treat(s);
}

function register(doctor) {
  if (doctor.typeId !== DOCTOR || doctors.has(doctor.id)) return;
  doctors.set(doctor.id, { doctor, next: system.currentTick + 20 });
  attempt(() => doctor.triggerEvent("udaw:follow"));
}

system.runInterval(() => {
  for (const [id, s] of doctors) {
    if (!s.doctor.isValid) { release(s); doctors.delete(id); continue; }
    try { think(s); } catch (e) { console.warn(`[medico] ${e}`); }
  }
}, THINK_EVERY);

try {
  world.afterEvents.entitySpawn.subscribe((ev) => { attempt(() => register(ev.entity)); });
  world.afterEvents.entityLoad.subscribe((ev) => {
    // La etiqueta se guarda con la entidad: si el mundo se cerro a media cura, sobra
    attempt(() => { if (ev.entity.typeId !== "minecraft:player" && ev.entity.hasTag(PATIENT_TAG)) ev.entity.removeTag(PATIENT_TAG); });
    attempt(() => register(ev.entity));
  });
  world.afterEvents.playerSpawn.subscribe((ev) => { attempt(() => ev.player.removeTag(PATIENT_TAG)); });
} catch (error) {
  console.warn(`[event] Could not subscribe to world.entitySpawn/entityLoad/playerSpawn: ${error}`);
}
system.run(() => {
  for (const id of ["overworld", "nether", "the_end"]) {
    attempt(() => { for (const e of world.getDimension(id).getEntities({ type: DOCTOR })) register(e); });
  }
});
