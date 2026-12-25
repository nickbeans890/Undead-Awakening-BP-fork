import { world, system, EntityEquippableComponent, EquipmentSlot } from "@minecraft/server";

/**
 * Pose de los brazos en tercera persona con las armas de fuego.
 *
 * - Arma en la mano: pose de sujetarla, que se queda puesta.
 * - Recarga: weapons.js llama a startReloadPose() a la vez que el sonido y a
 *   endReloadPose() al terminar o soltar el boton. Mientras dura, el repaso
 *   de abajo no toca nada, para no reiniciar la animacion.
 */

const HOLD_LONG = "animation.udaw.arquebus.arm_hold";
const HOLD_SHORT = "animation.gun.arm_hold";
const CLEAR = "animation.udaw.arquebus.arm_clear";

// Brazos de cada arma al recargar.
const RELOAD_ANIM = {
    "udaw:arcabuz": "animation.udaw.arquebus.arm_reload",
    "udaw:flintlockgun": "animation.gun.arm_reload",
    "udaw:kalthoff": "animation.udaw.kalthoff.arm_reload",
    "udaw:lorenzoni": "animation.udaw.lorenzoni.arm_reload",
    "udaw:hand_cannon": "animation.hand_cannon.arm_reload1",
    "udaw:hand_cannon_oil": "animation.hand_cannon.arm_reload2",
};

const pose = new Map();      // playerId -> animacion puesta
const reloading = new Map(); // playerId -> item que se esta recargando

const PISTOLS = ["udaw:flintlockgun", "udaw:lorenzoni"];
const GUNS = ["udaw:arcabuz", "udaw:hand_cannon", "udaw:kalthoff", ...PISTOLS];
function isGun(id) {
    return !!id && GUNS.some((gun) => id.startsWith(gun));
}

function holdAnim(id) {
    return PISTOLS.some((gun) => id.startsWith(gun)) ? HOLD_SHORT : HOLD_LONG;
}

function playHold(player, itemId) {
    const anim = holdAnim(itemId);
    player.playAnimation(anim, { nextState: "a", blendOutTime: 9999 });
    pose.set(player.id, anim);
}

function reloadAnim(itemId) {
    // Armas de repeticion: desatasco y relleno de N balas
    const [, gun, state] = /^udaw:(kalthoff|lorenzoni)_(jammed|refill\d)$/.exec(itemId) ?? [];
    if (gun) return `animation.udaw.${gun}.arm_${state === "jammed" ? "unjam" : state}`;
    return RELOAD_ANIM[itemId.replace(/_bayonet_[a-z]+/, "")];
}

export function startReloadPose(player, itemId) {
    const anim = reloadAnim(itemId);
    if (!anim) return;
    try {
        player.playAnimation(anim, { blendOutTime: 0.1, stopExpression: "query.any_animation_finished" });
        pose.set(player.id, anim);
        reloading.set(player.id, itemId);
    } catch (_) {}
}

export function endReloadPose(player, itemId) {
    if (!reloading.delete(player.id)) return;
    try { playHold(player, itemId); } catch (_) {}
}

export const isReloading = (player) => reloading.has(player.id);

/** Tajo con el arma de fuego: al acabar, los brazos vuelven a sujetarla. */
export function playGunSwing(player, anim, ticks) {
    player.playAnimation(anim, { blendOutTime: 0.05, stopExpression: "query.any_animation_finished" });
    system.runTimeout(() => {
        try {
            const id = player.getComponent(EntityEquippableComponent.componentId)
                            ?.getEquipmentSlot(EquipmentSlot.Mainhand)?.getItem()?.typeId;
            if (isGun(id) && !reloading.has(player.id)) playHold(player, id);
        } catch (_) {}
    }, ticks);
}

system.runInterval(() => {
    for (const player of world.getPlayers()) {
        try {
            const id = player.getComponent(EntityEquippableComponent.componentId)
                            ?.getEquipmentSlot(EquipmentSlot.Mainhand)?.getItem()?.typeId;

            if (reloading.has(player.id)) {
                if (reloading.get(player.id) === id) continue;
                reloading.delete(player.id); // cambio de arma a media recarga
            }

            if (!isGun(id)) {
                if (pose.get(player.id)) {
                    player.playAnimation(CLEAR);
                    pose.delete(player.id);
                }
            } else if (pose.get(player.id) !== holdAnim(id)) {
                playHold(player, id);
            }
        } catch (_) {}
    }
}, 10);

world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    pose.delete(playerId);
    reloading.delete(playerId);
});
