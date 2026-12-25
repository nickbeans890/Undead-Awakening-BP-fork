/**
 * Armas de repeticion: Kalthoff (larga, 8 tiros) y Lorenzoni (pistola, 6).
 *
 * Se llenan de una vez manteniendo pulsado: una pepita por tiro y algo de
 * polvora. Tras cada disparo la palanca carga el siguiente, y hasta que acaba
 * no se puede volver a tirar.
 *
 * - Los tiros que quedan viajan en el item (propiedad SHOTS).
 * - Las animaciones y sus tiempos salen de tools/generate-repeaters.mjs (RP).
 *   RELOAD_LEVER, `wait` y `lever` siguen esos tiempos.
 * - Sus balas no aturden al coracero ni al guerrero: con esta cadencia los
 *   dejarian clavados.
 */
import { EntityEquippableComponent, EquipmentSlot, system, world } from "@minecraft/server";
import { playGunSwing, isReloading, startReloadPose, endReloadPose } from "./arm_pose.js";
import { shootCommon } from "./globalVar/u.js";
import { raw, t, tr } from "./i18n.js";
import { convertItem, decreaseItemDurability, getItemCount, hasItemCount, muzzleBlast, removeItemCount, startReloadSound, stopReloadSound } from "./weapons.js";

const NUGGET = "minecraft:iron_nugget";
const POWDER = "minecraft:gunpowder";
const SHOTS = "udaw:shots";
const HELD_AFTER_RELOAD = 10;       // el boton sigue pulsado al terminar de cargar

// Ticks y sonidos de la palanca.
const OPEN = ["open.iron_trapdoor", 1.7];
const CLOSE = ["crossbow.loading.end", 0.9];

const GUNS = {
    "udaw:kalthoff": {
        shots: 8, powder: 2, bullet: "udaw:bullet_kalthoff", sound: ["arquebusshot", 1.15], shake: 0.7,
        wait: 27, cycle: 26, lever: [8, 19], reloadLever: [147, 163],
        reloadSound: "reload_kalthoff", cycleAnim: "animation.udaw.kalthoff.arm_cycle",
    },
    "udaw:lorenzoni": {
        shots: 6, powder: 1, bullet: "udaw:bullet_lorenzoni", sound: ["flintlockshoot", 1.1], shake: 0.45,
        wait: 21, cycle: 20, lever: [6, 14], reloadLever: [96, 109],
        reloadSound: "reload_lorenzoni", cycleAnim: "animation.udaw.lorenzoni.arm_cycle",
    },
};

/** { base, gun, state } si el item es un arma de repeticion. */
function parse(id) {
    const [, base, state = ""] = /^(udaw:(?:kalthoff|lorenzoni))(?:_(loaded|unusable))?$/.exec(id ?? "") ?? [];
    return base && { base, gun: GUNS[base], state };
}

const readyAt = new Map();          // playerId -> tick en que puede disparar
const leverRuns = new Map();        // playerId -> timeouts de la palanca

const mainhandOf = (player) => player.getComponent(EntityEquippableComponent.componentId)?.getEquipmentSlot(EquipmentSlot.Mainhand);
const bar = (player, text) => { try { player.onScreenDisplay.setActionBar(text); } catch (_) {} };
const shotsIn = (item, gun) => item.getDynamicProperty(SHOTS) ?? gun.shots;
const showShots = (player, left, gun) => bar(player, raw(`§6${"●".repeat(left)}§8${"○".repeat(gun.shots - left)}`));
const hasAmmo = (player, gun) => hasItemCount(player, NUGGET, 1) && hasItemCount(player, POWDER, gun.powder);

function stopLever(player) {
    for (const id of leverRuns.get(player.id) ?? []) system.clearRun(id);
    leverRuns.delete(player.id);
}
/** Los dos ruidos de la palanca, si el arma sigue en la mano. */
function playLever(player, base, ticks, still = () => true) {
    stopLever(player);
    leverRuns.set(player.id, ticks.map((at, i) => system.runTimeout(() => {
        try {
            if (parse(mainhandOf(player)?.getItem()?.typeId)?.base !== base || !still()) return;
            const [sound, pitch] = i ? CLOSE : OPEN;
            player.dimension.playSound(sound, player.location, { volume: 0.8, pitch });
        } catch (_) {}
    }, at)));
}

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
    playLever(player, base, gun.reloadLever, () => isReloading(player));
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
        slot.setItem(worn);
        playGunSwing(player, gun.cycleAnim, gun.cycle);
        playLever(player, base, gun.lever);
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
                else if (hasAmmo(source, held.gun)) slot.setItem(convertItem(item, held.base));
                else noAmmo(source, held.gun);
            },
            onCompleteUse({ source }) {
                const slot = mainhandOf(source);
                const item = slot?.getItem();
                const held = parse(item?.typeId);
                if (held?.state === "") finishReload(source, slot, item, held);
            },
        });
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to system.startup: ${error}`);
}

try {
    world.afterEvents.itemReleaseUse.subscribe(({ itemStack, source }) => {
        const held = parse(itemStack?.typeId);
        if (held?.state !== "") return;
        stopReloadSound(source, held.gun.reloadSound);
        endReloadPose(source, held.base);
        stopLever(source);
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to world.itemReleaseUse: ${error}`);
}

// Al sacar el arma se ve cuantos tiros le quedan.
try {
    world.afterEvents.playerHotbarSelectedSlotChange.subscribe(({ player, itemStack }) => {
        const held = parse(itemStack?.typeId);
        if (held) showShots(player, held.state === "loaded" ? shotsIn(itemStack, held.gun) : 0, held.gun);
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to world.playerHotbarSelectedSlotChange: ${error}`);
}

world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    readyAt.delete(playerId);
    leverRuns.delete(playerId);
});
