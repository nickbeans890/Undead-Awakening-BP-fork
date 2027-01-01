import { system } from "@minecraft/server";
import { trackType } from "../globalVar/tracker.js";

const tntZombies = trackType("udaw:zombietnt");

const explodingEntities = new Set();

function onStartExploding(entity) {
    const pos = entity.location;
    const dim = entity.dimension;

    // Sonido de creeper
    try {
        dim.runCommand(`playsound mob.creeper.say @a ${pos.x} ${pos.y} ${pos.z} 1.0 0.6`);
    } catch (_) {}

    // Reproducir las partículas varias veces seguidas con pequeño delay entre cada oleada
    for (let i = 0; i < 4; i++) {
        system.runTimeout(() => {
            try {
                // Leer posición actual de la entidad en cada oleada para que siga su movimiento
                const current = entity.location;
                const center  = { x: current.x, y: current.y + 1.0, z: current.z };
                dim.spawnParticle("minecraft:critical_hit_emitter", center);
                dim.spawnParticle("minecraft:critical_hit_emitter", center);
                dim.spawnParticle("minecraft:lava_particle", center);
                dim.spawnParticle("minecraft:lava_particle", center);
            } catch (_) {}
        }, i * 10); // Oleada cada 10 ticks (0.5 segundos)
    }
}

function onStopExploding(entity) {
    const pos = entity.location;
    const dim = entity.dimension;

    try {
        dim.runCommand(`playsound minecraft:extinguish_fire @a ${pos.x} ${pos.y} ${pos.z} 1.0 1.0`);
    } catch (_) {}

    try {
        dim.spawnParticle("minecraft:basic_smoke_particle", { x: pos.x, y: pos.y + 1.0, z: pos.z });
    } catch (_) {}
}

system.runInterval(() => {
    for (const [id, entity] of tntZombies) {
        try {
            if (!entity.isValid) { tntZombies.delete(id); continue; }
            const isExploding = entity.hasComponent("minecraft:is_baby");
            if (isExploding === explodingEntities.has(id)) continue;
            if (isExploding) {
                explodingEntities.add(id);
                onStartExploding(entity);
            } else {
                explodingEntities.delete(id);
                onStopExploding(entity);
            }
        } catch (_) {}
    }
    for (const id of explodingEntities) {
        if (!tntZombies.has(id)) explodingEntities.delete(id);
    }
}, 2);
