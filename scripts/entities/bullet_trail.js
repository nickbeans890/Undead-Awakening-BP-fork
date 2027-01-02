import { waterSplash } from "../fx.js";
import { world, system } from "@minecraft/server";
import { slugStopped } from "./cannonball.js";

const BULLET_IDS = new Set(["udaw:bullet", "udaw:bullet2", "udaw:bullet3", "udaw:bullet_kalthoff", "udaw:bullet_lorenzoni", "udaw:cannonbullet", "udaw:pillagerbullet", "udaw:pillagercannonbullet"]);
const TRAIL_INTERVAL = 4;
const SMOKE_PARTICLE = "udaw:bullet_trail";
const FIRE_PARTICLE = "udaw:fire_trail";
// Las balas de canon levantan una columna de agua al caer al mar
const CANNONBALLS = new Set(["udaw:cannonbullet", "udaw:pillagercannonbullet"]);

function splash(rec, dx, dy, dz) {
    const length = Math.hypot(dx, dy, dz);
    if (length < 0.1) return;
    const { dimension } = rec.entity;
    const hit = dimension.getBlockFromRay({ x: rec.x, y: rec.y, z: rec.z }, { x: dx, y: dy, z: dz }, { maxDistance: length, includeLiquidBlocks: true });
    if (!hit?.block.isLiquid) return;
    rec.splashed = true;
    const { x, y, z } = hit.block.location;
    if (hit.block.typeId.endsWith("lava")) return;
    const at = { x: x + hit.faceLocation.x, y: y + 1, z: z + hit.faceLocation.z };
    waterSplash(dimension, at);
    dimension.playSound("random.splash", at, { volume: 2, pitch: 0.6 });
}

// id -> {entity, x, y, z, still}. Solo echan humo en movimiento;
// quietas se olvidan para no apilar humo en el suelo.
const bullets = new Map();

try {
    world.afterEvents.entitySpawn.subscribe((ev) => {
        if (!BULLET_IDS.has(ev.entity.typeId)) return;
        try {
            const l = ev.entity.location;
            bullets.set(ev.entity.id, { entity: ev.entity, x: l.x, y: l.y, z: l.z, still: 0, splashed: !CANNONBALLS.has(ev.entity.typeId) });
        } catch (_) {}
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to world.entitySpawn: ${error}`);
}

system.runInterval(() => {
    for (const [id, rec] of bullets) {
        let loc = null;
        try {
            if (!rec.entity.isValid) { bullets.delete(id); continue; }
            loc = rec.entity.location;
        } catch (_) { bullets.delete(id); continue; }

        const dx = loc.x - rec.x;
        const dy = loc.y - rec.y;
        const dz = loc.z - rec.z;

        if (dx * dx + dy * dy + dz * dz < 0.02) {
            rec.still++;
            // A la segunda: recien disparada, la primera vez puede no haberse movido aun
            if (rec.still === 2) { try { slugStopped(rec.entity); } catch (_) {} }
            if (rec.still > 5) bullets.delete(id);
            continue;
        }

        if (!rec.splashed) { try { splash(rec, dx, dy, dz); } catch (_) {} }

        rec.x = loc.x;
        rec.y = loc.y;
        rec.z = loc.z;
        rec.still = 0;

        try {
            let fiery = false;
            try { fiery = rec.entity.typeId === "udaw:bullet3" || rec.entity.hasTag("udaw:inc"); } catch (_) {}
            rec.entity.dimension.spawnParticle(fiery ? FIRE_PARTICLE : SMOKE_PARTICLE, loc);
        } catch (_) {}
    }
}, TRAIL_INTERVAL);
