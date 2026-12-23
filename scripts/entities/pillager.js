import { gunBlast } from "../fx.js";
import { world, system } from "@minecraft/server";

const VANILLA_PILLAGER   = "minecraft:pillager";
const CUSTOM_PILLAGER    = "udaw:pillager";
const CANNON_ID          = "udaw:pillager_cannon";
const VANILLA_VINDICATOR = "minecraft:vindicator";
const PILLAGERZOMBIE_ID  = "udaw:pillagerzombie";
const BULLET_ID          = "udaw:bullet";
const PILLAGER_BULLET_ID = "udaw:pillagerbullet";
const SPAWN_CHANCE       = 0.10; // 10%
const CANNON_SPAWN_CHANCE = 0.05; // 5%

/* ================= REEMPLAZO ALEATORIO ================= */

function replacePillager(entity, newTypeId) {
    const loc = entity.location;
    const dim = entity.dimension;

    system.run(() => {
        try {
            const rot = entity.getRotation();
            entity.remove();
            const mob = dim.spawnEntity(newTypeId, loc);
            mob.setRotation(rot);
        } catch (_) {}
    });
}

try {
    world.afterEvents.entitySpawn.subscribe((event) => {
        const entity = event.entity;
    
        /* --- Reemplazar pillager vanilla --- */
        if (entity.typeId === VANILLA_PILLAGER) {
            const roll = Math.random();
            if (roll < CANNON_SPAWN_CHANCE) {
                replacePillager(entity, CANNON_ID);
                return;
            }
            if (roll > CANNON_SPAWN_CHANCE + SPAWN_CHANCE) return;
            replacePillager(entity, CUSTOM_PILLAGER);
            return;
        }
    
        /* --- Bala disparada por pillager custom --- */
        if (entity.typeId === BULLET_ID || entity.typeId === PILLAGER_BULLET_ID) {
            system.run(() => {
                try {
                    const projectile = entity.getComponent("minecraft:projectile");
                    if (!projectile) return;
                    const owner = projectile.owner;
                    if (!owner || owner.typeId !== CUSTOM_PILLAGER) return;
    
                    const pos = owner.location;
                    const dim = owner.dimension;
                    const rot = owner.getRotation();
                    const rad = (rot.y * Math.PI) / 180;
    
                    const muzzlePos = {
                        x: pos.x + (-Math.sin(rad) * 0.8),
                        y: pos.y + 1.4,
                        z: pos.z + (Math.cos(rad) * 0.8)
                    };
    
                    // Sonido
                    owner.runCommand(`playsound flintlockshoot @a[r=60] ${muzzlePos.x} ${muzzlePos.y} ${muzzlePos.z} 1.0 1.0`);
    
                    // Particulas — mismas que la pistola del jugador
                    gunBlast(dim, muzzlePos, { x: -Math.sin(rad), y: 0, z: Math.cos(rad) });
                } catch (_) {}
            });
        }
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to world.entitySpawn: ${error}`);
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
                else if (deadEntity.typeId === CUSTOM_PILLAGER) {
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