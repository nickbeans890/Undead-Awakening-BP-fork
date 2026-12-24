import { MolangVariableMap } from "@minecraft/server";

/* Efectos de polvora, fuego e impacto. Cada uno es UN emisor del resource pack
 * que suelta todas sus particulas en el cliente; la direccion viaja en
 * variable.direction. */

const UP = { x: 0, y: 1, z: 0 };

function emit(dimension, name, at, direction, size) {
    try {
        const vars = new MolangVariableMap();
        vars.setVector3("variable.direction", direction ?? UP);
        if (size !== undefined) vars.setFloat("variable.size", size);
        dimension.spawnParticle(name, at, vars);
    } catch (_) {}
}

/** Disparo de un arma de mano: destello, humo hacia delante y chispas. */
export function gunBlast(dimension, muzzle, direction, fiery = false) {
    emit(dimension, "udaw:muzzle_flash", muzzle, direction, 0.55);
    emit(dimension, "udaw:muzzle_smoke", muzzle, direction);
    emit(dimension, fiery ? "udaw:fire_burst" : "udaw:gun_sparks", muzzle, direction);
}

/** Canonazo: destello grande y una nube que se queda flotando. */
export function cannonBlast(dimension, muzzle, direction, fiery = false) {
    emit(dimension, "udaw:muzzle_flash", muzzle, direction, 1.6);
    emit(dimension, "udaw:cannon_smoke", muzzle, direction);
    emit(dimension, "udaw:gun_sparks", muzzle, direction);
    if (fiery) emit(dimension, "udaw:fire_burst", muzzle, direction);
}

export const impactDust = (dimension, at) => emit(dimension, "udaw:impact_dust", at);
export const waterSplash = (dimension, at) => emit(dimension, "udaw:water_splash", at);
export const woodSplinters = (dimension, at, direction) => emit(dimension, "udaw:wood_splinters", at, direction);

/** Circulo naranja en el suelo: donde va a caer algo, durante `seconds`. */
export function dangerRing(dimension, at, radius, seconds) {
    try {
        const vars = new MolangVariableMap();
        vars.setFloat("variable.size", radius);
        vars.setFloat("variable.time", seconds);
        dimension.spawnParticle("udaw:danger_ring", { x: at.x, y: at.y + 0.08, z: at.z }, vars);
    } catch (_) {}
}
