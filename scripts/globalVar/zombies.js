// ══════════════════════════════════════════════════════════════════════
//  CATÁLOGO DE ZOMBIS DEL PACK
//
//  Una sola fuente de verdad para los dos sistemas que necesitan saber
//  "qué es un zombi": la infeccion (que infecta) y la horda (que da la
//  alerta y marca el foco).
//
//  Los 15 zombis del pack declaran la familia "zombie" (con el componente
//  legacy minecraft:type_family), asi que las consultas espaciales por
//  familia los encuentran a todos de una vez.
// ══════════════════════════════════════════════════════════════════════

export const ZOMBIE_FAMILY = "zombie";

// Los 15 zombis del pack + los dos de vanilla.
export const ZOMBIE_IDS = new Set([
    "udaw:zombiecomun",
    "udaw:zombie_cuirassier",
    "udaw:zombie_golem",
    "udaw:zombie_ravager",
    "udaw:zombie_soldier",
    "udaw:zombie_viral",
    "udaw:zombierange",
    "udaw:zombieminer",
    "udaw:zombie_lance",
    "udaw:zombie_igniter",
    "udaw:zombie_shovel",
    "udaw:zombiewc",
    "udaw:zombie_fisher",
    "udaw:zombie_boarder",
    "udaw:zombie_ballast",
    "udaw:zombie_caulker",
    "udaw:zombie_ferryman",
    "udaw:zombie_castaway",
    "udaw:zombie_netter",
    "udaw:zombie_mine",
    "udaw:plzombie",
    "udaw:pillagerzombie",
    "udaw:vindicatorzombie",
    "udaw:evocatorzombie",
    "udaw:zombietnt",
    "minecraft:zombie",
    "minecraft:zombie_villager_v2"
]);

/**
 * ¿La entidad es un zombi (y no un cadaver con "zombie" en el nombre)?
 * La lista explicita es la via rapida; el nombre es el respaldo para
 * cualquier zombi que se anada al pack sin tocar este fichero.
 */
export function isZombie(entity) {
    if (!entity) return false;
    const id = entity.typeId;
    if (typeof id !== "string") return false;
    if (id.indexOf("corpse") !== -1) return false;
    if (ZOMBIE_IDS.has(id)) return true;
    return id.indexOf("zombie") !== -1;
}

/**
 * Dueño de un proyectil, sea del pack (udaw:bullet, udaw:oil_bottle_v2,
 * udaw:fish_hook...) o de vanilla (minecraft:arrow, minecraft:snowball).
 */
export function projectileOwner(projectile) {
    if (!projectile) return null;
    try {
        const comp = projectile.getComponent("minecraft:projectile");
        const owner = comp && comp.owner;
        if (owner && owner.isValid) return owner;
    } catch (_) {}
    return null;
}

/**
 * Quien ha causado el daño, sea golpe directo, proyectil o explosion.
 * Devuelve null si no hay nadie detrás del daño.
 */
export function resolveAttacker(damageSource) {
    if (!damageSource) return null;
    // 1) El proyectil que impacta.
    const projectile = damageSource.damagingProjectile;
    if (projectile) return projectileOwner(projectile);
    // 2) La entidad que causa el daño (melee, explosion del zombi TNT...).
    const direct = damageSource.damagingEntity;
    if (direct) {
        // Algunos disparos del pack llegan como "damagingEntity" siendo el proyectil.
        const owner = projectileOwner(direct);
        if (owner) return owner;
        return direct;
    }
    return null;
}
