/* Carga a mano del canon, paso a paso y con puntos de guardado.
 *
 * El canon recuerda cuantos pasos lleva hechos (STAGE). Quien lo carga se pone
 * junto a la boca, se ve en tercera persona y hace los que falten; si se agacha,
 * salta, lo golpean o lo mueven, se para y lo ya hecho queda hecho.
 *
 * Las animaciones y el sitio del jugador (STAND) salen de
 * tools/generate-cannon-crew.mjs del Resource Pack. */

import { world, system, InputButton, ButtonState, InputPermissionCategory, EasingType } from "@minecraft/server";
import { raw, t } from "../i18n.js";

// ───────── Cargas ─────────
// Objeto en la mano -> tipo, cuantos gasta, nombre y que pieza se ve (udaw:load_kind)
export const LOADS = {
    "minecraft:iron_ingot":  { load: "solid",      cost: 2,  kind: 0 },
    "minecraft:iron_nugget": { load: "shrapnel",   cost: 20, kind: 1 },
    "udaw:oil_bottle":       { load: "incendiary", cost: 1,  kind: 2 }
};
export const itemOf = (load) => Object.keys(LOADS).find((id) => LOADS[id].load === load);
export const labelOf = (load) => `udaw.cannon.load.${load}`;

// ───────── Estado guardado en el canon ─────────
const STAGE = "udaw:cannon_stage";     // pasos hechos: 0 sucio ... 5 listo
const LOAD = "udaw:cannon_load";
export const READY = 5;
const BALL_IN = 4, POWDER_IN = 2;
export const POWDER = "minecraft:gunpowder";          // una por disparo, sea cual sea la municion

export const getStage = (cannon) => cannon.getDynamicProperty(STAGE) ?? 1;   // uno nuevo viene limpio
export const getLoad = (cannon) => cannon.getDynamicProperty(LOAD);
export const needsOnlyRam = (cannon) => getStage(cannon) === BALL_IN;
export const hasPowder = (cannon) => getStage(cannon) >= POWDER_IN;
export function emptyCannon(cannon) {
    cannon.setDynamicProperty(STAGE, 0);
    cannon.setDynamicProperty(LOAD, undefined);
}

// ───────── Pasos ─────────
const STAND = { left: 9 / 16, ahead: 54 / 16, turn: 38 };
const MUZZLE = { left: 1.3 / 16, ahead: 35.2 / 16, up: 18.2 / 16 };

const smoke = (s) => {
    const at = spot(s.cannon, MUZZLE);
    for (let i = 0; i < 4; i++) {
        try { s.cannon.dimension.spawnParticle("minecraft:basic_smoke_particle", { x: at.x + (Math.random() - 0.5) * 0.3, y: at.y + 0.1, z: at.z + (Math.random() - 0.5) * 0.3 }); } catch (_) {}
    }
};
const snd = (id, volume, pitch) => (s) => {
    try { s.cannon.dimension.playSound(id, spot(s.cannon, MUZZLE), { volume, pitch }); } catch (_) {}
};
const both = (...list) => (s) => { for (const fn of list) fn(s); };

/* done: tick en el que el paso cuenta como hecho aunque se cancele despues.
 * at: lo que suena o se ve en cada tick. */
const RAM = { name: "ram", property: 3, ticks: 50, done: 32, at: {
    5: snd("dig.wood", 0.5, 1.2), 15: snd("dig.wood", 0.5, 1.1), 25: snd("dig.wood", 1, 0.6), 31: snd("dig.wood", 1, 0.55), 40: snd("dig.wood", 0.4, 1.2)
} };
const STEPS = [
    { name: "swab", property: 1, ticks: 60, done: 37, at: {
        6: snd("dig.cloth", 0.8, 0.8), 18: both(snd("dig.cloth", 1, 0.7), snd("random.fizz", 0.35, 0.8), smoke),
        28: snd("dig.cloth", 1, 0.8), 36: both(snd("dig.cloth", 1, 0.7), smoke), 48: snd("dig.cloth", 0.7, 0.9)
    } },
    { name: "powder", property: 2, ticks: 50, done: 36, at: { 9: snd("armor.equip_leather", 0.8, 0.9), 34: snd("dig.sand", 1, 0.8) } },
    RAM,
    { name: "ball", property: 4, ticks: 50, done: 36, at: {
        10: (s) => snd(s.spec.load === "incendiary" ? "armor.equip_leather" : "armor.equip_iron", 0.8, 0.8)(s),
        35: (s) => (s.spec.load === "incendiary" ? snd("dig.wood", 0.8, 0.8) : snd("random.anvil_land", 0.25, 1.5))(s)
    } },
    { ...RAM, property: 5 }
];

// ───────── Utilidades ─────────
const sessions = new Map();             // id del jugador -> carga en marcha
const TAG = "udaw_loading";             // por si sale de la partida a media carga
const CONTROLLER = "udaw_cannon";
const LOCKED = [InputPermissionCategory.LateralMovement, InputPermissionCategory.Camera];

export const loaderOf = (cannon) => { for (const s of sessions.values()) if (s.cannon.id === cannon.id) return s.player; };
const bar = (player, text) => { try { player.onScreenDisplay.setActionBar(text); } catch (_) {} };
const bag = (player) => { try { return player.getComponent("minecraft:inventory")?.container; } catch (_) { return undefined; } };

function spot(cannon, { left = 0, ahead = 0, up = 0 }) {
    const rad = cannon.getRotation().y * Math.PI / 180, c = cannon.location;
    return {
        x: c.x - Math.sin(rad) * ahead + Math.cos(rad) * left,
        y: c.y + up,
        z: c.z + Math.cos(rad) * ahead + Math.sin(rad) * left
    };
}

function count(player, typeId) {
    const inv = bag(player);
    let total = 0;
    for (let i = 0; inv && i < inv.size; i++) {
        const item = inv.getItem(i);
        if (item?.typeId === typeId) total += item.amount;
    }
    return total;
}

function take(player, typeId, amount) {
    if (count(player, typeId) < amount) return false;
    const inv = bag(player);
    for (let i = 0; i < inv.size && amount > 0; i++) {
        const item = inv.getItem(i);
        if (item?.typeId !== typeId) continue;
        const n = Math.min(item.amount, amount);
        amount -= n;
        if (item.amount === n) inv.setItem(i, undefined);
        else { item.amount -= n; inv.setItem(i, item); }
    }
    return true;
}

function missing(player, typeId, amount = LOADS[typeId].cost) {
    const key = typeId.startsWith("udaw:") ? `item.${typeId}` : `item.${typeId.replace("minecraft:", "")}.name`;
    bar(player, raw("§c", { translate: "udaw.cannon.missing" }, ` ${amount}x `, { translate: key }));
}

/** Sitio junto a la boca, a la altura del suelo; undefined si no cabe. */
function standingSpot(cannon) {
    const at = spot(cannon, STAND), dim = cannon.dimension;
    const solid = { includePassableBlocks: false, includeLiquidBlocks: false };
    try {
        // Que no haya un muro entre el canon y el sitio, ni techo encima
        const from = spot(cannon, { up: 1.7 }), d = { x: at.x - from.x, y: 0, z: at.z - from.z };
        if (dim.getBlockFromRay(from, d, { ...solid, maxDistance: Math.hypot(d.x, d.z) + 0.3 })) return undefined;
        const hit = dim.getBlockFromRay({ x: at.x, y: from.y, z: at.z }, { x: 0, y: -1, z: 0 }, { ...solid, maxDistance: 2.8 });
        if (!hit) return undefined;
        // En la cara de arriba el juego puede dar 0 en vez de 1: solo vale para losas y similares
        const part = hit.faceLocation.y, top = part > 0.05 && part < 0.95 ? part : 1;
        const y = hit.block.location.y + top, ground = cannon.location.y;
        if (Math.abs(y - ground) > 1.05) return undefined;
        // En terreno llano, exactamente a la altura del canon
        return { ...at, y: Math.abs(y - ground) < 0.2 ? ground : y };
    } catch (_) { return undefined; }
}

/** Tercera persona desde un lado, donde se vea bien la boca; si no hay hueco, la normal. */
const VIEWS = [{ left: -3.4, ahead: 4.6, up: 2.3 }, { left: -3, ahead: 2.4, up: 2.7 }, { left: 1.5, ahead: 7, up: 2.4 }, { left: 4.4, ahead: 2.6, up: 2.4 }];
function watch(s) {
    const { player, cannon } = s, target = spot(cannon, { left: 0.3, ahead: 2.9, up: 1.15 });
    for (const view of VIEWS) {
        const eye = spot(cannon, view), d = { x: eye.x - target.x, y: eye.y - target.y, z: eye.z - target.z };
        try {
            if (cannon.dimension.getBlockFromRay(target, d, { includePassableBlocks: false, maxDistance: Math.hypot(d.x, d.y, d.z) + 0.4 })) continue;
            player.camera.setCamera("minecraft:free", { location: eye, facingLocation: target, easeOptions: { easeTime: 0.6, easeType: EasingType.InOutSine } });
            return;
        } catch (_) {}
    }
    try { player.camera.setCamera("minecraft:third_person"); } catch (_) {}
}

function freePlayer(player) {
    try { player.camera.clear(); } catch (_) {}
    for (const c of LOCKED) { try { player.inputPermissions.setPermissionCategory(c, true); } catch (_) {} }
    try { player.removeTag(TAG); } catch (_) {}
}

// ───────── Empezar ─────────
/** typeId: municion en la mano. Sin ella solo se puede rematar una carga con la bala ya dentro. */
export function startReload(player, cannon, typeId) {
    if (sessions.has(player.id)) return;
    const other = loaderOf(cannon);
    if (other) { bar(player, t("udaw.cannon.busy")); return; }

    const stage = getStage(cannon);
    if (stage >= READY) {
        bar(player, raw("§a", { translate: "udaw.cannon.already_loaded" }, " ", { translate: labelOf(getLoad(cannon)) }, " §7| §e", { translate: "udaw.cannon.use_flint" }));
        return;
    }
    const ammo = stage === BALL_IN ? itemOf(getLoad(cannon)) : typeId;
    const spec = LOADS[ammo];
    if (!spec) return;
    if (stage < BALL_IN && count(player, ammo) < spec.cost) { missing(player, ammo); return; }
    if (stage < POWDER_IN && !count(player, POWDER)) { missing(player, POWDER, 1); return; }
    if (!standingSpot(cannon)) { bar(player, t("udaw.cannon.no_room")); return; }

    const mount = riddenCannon(player);
    const s = { player, cannon, ammo, spec, mounted: mount?.id === cannon.id, step: undefined, tick: 0 };
    sessions.set(player.id, s);
    try { if (mount) mount.getComponent("minecraft:rideable")?.ejectRider(player); } catch (_) {}
    // Un par de ticks para que el motor termine de bajarlo antes de colocarlo
    system.runTimeout(() => {
        try { begin(s); } catch (error) { console.warn(`[Cannon] ${error}`); stop(s); }
    }, s.mounted ? 3 : 1);
}

export function riddenCannon(player) {
    try {
        const on = player.getComponent("minecraft:riding")?.entityRidingOn;
        return on?.typeId === "udaw:cannon" ? on : undefined;
    } catch (_) { return undefined; }
}

function begin(s) {
    const { player, cannon } = s;
    if (sessions.get(player.id) !== s) return;      // lo golpearon justo al bajar
    if (!player.isValid || !cannon.isValid) { stop(s); return; }
    const at = standingSpot(cannon);
    if (!at) { stop(s, "udaw.cannon.no_room"); return; }

    const yaw = cannon.getRotation().y;
    s.at = at;
    s.cannonAt = { ...cannon.location };
    s.cannonYaw = yaw;
    player.addTag(TAG);
    for (const c of LOCKED) player.inputPermissions.setPermissionCategory(c, false);
    player.teleport(at, { dimension: cannon.dimension, rotation: { x: 20, y: wrap(yaw + 180 - STAND.turn) } });
    cannon.setProperty("udaw:load_kind", s.spec.kind);
    cannon.setProperty("udaw:aim_on", false);
    watch(s);
    nextStep(s);
    s.loop = system.runInterval(() => {
        try { advance(s); } catch (error) { console.warn(`[Cannon] ${error}`); stop(s); }
    }, 1);
}
const wrap = (deg) => ((deg + 540) % 360) - 180;

// ───────── Durante ─────────
function nextStep(s) {
    s.step = STEPS[getStage(s.cannon)];
    s.tick = 0;
    s.counted = false;
    s.cannon.setProperty("udaw:reload", s.step.property);
    s.player.playAnimation(`animation.humanoid.cannon_${s.step.name}`, { controller: CONTROLLER, blendOutTime: 0.15, stopExpression: "!query.is_alive" });
}

/** Algo lo interrumpe: devuelve true. */
function interrupted(s) {
    const { player, cannon } = s;
    const pressed = (button) => player.inputInfo.getButtonState(button) === ButtonState.Pressed;
    if (player.isSneaking || player.isJumping || pressed(InputButton.Sneak) || pressed(InputButton.Jump)) return true;
    const p = player.location, c = cannon.location;
    return Math.hypot(p.x - s.at.x, p.z - s.at.z) > 0.6 || Math.abs(p.y - s.at.y) > 1
        || Math.hypot(c.x - s.cannonAt.x, c.y - s.cannonAt.y, c.z - s.cannonAt.z) > 0.5
        || Math.abs(wrap(cannon.getRotation().y - s.cannonYaw)) > 30;
}

function advance(s) {
    const { player, cannon, step } = s;
    if (!player.isValid || !cannon.isValid || player.dimension.id !== cannon.dimension.id) { stop(s); return; }
    // Los primeros ticks no cuentan: puede seguir apretado el boton con el que se bajo
    if (interrupted(s) && (s.warm ??= system.currentTick + 6) <= system.currentTick) { stop(s, "udaw.cannon.paused"); return; }
    s.warm ??= system.currentTick + 6;

    s.tick++;
    step.at[s.tick]?.(s);
    if (s.tick === step.done) {
        if (step.name === "powder" && !take(player, POWDER, 1)) { stop(s); missing(player, POWDER, 1); return; }
        if (step.name === "ball") {
            if (!take(player, s.ammo, s.spec.cost)) { stop(s); missing(player, s.ammo); return; }
            cannon.setDynamicProperty(LOAD, s.spec.load);
        }
        cannon.setDynamicProperty(STAGE, getStage(cannon) + 1);
        s.counted = true;
    }
    if (s.tick % 5 === 1) {
        const done = getStage(cannon);
        bar(player, raw("§e", { translate: `udaw.cannon.step.${step.name}` }, ` §a${"■".repeat(done)}§8${"■".repeat(READY - done)} §7| `, { translate: "udaw.cannon.stop_hint" }));
    }
    if (s.tick < step.ticks) return;
    if (getStage(cannon) < READY) { nextStep(s); return; }

    stop(s);
    bar(player, raw("§a", { translate: "udaw.cannon.loaded" }, " ", { translate: labelOf(getLoad(cannon)) }, " §7| §e", { translate: "udaw.cannon.use_flint" }));
    try { player.playSound("random.orb"); } catch (_) {}
    // Si estaba empujando el canon, vuelve a su sitio
    if (s.mounted) { try { cannon.getComponent("minecraft:rideable")?.addRider(player); } catch (_) {} }
}

function stop(s, message) {
    if (sessions.get(s.player.id) === s) sessions.delete(s.player.id);
    if (s.loop !== undefined) system.clearRun(s.loop);
    try { s.cannon.setProperty("udaw:reload", 0); } catch (_) {}
    if (!s.player.isValid) return;
    freePlayer(s.player);
    try { s.player.playAnimation("animation.humanoid.cannon_clear", { controller: CONTROLLER }); } catch (_) {}
    if (message) bar(s.player, t(message));
}

// ───────── Eventos ─────────
try {
    world.afterEvents.entityHurt.subscribe(({ hurtEntity }) => {
        const s = sessions.get(hurtEntity.id);
        if (s) stop(s, "udaw.cannon.paused");
    }, { entityTypes: ["minecraft:player"] });
    world.afterEvents.playerSpawn.subscribe(({ player }) => {
        try { if (player.hasTag(TAG) && !sessions.has(player.id)) freePlayer(player); } catch (_) {}
    });
    world.afterEvents.playerLeave.subscribe(({ playerId }) => {
        const s = sessions.get(playerId);
        if (!s) return;
        sessions.delete(playerId);
        if (s.loop !== undefined) system.clearRun(s.loop);
        try { s.cannon.setProperty("udaw:reload", 0); } catch (_) {}
    });
    // Si el mundo se cerro a media carga, las piezas no se quedan a la vista
    world.afterEvents.entityLoad.subscribe(({ entity }) => {
        try { if (entity.typeId === "udaw:cannon") entity.setProperty("udaw:reload", 0); } catch (_) {}
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to cannon reload events: ${error}`);
}
