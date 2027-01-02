import { cannonBlast } from "../fx.js";
import { world, system, ItemStack } from "@minecraft/server";
import { raw } from "../i18n.js";
import { prepareSlug } from "./cannonball.js";
import { LOADS, POWDER, READY, emptyCannon, hasPowder, getLoad, getStage, itemOf, labelOf, loaderOf, needsOnlyRam, riddenCannon, startReload } from "./cannon_reload.js";

const CANNON_ID      = "udaw:cannon";
const BULLET_ID      = "udaw:cannonbullet";
const FLINT_STEEL    = "minecraft:flint_and_steel";
const SPAWN_EGG      = "udaw:cannon_spawn_egg";

const mountedPlayers = new Map(); // id del jugador -> { cannon, push, at }

/* ================= UTILIDADES ================= */

function refund(player, itemId, amount) {
    const stack = new ItemStack(itemId, amount);
    try {
        const inv = player.getComponent("inventory").container;
        if (inv && inv.emptySlotsCount > 0) {
            inv.addItem(stack);
            return;
        }
    } catch (_) {}
    try { player.dimension.spawnItem(stack, player.location); } catch (_) {}
}

function cannonBar(player, text) {
    // Estado del canon a la hotbar (no al chat)
    try { player.onScreenDisplay.setActionBar(text); } catch (_) {}
}

const FAN_ANGLES = [-10, -7.5, -5, -2.5, 0, 0, 2.5, 5, 7.5, 10];
const FAN_COUNT = 10;
const INC_COUNT = 6;
const SOLID_SPEED = 4.5;
const SHOT_SPEED = 2.5;

function getMuzzlePos(cannon) {
    const pos = cannon.location;
    const rot = cannon.getRotation();

    const rad = (rot.y * Math.PI) / 180;

    return {
        x: pos.x + (-Math.sin(rad) * 2.0),
        y: pos.y + 0.7,
        z: pos.z + (Math.cos(rad) * 2.0)
    };
}

/* ================= HOTBAR ================= */

function notReadyBar(player, cannon) {
    const stage = getStage(cannon);
    cannonBar(player, raw(
        "§c",
        { translate: "udaw.cannon.unloaded_short" },
        ` §a${"■".repeat(stage)}§8${"■".repeat(READY - stage)} §7| `,
        { translate: needsOnlyRam(cannon) ? "udaw.cannon.resume" : "udaw.cannon.click_ammo" },
    ));
}

function updateActionBar(player, cannon) {
    if (getStage(cannon) < READY) {
        notReadyBar(player, cannon);
        return;
    }
    cannonBar(player, raw(
        "§a",
        { translate: labelOf(getLoad(cannon)) },
        " §7| §e",
        { translate: "udaw.cannon.use_flint" },
    ));
}

/* ================= DISPARO ================= */

function fireCannon(player, cannon) {
    const id = cannon.id;
    if (loaderOf(cannon)) return;

    if (getStage(cannon) < READY) {
        // Con la bala dentro solo falta atacarla: vale el propio pedernal
        if (needsOnlyRam(cannon)) startReload(player, cannon);
        else notReadyBar(player, cannon);
        return;
    }

    const load = getLoad(cannon);
    emptyCannon(cannon);

    // Punteria real: si el que dispara va montado, el tiro sale hacia su
    // vista (3D). La curena ya viene girada del loop de montado.
    // Sin jinete: recto al frente.
    let aim = null;
    try {
        const mount = mountedPlayers.get(player.id);
        if (mount && mount.cannon && mount.cannon.id === id && mount.cannon.isValid) {
            try { aim = player.getViewDirection(); } catch (_) { aim = null; }
        }
    } catch (_) { aim = null; }

    let yawDeg = 0;
    let pitchY = 0.05;
    if (aim) {
        yawDeg = Math.atan2(-aim.x, aim.z) * 180 / Math.PI;
        pitchY = aim.y;
    } else {
        try { yawDeg = cannon.getRotation().y; } catch (_) {}
    }

    const baseRad = (yawDeg * Math.PI) / 180;
    const dirX = -Math.sin(baseRad);
    const dirZ =  Math.cos(baseRad);

    const muzzle  = getMuzzlePos(cannon);
    const dim = cannon.dimension;

    const isSolid = load === "solid";
    const isIncendiary = load === "incendiary";
    const count = isSolid ? 1 : (isIncendiary ? INC_COUNT : FAN_COUNT);
    const speed = isSolid ? SOLID_SPEED : SHOT_SPEED;

    // Animacion
    try {
        cannon.playAnimation("animation.cannon.shoot");
    } catch {}

    // Recoil
    try {
        cannon.applyImpulse({ x: -dirX * 0.2, y: 0, z: -dirZ * 0.2 });
    } catch {}

    // Disparo retrasado (mecha)
    system.runTimeout(() => {

        // Sonido
        try {
            dim.playSound("cannonshoot", muzzle, {
                volume: isSolid ? 2.5 : 2.0,
                pitch: isSolid ? 0.7 : 1.0
            });
        } catch {}

        // Particulas
        cannonBlast(dim, muzzle, { x: dirX, y: pitchY, z: dirZ }, isIncendiary);

        // Shake
        try {
            player.runCommand(isSolid ? "camerashake add @s 1.6 0.6 rotational" : "camerashake add @s 1.2 0.5 rotational");
        } catch {}

        // Balas
        for (let i = 0; i < count; i++) {
            let ox = dirX;
            let oz = dirZ;
            let oy = pitchY;

            if (!isSolid) {
                const deg = FAN_ANGLES[i % FAN_ANGLES.length];
                const rad = (deg * Math.PI) / 180;
                const cos = Math.cos(rad);
                const sin = Math.sin(rad);
                ox = dirX * cos - dirZ * sin;
                oz = dirX * sin + dirZ * cos;
                oy = pitchY + (Math.random() - 0.5) * 0.12;
            }

            try {
                const bullet = dim.spawnEntity(BULLET_ID, muzzle);

                bullet.applyImpulse({ x: ox * speed, y: oy * speed, z: oz * speed });
                if (isIncendiary) { try { bullet.addTag("udaw:inc"); } catch (_) {} }
                if (isSolid) prepareSlug(bullet, player, { x: ox, y: oy, z: oz });
                else bullet.triggerEvent("udaw:small_shot");

            } catch {}
        }

    }, 5);
}

/* ================= PARABOLA ================= */

function previewTrajectory(player, cannon, load) {
    // Puntos de humo con la MISMA matematica del disparo (v0 + gravedad 0.05).
    // La bala central del abanico cae justo sobre esta curva.
    let aim = null;
    try { aim = player.getViewDirection(); } catch (_) { return; }
    if (!aim) return;

    const yawDeg = Math.atan2(-aim.x, aim.z) * 180 / Math.PI;
    const baseRad = (yawDeg * Math.PI) / 180;
    const dirX = -Math.sin(baseRad);
    const dirZ =  Math.cos(baseRad);

    const speed = load === "solid" ? SOLID_SPEED : SHOT_SPEED;
    const dim = cannon.dimension;

    let px = cannon.location.x + dirX * 2.0;
    let py = cannon.location.y + 0.7;
    let pz = cannon.location.z + dirZ * 2.0;

    const isFlatShot = load !== "incendiary";

    // Tiro tenso (bala/metalla): linea recta a la mira, sin parabola.
    if (isFlatShot) {
        const step = 2;
        for (let i = 0; i < 30; i++) {
            px += aim.x * step;
            py += aim.y * step;
            pz += aim.z * step;

            const at = { x: px, y: py, z: pz };
            let blk = null;
            try {
                blk = dim.getBlock({ x: Math.floor(px), y: Math.floor(py), z: Math.floor(pz) });
            } catch (_) {}

            try { dim.spawnParticle("udaw:aim_dot", at); } catch (_) {}

            const id = blk ? blk.typeId : "minecraft:air";
            if (id !== "minecraft:air" && id !== "minecraft:water" && id !== "minecraft:flowing_water") {
                try {
                    dim.spawnParticle("udaw:aim_dot", at);
                    dim.spawnParticle("udaw:aim_dot", at);
                } catch (_) {}
                break;
            }
        }
        return;
    }

    // Incendiaria: parabola completa con gravedad 0.05.
    let vx = aim.x * speed;
    let vy = aim.y * speed;
    let vz = aim.z * speed;

    for (let t = 0; t < 60; t += 2) {
        for (let k = 0; k < 2; k++) {
            px += vx;
            py += vy;
            pz += vz;
            vy -= 0.05;
        }

        const at = { x: px, y: py, z: pz };
        let blk = null;
        try {
            blk = dim.getBlock({ x: Math.floor(px), y: Math.floor(py), z: Math.floor(pz) });
        } catch (_) {}

        try { dim.spawnParticle("udaw:aim_dot", at); } catch (_) {}

        const id = blk ? blk.typeId : "minecraft:air";
        const blocksFlight = id !== "minecraft:air" && id !== "minecraft:water" &&
            id !== "minecraft:flowing_water";

        if (blocksFlight) {
            try {
                dim.spawnParticle("udaw:aim_dot", at);
                dim.spawnParticle("udaw:aim_dot", at);
            } catch (_) {}
            break;
        }
    }
}

/* ================= EMPUJAR ================= */

// El que va en el asiento no va sentado: empuja, tira o sujeta segun se mueva el canon
const PUSH_EVERY = 5;
let turn = 0;

function pushAnim(data) {
    const { cannon, at } = data, now = cannon.location;
    const rad = cannon.getRotation().y * Math.PI / 180;
    const ahead = (now.x - at.x) * -Math.sin(rad) + (now.z - at.z) * Math.cos(rad);
    data.at = { ...now };
    return Math.abs(ahead) < 0.06 ? "hold" : ahead > 0 ? "push" : "pull";
}

function mount(player, cannon) {
    mountedPlayers.set(player.id, { cannon, at: { ...cannon.location }, push: undefined });
}

function dismount(playerId) {
    const data = mountedPlayers.get(playerId);
    if (!data) return;
    mountedPlayers.delete(playerId);
    try { data.cannon.setProperty("udaw:aim_on", false); } catch (_) {}
}

system.runInterval(() => {
    turn++;
    for (const player of world.getPlayers()) {
        try {
            const cannon = riddenCannon(player);
            if (mountedPlayers.get(player.id)?.cannon.id !== cannon?.id) {
                dismount(player.id);
                if (cannon) mount(player, cannon);
            }
            if (!cannon) continue;

            const data = mountedPlayers.get(player.id);
            const push = pushAnim(data);
            if (push !== data.push) {
                data.push = push;
                player.playAnimation(`animation.humanoid.cannon_${push}`, { controller: "udaw_cannon_push", blendOutTime: 0.2, stopExpression: "!query.is_riding" });
            }

            // Mientras otro lo carga, el canon se queda recto
            const aiming = !loaderOf(cannon);
            if (cannon.getProperty("udaw:aim_on") !== aiming) cannon.setProperty("udaw:aim_on", aiming);
            if (!aiming || turn % 2) continue;
            updateActionBar(player, cannon);
            if (getStage(cannon) >= READY) previewTrajectory(player, cannon, getLoad(cannon));
        } catch (_) {}
    }
}, PUSH_EVERY);

/* ================= INTERACCION ================= */

try {
    world.beforeEvents.playerInteractWithEntity.subscribe((event) => {
    
        const { player, target, itemStack } = event;
    
        if (target.typeId !== CANNON_ID) return;
    
        // Sneak recoger (+ reembolso de la carga y la polvora si llevaba)
        if (player.isSneaking && (!itemStack || itemStack.typeId !== FLINT_STEEL)) {
    
            event.cancel = true;
    
            system.run(() => {
    
                try {
    
                    const pos = target.location;
                    const dim = target.dimension;
    
                    const load = getLoad(target);
                    if (load) refund(player, itemOf(load), LOADS[itemOf(load)].cost);
                    if (hasPowder(target)) refund(player, POWDER, 1);
    
                    target.remove();
    
                    dim.spawnItem(
                        new ItemStack(SPAWN_EGG, 1),
                        pos
                    );
    
                } catch {}
    
            });
    
            return;
        }
    
        // Cargar con municion en mano (aceite / lingotes / pepitas)
        if (!player.isSneaking && itemStack && LOADS[itemStack.typeId]) {
    
            event.cancel = true;
    
            system.run(() => {
                startReload(player, target, itemStack.typeId);
            });
    
            return;
        }
    
        // Flint and steel disparo
        if (itemStack && itemStack.typeId === FLINT_STEEL) {
    
            event.cancel = true;
    
            system.run(() => {
                fireCannon(player, target);
            });
    
            return;
        }
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to world.playerInteractWithEntity: ${error}`);
}

/* ================= DESDE EL ASIENTO ================= */

// Montado no se puede hacer clic en el propio canon: vale con usar el objeto
try {
    world.beforeEvents.itemUse.subscribe((event) => {

        const player = event.source;
        const typeId = event.itemStack?.typeId;
        if (!LOADS[typeId] && typeId !== FLINT_STEEL) return;

        const cannon = mountedPlayers.get(player.id)?.cannon;
        if (!cannon) return;

        event.cancel = true;
        system.run(() => {
            if (!cannon.isValid) return;
            if (typeId === FLINT_STEEL) fireCannon(player, cannon);
            else startReload(player, cannon, typeId);
        });
    });
    world.afterEvents.playerLeave.subscribe(({ playerId }) => dismount(playerId));
} catch (error) {
    console.warn(`[event] Could not subscribe to world.itemUse/playerLeave: ${error}`);
}
