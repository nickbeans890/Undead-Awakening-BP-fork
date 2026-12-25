/* Grupos de zombis comunes. El juego hace aparecer udaw:spawner, que dura un
 * instante, y aqui se cambia por el grupo. El tope cuenta zombis de verdad: el
 * density_limit de su spawn rule solo cuenta spawners, que ya no estan. */

import { world } from "@minecraft/server";
import { attempt, flat } from "./zombie_kit.js";

const SPAWNER = "udaw:spawner", COMMON = "udaw:zombiecomun";
const PACK = [2, 4];
const MAX_NEAR = 12, NEAR = 64;         // comunes alrededor del jugador mas cercano

function spawnPack(spawner) {
  const { dimension, location } = spawner;
  const player = dimension.getPlayers().sort((a, b) => flat(a.location, location) - flat(b.location, location))[0];
  const alive = dimension.getEntities({ type: COMMON, location: player?.location ?? location, maxDistance: NEAR }).length;
  const size = PACK[0] + Math.floor(Math.random() * (PACK[1] - PACK[0] + 1));
  for (let i = Math.min(size, MAX_NEAR - alive); i > 0; i--) dimension.spawnEntity(COMMON, location);
}

try {
  world.afterEvents.entitySpawn.subscribe((ev) => {
    if (attempt(() => ev.entity.typeId) === SPAWNER) attempt(() => spawnPack(ev.entity));
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to world.entitySpawn: ${error}`);
}
