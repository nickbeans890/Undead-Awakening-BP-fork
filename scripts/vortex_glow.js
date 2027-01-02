/* La luz del vortice, visible desde cualquier parte.
 *
 * El juego no dibuja nada mas alla de la distancia de renderizado, asi que de noche a
 * cada jugador se le pinta su propio resplandor cerca, en la direccion de la fortaleza.
 * Es mas pequeño cuanto mas lejos esta y lo tapan los montes y los arboles. Al llegar,
 * el punto falso y el de verdad son el mismo: se funde con el vortice sin que se note.
 *
 * Entre NEAR y REAL el embudo es una particula: a esa distancia las entidades ya no se ven.
 *
 * Para probarlo de dia o con lluvia: /scriptevent udaw:glow (otra vez para quitarlo) */

import { world, system, MolangVariableMap } from "@minecraft/server";
import { t } from "./i18n.js";
import { isMisty } from "./mist.js";
import { discover } from "./journal.js";
import { vortexAt } from "./entities/fortress.js";

export const WEATHER = "udaw:weather_clear";      // false mientras llueve

// ───────── Ajustes ─────────
const STEP = 16;                      // la mitad de lo que dura la particula: se funden
const HORIZON = [44, 96];             // a que distancia se pinta, segun el dispositivo
const NEAR = 60;                      // mas cerca se ve la entidad (tools/generate-vortex.py)
const REAL = 150;                     // desde aqui se ve el embudo
const TALL = 100;                     // alto de la luz junto al vortice
const SHRINK = 0.42;                  // 1 seria la perspectiva real: a 1500 bloques no se veria
const NIGHT = [12800, 13800, 22300, 23300];   // sale, entera, se va, fuera
const CAVE_DEPTH = 12;

const attempt = (fn) => { try { return fn(); } catch { return undefined; } };
let forced = false;

const numbers = (values) => {
  const map = new MolangVariableMap();
  for (const name in values) map.setFloat(`variable.${name}`, values[name]);
  return map;
};

/** 0 de dia, 1 de noche cerrada y despejada. */
function darkness() {
  if (forced) return 1;
  if (isMisty() || world.getDynamicProperty(WEATHER) === false) return 0;
  const time = world.getTimeOfDay(), [a, b, c, d] = NIGHT;
  return Math.max(0, Math.min(1, (time - a) / (b - a), (d - time) / (d - c)));
}

/** Hasta donde se puede pintar para este jugador sin que quede fuera de su vista. */
function horizon(player, dx, dz) {
  const seen = (attempt(() => player.clientSystemInfo.maxRenderDistance) ?? 8) * 16 * 0.7;
  const l = player.location;
  for (const share of [1, 0.75, 0.55]) {
    const r = Math.max(HORIZON[0], Math.min(HORIZON[1], seen)) * share;
    if (player.dimension.isChunkLoaded({ x: l.x + dx * r, y: l.y, z: l.z + dz * r })) return r;
  }
  return HORIZON[0] * 0.5;
}

function paint(player, vortex, dark) {
  const eye = player.getHeadLocation();
  const x = vortex.x - eye.x, z = vortex.z - eye.z, far = Math.hypot(x, z);
  const away = Math.hypot(far, vortex.y - eye.y);
  const real = vortex.built && far < REAL && player.dimension.isChunkLoaded(vortex);
  if (real && away > NEAR) player.spawnParticle("udaw:vortex_far", { ...vortex, y: vortex.y + 9 }, numbers({ wide: 32, tall: 32 }));
  // Al llegar, el resplandor deja paso a la luz que sale del vortice
  const mix = real ? Math.max(0, Math.min(1, (far - 40) / (HORIZON[1] - 40))) : 1;
  if (mix < 1) {
    player.spawnParticle("udaw:vortex_beam", { ...vortex, y: vortex.y + TALL / 2 }, numbers({ wide: 12, tall: TALL, alpha: (0.35 + dark * 0.5) * (1 - mix) }));
    if (away < NEAR) player.spawnParticle("udaw:vortex_motes", { ...vortex, y: vortex.y - 4 });
  }
  if (!dark || !mix) return;
  const top = attempt(() => player.dimension.getTopmostBlock({ x: Math.floor(eye.x), z: Math.floor(eye.z) }));
  if (top && top.location.y - eye.y > CAVE_DEPTH) return;      // bajo tierra no se veria
  const share = Math.min(1, horizon(player, x / far, z / far) / far);
  const tall = TALL * share ** SHRINK;
  // En el dibujo, el foco de la luz queda al 86 % de la altura
  player.spawnParticle("udaw:vortex_glow",
    { x: eye.x + x * share, y: eye.y + (vortex.y - eye.y) * share + tall * 0.36, z: eye.z + z * share },
    numbers({ wide: tall / 2, tall, alpha: dark * mix * 0.8 }));
  if (dark === 1 && !forced) discover(player, "glow");
}

system.runInterval(() => {
  const vortex = attempt(vortexAt);
  if (!vortex) return;
  const dark = darkness();
  for (const player of world.getAllPlayers()) {
    attempt(() => { if (player.dimension.id === "minecraft:overworld") paint(player, vortex, dark); });
  }
}, STEP);

try {
  world.afterEvents.weatherChange.subscribe((ev) => {
    if (ev.dimension === "overworld" || ev.dimension === "minecraft:overworld") world.setDynamicProperty(WEATHER, `${ev.newWeather}` === "Clear");
  });
  system.afterEvents.scriptEventReceive.subscribe((ev) => {
    if (ev.id !== "udaw:glow") return;
    forced = !forced;
    const player = /** @type {import("@minecraft/server").Player} */ (ev.sourceEntity);
    attempt(() => player.sendMessage(t(!vortexAt() ? "udaw.fortress.searching" : forced ? "udaw.fortress.glow_on" : "udaw.fortress.glow_off")));
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to vortex glow events: ${error}`);
}
