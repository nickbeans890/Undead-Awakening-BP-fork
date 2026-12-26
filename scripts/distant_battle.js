/* Batallas lejanas: alguna noche se oye un combate a lo lejos.
 *
 * Es solo sonido. La batalla tiene un sitio fijo en el mundo, asi que todos los
 * jugadores la oyen venir del mismo lado, y cada vez mas floja si se alejan.
 *
 * Para probarla: /scriptevent udaw:battle */

import { world, system } from "@minecraft/server";
import { isMisty } from "./mist.js";
import { isSilent } from "./silence.js";

const NEXT_KEY = "udaw:battle_next";

// ───────── Ajustes ─────────
const ROLL_EVERY = 1200;            // una tirada por minuto
const CHANCE = 0.05;
const MIST_CHANCE = 0.2;            // con niebla se oye todo mas
const COOLDOWN = 36000;             // dia y medio de juego
const NIGHT = [13500, 21500];
const DISTANCE = [140, 200];
const HEARD = 340;                  // mas lejos ya no llega
const ARRIVED = 60;                 // quien se acerca tanto no encuentra a nadie
const CAVE_DEPTH = 12;
const EAR = 10;                     // el sonido se coloca a esta distancia, en su direccion

let battle;                         // { at, start, notes }
const attempt = (fn) => { try { return fn(); } catch { return undefined; } };
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const between = (a, b) => a + Math.random() * (b - a);
const pick = (list) => list[Math.floor(Math.random() * list.length)];

/** ¿Este jugador esta oyendo una batalla ahora mismo? */
export const hearsBattle = (player) => !!battle && flat(player.location, battle.at) < HEARD;

/** Escribe el combate entero: tiros sueltos, descargas, cañon, choque y final. */
export function compose(won = Math.random() < 0.5) {
  const notes = [];                 // [segundo, sonido, volumen]
  const add = (at, id, volume) => notes.push([at, `udaw.distant.${id}`, volume]);
  let t = 0;
  // 1. Alguien ha visto algo
  for (let i = 0, n = 3 + Math.floor(Math.random() * 3); i < n; i++) { add(t, "shot", between(0.4, 0.65)); t += between(1.2, 4.5); }
  add(t, "horde", 0.7); t += between(3, 4.5);
  // Un cruce de golpes: varios seguidos, casi todos de hoja (metal de Minecraft, ya filtrado)
  const exchange = (from, volume) => {
    for (let i = 0, at = from, n = 2 + Math.floor(Math.random() * 3); i < n; i++) {
      add(at, Math.random() < 0.7 ? "blade" : "shield", volume * between(0.55, 1));
      at += between(0.2, 0.55);
    }
  };
  // 2. Descargas cerradas y cañon
  for (let i = 0, n = 2 + Math.floor(Math.random() * 2); i < n; i++) {
    add(t, "volley", between(0.75, 0.95));
    if (Math.random() < 0.8) add(t + between(2, 4), "cannon", between(0.8, 1));
    if (Math.random() < 0.5) add(t + between(2.5, 5), "shot", 0.5);
    t += between(5, 8);
  }
  // 3. Los alcanzan
  add(t, "charge", 0.75); t += between(2, 3);
  const clash = 4 + Math.floor(Math.random() * 3);
  for (let i = 0; i < clash; i++) {
    const fade = 1 - (i / clash) * 0.45;
    add(t, "melee", 0.6 * fade);
    for (let k = 0, n = 3 - Math.floor(i / 2); k < n; k++) exchange(t + k * 1.5 + between(0, 0.9), 0.8 * fade);
    if (Math.random() < 0.6) add(t + between(0.5, 4), "shot", 0.55 * fade);
    if (Math.random() < 0.35) add(t + between(1, 4), "cannon", 0.75 * fade);
    if (Math.random() < 0.4) add(t + between(1, 4.5), "scream", 0.6 * fade);
    t += between(4.2, 5.2);
  }
  // 4. O los rematan, o queda uno solo disparando
  if (won) {
    for (let i = 0; i < 3; i++) { t += between(1.5, 3.5); add(t, "shot", 0.4 - i * 0.07); }
  } else {
    t += between(3, 5); add(t, "shot", 0.4);
    t += between(3.5, 6); add(t, "shot", 0.35);
    t += between(2, 3); add(t, "scream", 0.45);
    t += between(3, 4); add(t, "horde", 0.35);
  }
  return notes.sort((a, b) => a[0] - b[0]);
}

const outside = (player) => {
  if (player.dimension.id !== "minecraft:overworld") return false;
  const at = player.location;
  const top = attempt(() => player.dimension.getTopmostBlock({ x: Math.floor(at.x), z: Math.floor(at.z) }));
  return !top || top.location.y - at.y < CAVE_DEPTH;
};

function begin(player) {
  const angle = Math.random() * Math.PI * 2, r = between(...DISTANCE), l = player.location;
  battle = { at: { x: l.x + Math.cos(angle) * r, z: l.z + Math.sin(angle) * r }, start: system.currentTick, notes: compose() };
}

function play([, id, volume]) {
  for (const player of world.getAllPlayers()) {
    attempt(() => {
      if (!outside(player)) return;
      const l = player.location, d = flat(battle.at, l);
      if (d > HEARD || d < ARRIVED) return;
      const loud = Math.min(1, 1.25 - d / HEARD);
      if (loud <= 0) return;
      player.playSound(id, {
        location: { x: l.x + ((battle.at.x - l.x) / d) * EAR, y: l.y + 1, z: l.z + ((battle.at.z - l.z) / d) * EAR },
        volume: volume * loud, pitch: between(0.92, 1.06)
      });
    });
  }
}

system.runInterval(() => {
  if (!battle) return;
  const second = (system.currentTick - battle.start) / 20;
  while (battle.notes.length && battle.notes[0][0] <= second) play(battle.notes.shift());
  if (!battle.notes.length) battle = undefined;
}, 2);

system.runInterval(() => {
  attempt(() => {
    const time = world.getTimeOfDay();
    if (battle || isSilent() || time < NIGHT[0] || time > NIGHT[1]) return;
    if (Math.random() >= (isMisty() ? MIST_CHANCE : CHANCE)) return;
    const now = world.getAbsoluteTime(), next = world.getDynamicProperty(NEXT_KEY) ?? 0;
    // Si alguien atraso el reloj del mundo, la espera guardada no vale
    if (now < next && next - now <= COOLDOWN) return;
    const players = world.getAllPlayers().filter(outside);
    if (!players.length) return;
    begin(pick(players));
    world.setDynamicProperty(NEXT_KEY, now + COOLDOWN);
  });
}, ROLL_EVERY);

try {
  system.afterEvents.scriptEventReceive.subscribe((ev) => {
    if (ev.id === "udaw:battle" && ev.sourceEntity?.typeId === "minecraft:player") attempt(() => begin(ev.sourceEntity));
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to scriptEventReceive: ${error}`);
}
