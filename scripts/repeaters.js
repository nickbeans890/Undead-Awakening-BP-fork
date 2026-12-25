/**
 * Armas de repeticion: Kalthoff (larga, 8 tiros) y Lorenzoni (pistola, 6).
 *
 * Se llenan de una vez manteniendo pulsado: una pepita por tiro y algo de
 * polvora. Tras cada disparo la palanca carga el siguiente, y hasta que acaba
 * no se puede volver a tirar.
 *
 * Atasco: tras un disparo, JAM_CHANCE de que la palanca se trabe (_jammed). Se
 * libera manteniendo pulsado 5 s. No se pierden tiros.
 * Rellenar: agachado y golpeando, mete las balas que faltan (_refillN, una
 * animacion por cantidad). Va solo; usar el arma o cambiarla lo corta, y las
 * balas que ya entraron se quedan.
 *
 * - Los tiros que quedan viajan en el item (propiedad SHOTS).
 * - Las animaciones y sus tiempos salen de tools/generate-repeaters.mjs (RP).
 *   `wait`, `lever`, `full` y `unjam` siguen esos tiempos, en ticks.
 * - Sus balas no aturden al coracero ni al guerrero: con esta cadencia los
 *   dejarian clavados.
 */
import { EntityEquippableComponent, EntityInventoryComponent, EntitySwingSource, EquipmentSlot, system, world } from "@minecraft/server";
import { playGunSwing, isReloading, startReloadPose, endReloadPose } from "./arm_pose.js";
import { shootCommon } from "./globalVar/u.js";
import { raw, t, tr } from "./i18n.js";
import { convertItem, decreaseItemDurability, getItemCount, hasItemCount, muzzleBlast, removeItemCount, startReloadSound, stopReloadSound } from "./weapons.js";

const NUGGET = "minecraft:iron_nugget";
const POWDER = "minecraft:gunpowder";
const SHOTS = "udaw:shots";
const JAM_CHANCE = 0.15;            // por disparo, si queda algun tiro
const HELD_AFTER_RELOAD = 10;       // el boton sigue pulsado al terminar de cargar

// Ticks y sonidos de la palanca.
const OPEN = ["open.iron_trapdoor", 1.7];
const CLOSE = ["crossbow.loading.end", 0.9];
const STUCK = ["close.iron_trapdoor", 1.7];
const SLAP = ["hit.iron", 0.8];
const RATTLE = ["use.chain", 1.3];
const SOOT = ["fall.sand", 1.2];
const at = (sound, ...ticks) => ticks.map((tick) => [tick, ...sound]);

const GUNS = {
    "udaw:kalthoff": {
        shots: 8, powder: 2, bullet: "udaw:bullet_kalthoff", sound: ["arquebusshot", 1.15], shake: 0.7,
        wait: 27, cycle: 26, lever: [8, 19],
        full: { first: 64, every: 10, lever: [147, 163], end: 180 },
        unjam: [...at(STUCK, 15, 22), ...at(SLAP, 39, 46, 53), ...at(SOOT, 54), ...at(OPEN, 72), ...at(CLOSE, 83)],
        reloadSound: "reload_kalthoff", cycleAnim: "animation.udaw.kalthoff.arm_cycle",
    },
    "udaw:lorenzoni": {
        shots: 6, powder: 1, bullet: "udaw:bullet_lorenzoni", sound: ["flintlockshoot", 1.1], shake: 0.45,
        wait: 21, cycle: 20, lever: [6, 14],
        full: { first: 62, every: 5.6, lever: [96, 109], end: 120 },
        unjam: [...at(STUCK, 14, 20, 25), ...at(RATTLE, 37, 43, 49, 55), ...at(SOOT, 41), ...at(OPEN, 72), ...at(CLOSE, 82)],
        reloadSound: "reload_lorenzoni", cycleAnim: "animation.udaw.lorenzoni.arm_cycle",
    },
};

/** { base, gun, state } si el item es un arma de repeticion. `missing`: balas que se estan metiendo. */
function parse(id) {
    const [, base, state = "", missing] = /^(udaw:(?:kalthoff|lorenzoni))(?:_(loaded|unusable|jammed|refill(\d)))?$/.exec(id ?? "") ?? [];
    return base && { base, gun: GUNS[base], state, missing: Number(missing ?? 0) };
}

const readyAt = new Map();          // playerId -> tick en que puede disparar
const soundRuns = new Map();        // playerId -> timeouts de los ruidos sueltos
const refills = new Map();          // playerId -> { id, runs } mientras rellena

const mainhandOf = (player) => player.getComponent(EntityEquippableComponent.componentId)?.getEquipmentSlot(EquipmentSlot.Mainhand);
const bar = (player, text) => { try { player.onScreenDisplay.setActionBar(text); } catch (_) {} };
const shotsIn = (item, gun) => item.getDynamicProperty(SHOTS) ?? gun.shots;
const showShots = (player, left, gun) => bar(player, raw(`§6${"●".repeat(left)}§8${"○".repeat(gun.shots - left)}`));
const hasAmmo = (player, gun) => hasItemCount(player, NUGGET, 1) && hasItemCount(player, POWDER, gun.powder);

function stopSounds(player) {
    for (const id of soundRuns.get(player.id) ?? []) system.clearRun(id);
    soundRuns.delete(player.id);
}
/** Ruidos [tick, sonido, tono], mientras el arma siga en la mano. */
function playSounds(player, base, sounds, still = () => true) {
    stopSounds(player);
    soundRuns.set(player.id, sounds.map(([tick, sound, pitch]) => system.runTimeout(() => {
        try {
            if (parse(mainhandOf(player)?.getItem()?.typeId)?.base !== base || !still()) return;
            player.dimension.playSound(sound, player.location, { volume: 0.8, pitch });
        } catch (_) {}
    }, tick)));
}
const leverSounds = ([open, close]) => [...at(OPEN, open), ...at(CLOSE, close)];

function noAmmo(player, gun) {
    bar(player, raw("§c", tr("udaw.weapon.no_ammo"), " §7| ", tr("udaw.weapon.repeater_ammo", gun.shots, gun.powder)));
}

function startReload(player, slot, item, { base, gun }) {
    if (!hasAmmo(player, gun)) {
        slot.setItem(convertItem(item, `${base}_unusable`));
        noAmmo(player, gun);
        return;
    }
    if (!startReloadSound(player, gun.reloadSound, base)) return;
    startReloadPose(player, base);
    playSounds(player, base, leverSounds(gun.full.lever), () => isReloading(player));
    bar(player, t("udaw.weapon.reloading"));
}

function finishReload(player, slot, item, { base, gun }) {
    stopReloadSound(player, gun.reloadSound);
    if (!hasAmmo(player, gun)) { endReloadPose(player, base); return; }
    const count = Math.min(gun.shots, getItemCount(player, NUGGET));
    removeItemCount(player, POWDER, gun.powder);
    removeItemCount(player, NUGGET, count);
    const loaded = convertItem(item, `${base}_loaded`);
    loaded.setDynamicProperty(SHOTS, count);
    slot.setItem(loaded);
    endReloadPose(player, loaded.typeId);
    readyAt.set(player.id, system.currentTick + HELD_AFTER_RELOAD);
    showShots(player, count, gun);
}

/* ================= ATASCO ================= */

function jam(player, slot, item, base) {
    slot.setItem(convertItem(item, `${base}_jammed`));
    player.dimension.playSound("block.dispenser.fail", player.location, { volume: 1, pitch: 0.7 });
    bar(player, t("udaw.weapon.jammed"));
}

function startUnjam(player, item, { base, gun }) {
    if (isReloading(player)) return;
    startReloadPose(player, item.typeId);
    playSounds(player, base, gun.unjam, () => isReloading(player));
    bar(player, t("udaw.weapon.unjamming"));
}

function finishUnjam(player, slot, item, { base, gun }) {
    const freed = convertItem(item, `${base}_loaded`);
    slot.setItem(freed);
    endReloadPose(player, freed.typeId);
    readyAt.set(player.id, system.currentTick + HELD_AFTER_RELOAD);
    showShots(player, shotsIn(freed, gun), gun);
}

/* ================= RELLENAR ================= */

/** Corta el relleno. Si el arma sigue en la mano, vuelve a estar lista. */
function stopRefill(player) {
    const session = refills.get(player.id);
    if (session) {
        for (const id of session.runs) system.clearRun(id);
        refills.delete(player.id);
        try { player.runCommand("stopsound @a repeater_flask"); } catch (_) {}
    }
    const slot = mainhandOf(player);
    const item = slot?.getItem();
    const held = parse(item?.typeId);
    if (!held?.missing) return;
    const loaded = convertItem(item, `${held.base}_loaded`);
    slot.setItem(loaded);
    endReloadPose(player, loaded.typeId);
    readyAt.set(player.id, system.currentTick + 5);
    showShots(player, shotsIn(loaded, held.gun), held.gun);
}

function startRefill(player, slot, item, { base, gun }) {
    if (refills.has(player.id) || system.currentTick < (readyAt.get(player.id) ?? 0)) return;
    const shots = shotsIn(item, gun);
    const count = Math.min(gun.shots - shots, getItemCount(player, NUGGET));
    if (shots >= gun.shots) { showShots(player, shots, gun); return; }
    // Hasta media carga gasta 1 de polvora; mas, lo que una recarga entera.
    const powder = count > gun.shots / 2 ? gun.powder : 1;
    if (count < 1 || !hasItemCount(player, POWDER, powder)) { noAmmo(player, gun); return; }

    const id = `${base}_refill${count}`;
    const filling = convertItem(item, id);
    filling.setDynamicProperty(SHOTS, shots);
    slot.setItem(filling);
    startReloadPose(player, id);
    bar(player, t("udaw.weapon.reloading"));

    const { first, every, lever, end } = gun.full;
    const sooner = (tick) => Math.round(tick - (gun.shots - count) * every);
    const say = (sound, pitch = 1) => player.dimension.playSound(sound, player.location, { volume: 0.8, pitch });
    const later = (tick, step) => system.runTimeout(() => {
        try {
            const now = mainhandOf(player);
            const gunItem = now?.getItem();
            if (gunItem?.typeId === id) step(now, gunItem);
            else stopRefill(player);
        } catch (_) { stopRefill(player); }
    }, tick);
    function insert(now, gunItem, i) {
        if (!hasItemCount(player, NUGGET, 1) || (i === 0 && !hasItemCount(player, POWDER, powder))) { stopRefill(player); return; }
        if (i === 0) removeItemCount(player, POWDER, powder);
        removeItemCount(player, NUGGET, 1);
        const filled = shotsIn(gunItem, gun) + 1;
        gunItem.setDynamicProperty(SHOTS, filled);
        now.setItem(gunItem);
        say("repeater_ball");
        showShots(player, filled, gun);
    }
    say("repeater_flask");
    refills.set(player.id, { id, runs: [
        ...Array.from({ length: count }, (_, i) => later(Math.round(first + i * every) - 1, (now, gunItem) => insert(now, gunItem, i))),
        later(sooner(lever[0]), () => say(...OPEN)),
        later(sooner(lever[1]), () => say(...CLOSE)),
        later(sooner(end), () => stopRefill(player)),
    ] });
}

/* ================= DISPARO ================= */

function fire(player, slot, item, { base, gun }) {
    if (system.currentTick < (readyAt.get(player.id) ?? 0)) return;
    readyAt.set(player.id, system.currentTick + gun.wait);

    const [sound, pitch] = gun.sound;
    player.dimension.playSound(sound, player.location, { volume: 5, pitch });
    muzzleBlast(player);
    player.runCommand(`camerashake add @s ${gun.shake} 0.15 rotational`);
    shootCommon(player, gun.bullet, 1, 1);

    const left = shotsIn(item, gun) - 1;
    const worn = decreaseItemDurability(player, item);
    if (!worn) { slot.setItem(undefined); return; }
    showShots(player, Math.max(0, left), gun);
    if (left > 0) {
        worn.setDynamicProperty(SHOTS, left);
        if (Math.random() < JAM_CHANCE) { jam(player, slot, worn, base); return; }
        slot.setItem(worn);
        playGunSwing(player, gun.cycleAnim, gun.cycle);
        playSounds(player, base, leverSounds(gun.lever));
        return;
    }
    const empty = convertItem(worn, base);
    empty.setDynamicProperty(SHOTS, undefined);
    slot.setItem(empty);
}

try {
    system.beforeEvents.startup.subscribe((ev) => {
        ev.itemComponentRegistry.registerCustomComponent("udaw:repeater", {
            onUse({ source }) {
                const slot = mainhandOf(source);
                const item = slot?.getItem();
                const held = parse(item?.typeId);
                if (!held) return;
                if (held.state === "loaded") fire(source, slot, item, held);
                else if (held.state === "") startReload(source, slot, item, held);
                else if (held.state === "jammed") startUnjam(source, item, held);
                else if (held.missing) stopRefill(source);
                else if (hasAmmo(source, held.gun)) slot.setItem(convertItem(item, held.base));
                else noAmmo(source, held.gun);
            },
            onCompleteUse({ source }) {
                const slot = mainhandOf(source);
                const item = slot?.getItem();
                const held = parse(item?.typeId);
                if (held?.state === "") finishReload(source, slot, item, held);
                else if (held?.state === "jammed") finishUnjam(source, slot, item, held);
            },
        });
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to system.startup: ${error}`);
}

try {
    world.afterEvents.itemReleaseUse.subscribe(({ itemStack, source }) => {
        const held = parse(itemStack?.typeId);
        if (held?.state !== "" && held?.state !== "jammed") return;
        if (held.state === "") stopReloadSound(source, held.gun.reloadSound);
        endReloadPose(source, itemStack.typeId);
        stopSounds(source);
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to world.itemReleaseUse: ${error}`);
}

// Agachado y golpeando (al aire, a un bloque o a alguien): rellenar.
try {
    world.afterEvents.playerSwingStart.subscribe(({ player, swingSource }) => {
        try {
            if (swingSource !== EntitySwingSource.Attack || !player.isSneaking) return;
            const slot = mainhandOf(player);
            const item = slot?.getItem();
            const held = parse(item?.typeId);
            if (held?.state === "loaded") startRefill(player, slot, item, held);
        } catch (_) {}
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to world.playerSwingStart: ${error}`);
}

// Un arma a medio rellenar solo existe mientras se rellena: si se cambio de
// mano, se tiro o se cerro el mundo, vuelve a quedar lista.
system.runInterval(() => {
    for (const player of world.getPlayers()) {
        try {
            const id = mainhandOf(player)?.getItem()?.typeId;
            const session = refills.get(player.id);
            if (session ? session.id !== id : parse(id)?.missing) stopRefill(player);
        } catch (_) {}
    }
}, 5);

// Al sacar el arma se ve cuantos tiros le quedan.
try {
    world.afterEvents.playerHotbarSelectedSlotChange.subscribe(({ player, itemStack, previousSlotSelected }) => {
        try {
            const bag = player.getComponent(EntityInventoryComponent.componentId)?.container;
            const left = bag?.getItem(previousSlotSelected);
            const old = parse(left?.typeId);
            if (old?.missing) bag.setItem(previousSlotSelected, convertItem(left, `${old.base}_loaded`));
        } catch (_) {}
        const held = parse(itemStack?.typeId);
        if (held?.state === "jammed") bar(player, t("udaw.weapon.jammed"));
        else if (held) showShots(player, held.state === "loaded" || held.missing ? shotsIn(itemStack, held.gun) : 0, held.gun);
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to world.playerHotbarSelectedSlotChange: ${error}`);
}

world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    readyAt.delete(playerId);
    soundRuns.delete(playerId);
    for (const id of refills.get(playerId)?.runs ?? []) system.clearRun(id);
    refills.delete(playerId);
});
