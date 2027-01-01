import { world, system } from "@minecraft/server";

/* Jugadores derribados: no se mueven durante unos ticks. La etiqueta queda en el jugador,
 * asi que si sale de la partida en el suelo se le devuelve el control al volver. */

const TAG = "udaw_floored";

function free(player) {
    try {
        player.runCommand("inputpermission set @s movement enabled");
        player.removeTag(TAG);
    } catch (_) {}
}

export function floorPlayer(player, ticks) {
    player.addTag(TAG);
    player.runCommand("inputpermission set @s movement disabled");
    system.runTimeout(() => free(player), ticks);
}

try {
    world.afterEvents.playerSpawn.subscribe(({ player }) => {
        try { if (player.hasTag(TAG)) free(player); } catch (_) {}
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to world.playerSpawn: ${error}`);
}
