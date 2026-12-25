import { gunBlast } from "../fx.js";
import { world, system } from "@minecraft/server";

const VANILLA_PILLAGER   = "minecraft:pillager";
const LEGACY_PILLAGER    = "udaw:pillager";   // el de antes llevaba las dos armas
const SOLDIER_ID         = "udaw:pillager_soldier";
const OFFICER_ID         = "udaw:pillager_officer";
const OFFICER_CHANCE     = 0.25; // uno de cada cuatro
const CANNON_ID          = "udaw:pillager_cannon";
const VANILLA_VINDICATOR = "minecraft:vindicator";
const PILLAGERZOMBIE_ID  = "udaw:pillagerzombie";
const FORT_GUARD         = "udaw_fort_guard"; // los de la fortaleza (fortress.js) se quedan como son
const PILLAGER_BULLET_ID = "udaw:pillagerbullet";
const SPAWN_CHANCE       = 0.10; // 10%
const CANNON_SPAWN_CHANCE = 0.05; // 5%

/* Boca del arma respecto al cuerpo, y su sonido */
export const TROOPS = {
    [SOLDIER_ID]: { shot: "arquebusshot", forward: 1.5, side: 0.25, up: 1.35 },
    [OFFICER_ID]: { shot: "flintlockshoot", forward: 0.95, side: 0.3, up: 1.25 },
};

/* ================= REEMPLAZO ALEATORIO ================= */

const pickTroop = () => (Math.random() < OFFICER_CHANCE ? OFFICER_ID : SOLDIER_ID);

// Como nacio cada pillager vanilla: el sustituto debe unirse
// igual a la raid o a la patrulla. Los capitanes no se tocan, llevan el estandarte.
const bornAs = new Map();
const PASS_ON = new Set(["minecraft:spawn_for_raid", "minecraft:spawn_as_patrol_follower"]);

try {
    world.afterEvents.dataDrivenEntityTrigger.subscribe((event) => {
        if (!bornAs.size) system.runTimeout(() => bornAs.clear(), 3); // despues de todos los reemplazos
        bornAs.set(event.entity.id, event.eventId);
    }, {
        entityTypes: [VANILLA_PILLAGER],
        eventTypes: [...PASS_ON, "minecraft:spawn_as_illager_captain", "minecraft:promote_to_illager_captain", "minecraft:promote_to_patrol_captain"]
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to world.dataDrivenEntityTrigger: ${error}`);
}

function replacePillager(entity, newTypeId) {
    const id = entity.id;
    const loc = entity.location;
    const dim = entity.dimension;
    let birth = bornAs.get(id);

    system.run(() => {
        try {
            if (!entity.isValid || entity.hasTag(FORT_GUARD)) return;
            birth ??= bornAs.get(id);
            if (birth && !PASS_ON.has(birth)) return;
            const rot = entity.getRotation();
            const spawnEvent = TROOPS[newTypeId] ? birth : undefined;
            const mob = dim.spawnEntity(newTypeId, loc, spawnEvent ? { spawnEvent } : undefined);
            mob.setRotation(rot);
            entity.remove();
        } catch (_) {}
    });
}

/** Boca del arma y hacia donde apunta. */
export function muzzleOf(owner) {
    const troop = TROOPS[owner.typeId];
    const { x, y, z } = owner.location;
    const rad = (owner.getRotation().y * Math.PI) / 180;
    const f = { x: -Math.sin(rad), y: 0, z: Math.cos(rad) };
    return { f, muzzle: { x: x + f.x * troop.forward - f.z * troop.side, y: y + troop.up, z: z + f.z * troop.forward + f.x * troop.side } };
}

/** El disparo lo decide la IA (o el oficial, en patrol.js); aqui se ve, se oye y empieza la recarga. */
function onShot(bullet) {
    const owner = bullet.getComponent("minecraft:projectile")?.owner;
    const troop = owner && TROOPS[owner.typeId];
    if (!troop) return;

    owner.triggerEvent("udaw:fired");

    const { muzzle, f } = muzzleOf(owner);
    owner.dimension.playSound(troop.shot, muzzle, { volume: 3 });
    gunBlast(owner.dimension, muzzle, f);
}

const upgradeLegacy = (entity) => {
    if (entity.typeId === LEGACY_PILLAGER) replacePillager(entity, pickTroop());
};

try {
    world.afterEvents.entitySpawn.subscribe((event) => {
        const entity = event.entity;
        const id = entity.typeId;

        /* --- Reemplazar pillager vanilla --- */
        if (id === VANILLA_PILLAGER) {
            const roll = Math.random();
            if (roll < CANNON_SPAWN_CHANCE) {
                replacePillager(entity, CANNON_ID);
                return;
            }
            if (roll > CANNON_SPAWN_CHANCE + SPAWN_CHANCE) return;
            replacePillager(entity, pickTroop());
            return;
        }

        /* --- Bala disparada por un soldado o un oficial --- */
        if (id === PILLAGER_BULLET_ID) {
            system.run(() => { try { onShot(entity); } catch (_) {} });
            return;
        }

        upgradeLegacy(entity);
    });
    world.afterEvents.entityLoad.subscribe((event) => { try { upgradeLegacy(event.entity); } catch (_) {} });
} catch (error) {
    console.warn(`[event] Could not subscribe to world.entitySpawn/entityLoad: ${error}`);
}

/* ================= CONVERSIÓN POR ZOMBIE ================= */

try {
    world.afterEvents.entityDie.subscribe((event) => {
        const deadEntity = event.deadEntity;
        const damageSource = event.damageSource;
    
        if (!damageSource.damagingEntity) return;
    
        const attackerTypeId = damageSource.damagingEntity.typeId;
        if (!attackerTypeId.includes("zombie")) return;
    
        const loc = deadEntity.location;
        const dim = deadEntity.dimension;
    
        system.run(() => {
            try {
                /* Convertir pillager vanilla a pillagerzombie */
                if (deadEntity.typeId === VANILLA_PILLAGER) {
                    const pillagerzombie = dim.spawnEntity(PILLAGERZOMBIE_ID, loc);
                    pillagerzombie.setRotation(deadEntity.getRotation());
                }
                /* Convertir pillager custom a pillagerzombie */
                else if (deadEntity.typeId === LEGACY_PILLAGER || TROOPS[deadEntity.typeId]) {
                    const pillagerzombie = dim.spawnEntity(PILLAGERZOMBIE_ID, loc);
                    pillagerzombie.setRotation(deadEntity.getRotation());
                }
                /* Convertir vindicator vanilla a vindicatorzombie */
                else if (deadEntity.typeId === VANILLA_VINDICATOR) {
                    const vindicatorzombie = dim.spawnEntity("udaw:vindicatorzombie", loc);
                    vindicatorzombie.setRotation(deadEntity.getRotation());
                }
            } catch (_) {}
        });
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to world.entityDie: ${error}`);
}

// ───────── Fuego amigo ─────────
const isIllager = (e) => !!e?.isValid && e.matches({ families: ["illager"], excludeFamilies: ["zombie"] });
try {
    // Ni las balas ni las granadas de los saqueadores hieren a los suyos
    world.beforeEvents.entityHurt.subscribe((ev) => {
        try {
            const { cause, damagingEntity } = ev.damageSource;
            if (cause !== "projectile" && cause !== "entityExplosion") return;
            if (isIllager(damagingEntity) && isIllager(ev.hurtEntity)) ev.cancel = true;
        } catch (_) {}
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to world.beforeEvents.entityHurt: ${error}`);
}
