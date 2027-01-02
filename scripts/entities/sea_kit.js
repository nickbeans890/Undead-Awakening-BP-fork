/* Lo que comparten los zombis del mar: saber donde hay agua y moverse por ella
 * a velocidad fija, sin depender de la navegacion del motor. */

import { system } from "@minecraft/server";
import { attempt } from "./zombie_kit.js";

export const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

const WET = /water|kelp|seagrass|bubble_column/;
export const isWater = (dimension, x, y, z) =>
  WET.test(attempt(() => dimension.getBlock({ x: Math.floor(x), y: Math.floor(y), z: Math.floor(z) })?.typeId) ?? "");
/** true si hay agua `up` bloques por encima de sus pies. */
export const wet = (e, up = 0.2) => { const l = e.location; return isWater(e.dimension, l.x, l.y + up, l.z); };

/** Deja a la entidad justo con esa velocidad (bloques por tick). */
export function steer(e, v) {
  const now = e.getVelocity();
  e.applyImpulse({ x: v.x - now.x, y: v.y - now.y, z: v.z - now.z });
}

/** Velocidad vertical para flotar con `depth` bloques del cuerpo bajo el agua. */
export function bob(e, depth, rise = 0.14) {
  if (wet(e, depth + 0.8)) return rise;
  if (wet(e, depth + 0.1)) return 0.04;
  return wet(e, depth - 0.15) ? 0 : -0.06;
}

/** El punto mas alto de esa columna: su altura y si es agua. */
export function surfaceAt(dimension, x, z) {
  const top = attempt(() => dimension.getTopmostBlock({ x: Math.floor(x), z: Math.floor(z) }));
  if (!top) return undefined;
  let y = top.location.y;
  // Por si la busqueda atraviesa el agua y devuelve el fondo
  for (let k = 0; k < 48 && isWater(dimension, x, y + 1, z); k++) y++;
  return { y, water: isWater(dimension, x, y, z) };
}

const AROUND = Array.from({ length: 8 }, (_, i) => ({ x: Math.cos(i * Math.PI / 4), z: Math.sin(i * Math.PI / 4) }));

/** Agua junto a una orilla, a esa distancia de `at`; nada si en esos intentos no la encuentra. */
export function shoreWater(dimension, at, [near, far], tries) {
  for (let i = 0; i < tries; i++) {
    const a = Math.random() * Math.PI * 2, r = near + Math.random() * (far - near);
    const x = at.x + Math.cos(a) * r, z = at.z + Math.sin(a) * r, here = surfaceAt(dimension, x, z);
    if (!here?.water || Math.abs(here.y - at.y) > 16) continue;
    if (AROUND.some((d) => { const s = surfaceAt(dimension, x + d.x * 6, z + d.z * 6); return s && !s.water && Math.abs(s.y - here.y) < 4; })) return { x, y: here.y, z };
  }
  return undefined;
}

/** Hacia donde queda el agua mas cercana, o nada si no hay a `far` bloques. */
export function towardsWater(dimension, at, far = 6) {
  for (let r = 1; r <= far; r++) {
    for (const d of AROUND) for (const y of [0, -1, -2]) if (isWater(dimension, at.x + d.x * r, at.y + y, at.z + d.z * r)) return d;
  }
  return undefined;
}

// ───────── Barcos ─────────
export const SHIP = "udaw:big_ship";
export const HOSTILE_SHIP = "udaw:big_ship_hostile";
const BOW = 5.5, STERN = -9.5;          // extremos del casco, a lo largo, medidos en el modelo

/** Un punto en ejes del barco (a lo largo y de costado) pasado al mundo. */
export function onShip(ship, along, side, up) {
  const a = (ship.getRotation().y * Math.PI) / 180, l = ship.location;
  return { x: l.x - Math.sin(a) * along + Math.cos(a) * side, y: l.y + up, z: l.z + Math.cos(a) * along + Math.sin(a) * side };
}

/** Distancia horizontal de un punto al casco; 0 si esta encima o debajo. */
export function hullGap(ship, at, halfWidth = 2.6) {
  const a = (ship.getRotation().y * Math.PI) / 180, l = ship.location, x = at.x - l.x, z = at.z - l.z;
  const along = -Math.sin(a) * x + Math.cos(a) * z, side = Math.cos(a) * x + Math.sin(a) * z;
  return Math.hypot(along - clamp(along, STERN, BOW), side - clamp(side, -halfWidth, halfWidth));
}

/** Mapa con caducidad: id -> tick. Se limpia solo cuando crece. */
export function timers() {
  const map = new Map();
  return {
    set(id, ticks) {
      const now = system.currentTick;
      if (map.size > 40) for (const [k, t] of map) if (t < now) map.delete(k);
      map.set(id, now + ticks);
    },
    has: (id) => (map.get(id) ?? 0) > system.currentTick
  };
}
