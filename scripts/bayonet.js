/**
 * Bayoneta del arcabuz: cualquier espada vanilla acoplada bajo el canon.
 *
 * - Poner o quitar: agachado, mirando al suelo y usando el arma. Toma la
 *   primera espada de la barra rapida; repetir el gesto la devuelve.
 * - Cada material es un item propio (udaw:arcabuz_bayonet_<material> y sus
 *   variantes _loaded y _unusable): es lo que el resource pack puede ver.
 * - La espada se guarda en el arma con su desgaste, encantamientos y nombre.
 * - El golpe esta en sable_combat.js y la recarga y el disparo, en weapons.js.
 */
import { EnchantmentType, EntityEquippableComponent, EntityInventoryComponent, EquipmentSlot, GameMode, ItemDurabilityComponent, ItemEnchantableComponent, ItemStack, system, world } from "@minecraft/server";
import { raw } from "./i18n.js";
import { convertItem } from "./weapons.js";

/* ================= CONFIGURACION ================= */

// Daño de cada una: el de la espada vanilla.
export const BAYONETS = {
    wood: { sword: "minecraft:wooden_sword", damage: 5 },
    stone: { sword: "minecraft:stone_sword", damage: 6 },
    copper: { sword: "minecraft:copper_sword", damage: 6 },
    iron: { sword: "minecraft:iron_sword", damage: 7 },
    gold: { sword: "minecraft:golden_sword", damage: 5 },
    diamond: { sword: "minecraft:diamond_sword", damage: 8 },
    netherite: { sword: "minecraft:netherite_sword", damage: 9 },
};
const LOOK_DOWN = 65;          // grados de inclinacion a partir de los que vale el gesto
const RELEASE = 8;             // ticks sin pulsar para volver a aceptar el boton
const SWAP_DELAY = 3;          // ticks entre el gesto y el cambio: el juego cierra antes el uso cancelado
const HOTBAR = 9;
const DATA = "udaw:bayonet";   // propiedad del arma con la espada guardada

const MATERIAL_OF = Object.fromEntries(Object.entries(BAYONETS).map(([m, b]) => [b.sword, m]));

/* ================= ITEMS ================= */

const ARQUEBUS = /^udaw:arcabuz(?:_bayonet_([a-z]+))?(?:_(loaded|unusable))?$/;

/** { material, state } si es un arcabuz; `state` es "", "loaded" o "unusable". */
export function parseArquebus(id) {
    const m = ARQUEBUS.exec(id ?? "");
    return m ? { material: m[1], state: m[2] ?? "" } : undefined;
}
export const arquebusId = (material, state) => `udaw:arcabuz${material ? `_bayonet_${material}` : ""}${state ? `_${state}` : ""}`;

/** El mismo arcabuz, con o sin bayoneta, en otro estado. */
export const inState = (item, state) => convertItem(item, arquebusId(parseArquebus(item.typeId)?.material, state));

function readSword(gun) {
    try { return JSON.parse(gun.getDynamicProperty(DATA) ?? "{}"); } catch (_) { return {}; }
}

/** Guarda el arma con la espada dentro. */
function mount(gun, sword, index) {
    const { state } = parseArquebus(gun.typeId);
    const out = convertItem(gun, arquebusId(MATERIAL_OF[sword.typeId], state));
    const enchants = sword.getComponent(ItemEnchantableComponent.componentId)?.getEnchantments() ?? [];
    out.setDynamicProperty(DATA, JSON.stringify({
        damage: sword.getComponent(ItemDurabilityComponent.componentId)?.damage ?? 0,
        enchants: enchants.map((e) => [e.type.id, e.level]),
        name: sword.nameTag,
        lore: sword.getLore(),
        slot: index,
    }));
    return out;
}

/** Reconstruye la espada que lleva el arma. */
function swordOf(gun) {
    const bayonet = BAYONETS[parseArquebus(gun.typeId)?.material];
    if (!bayonet) return undefined;
    const data = readSword(gun);
    const sword = new ItemStack(bayonet.sword, 1);
    try { if (data.damage) sword.getComponent(ItemDurabilityComponent.componentId).damage = data.damage; } catch (_) {}
    for (const [id, level] of data.enchants ?? []) {
        // Uno a uno: si alguno ya no existe, no arrastra a los demas
        try {
            const slot = sword.getComponent(ItemEnchantableComponent.componentId);
            slot.addEnchantment({ type: new EnchantmentType(id), level });
        } catch (_) {}
    }
    if (data.name) sword.nameTag = data.name;
    if (data.lore?.length) sword.setLore(data.lore);
    return sword;
}

function unmount(gun) {
    const out = convertItem(gun, arquebusId(undefined, parseArquebus(gun.typeId).state));
    out.setDynamicProperty(DATA, undefined);
    return out;
}

const bag = (player) => player.getComponent(EntityInventoryComponent.componentId)?.container;

/** Le da la espada al jugador, en su ranura de antes si sigue libre; si no le cabe, cae a sus pies. */
export function returnBayonet(player, gun) {
    const sword = swordOf(gun);
    if (!sword) return;
    const container = bag(player);
    const home = readSword(gun).slot;
    let index = Number.isInteger(home) && home < (container?.size ?? 0) && !container.getItem(home) ? home : undefined;
    for (let i = 0; index === undefined && i < (container?.size ?? 0); i++) if (!container.getItem(i)) index = i;
    if (index === undefined) { player.dimension.spawnItem(sword, player.location); return; }
    container.setItem(index, sword);
    refresh(player, index);
}

/* ================= RANURAS AL DIA ================= */

// Al cancelar el uso del arma, el juego del jugador puede quedarse con la ranura
// como estaba: una espada que ya no existe o una que no se ve. Un segundo cambio,
// con el boton ya suelto, le obliga a pedirla de nuevo.
const REFRESH = 10;
const MARK = "udaw:refresh";
const FILLER = "minecraft:stick";
const FILLER_NAME = "\u00a7r\u00a7u\u00a7d";

function refresh(player, index) {
    system.runTimeout(() => {
        try {
            const container = bag(player), item = container.getItem(index);
            if (item && !MATERIAL_OF[item.typeId]) return;      // el jugador ya puso otra cosa
            if (item) {
                item.setDynamicProperty(MARK, true);
                container.setItem(index, item);
            } else {
                const filler = new ItemStack(FILLER, 1);
                filler.nameTag = FILLER_NAME;
                container.setItem(index, filler);
            }
            system.runTimeout(() => {
                try {
                    // Por si lo movio justo en ese instante, se busca en todo el inventario
                    for (let i = 0; i < container.size; i++) {
                        const now = container.getItem(i);
                        if (now?.typeId === FILLER && now.nameTag === FILLER_NAME) container.setItem(i, undefined);
                        else if (MATERIAL_OF[now?.typeId] && now.getDynamicProperty(MARK)) {
                            now.setDynamicProperty(MARK, undefined);
                            container.setItem(i, now);
                        }
                    }
                } catch (_) {}
            }, 2);
        } catch (_) {}
    }, REFRESH);
}

/* ================= GESTO ================= */

const pressed = new Map();     // playerId -> ultimo tick en que el gesto seguia pulsado
const mainhand = (player) => player.getComponent(EntityEquippableComponent.componentId)?.getEquipmentSlot(EquipmentSlot.Mainhand);
const say = (player, key) => { try { player.onScreenDisplay.setActionBar(raw({ translate: key })); } catch (_) {} };

function findSword(container) {
    for (let i = 0; i < Math.min(HOTBAR, container?.size ?? 0); i++) {
        if (MATERIAL_OF[container.getItem(i)?.typeId]) return i;
    }
    return -1;
}

function toggle(player) {
    const container = bag(player), hand = player.selectedSlotIndex;
    const gun = container?.getItem(hand);
    const kind = parseArquebus(gun?.typeId);
    if (!kind) return;
    if (kind.material) {
        container.setItem(hand, unmount(gun));
        returnBayonet(player, gun);
        player.dimension.playSound("armor.equip_generic", player.location);
        say(player, "udaw.bayonet.off");
        return;
    }
    const index = findSword(container);
    if (index < 0) return;
    const sword = container.getItem(index);
    container.setItem(index, undefined);
    container.setItem(hand, mount(gun, sword, index));
    refresh(player, index);
    player.dimension.playSound("armor.equip_iron", player.location);
    say(player, "udaw.bayonet.on");
}

/** true si el boton es para la bayoneta: el arma no debe recargar ni disparar. */
function gesture(player, item) {
    const kind = parseArquebus(item?.typeId);
    if (!kind) return false;
    const now = system.currentTick;
    // Con el boton aun pulsado, ni se repite el cambio ni se dispara
    if (now - (pressed.get(player.id) ?? -RELEASE - 1) <= RELEASE) {
        pressed.set(player.id, now);
        return true;
    }
    if (!player.isSneaking || player.getRotation().x < LOOK_DOWN) return false;
    if (!kind.material && findSword(bag(player)) < 0) {
        system.run(() => say(player, "udaw.bayonet.none"));
        return false;
    }
    pressed.set(player.id, now);
    system.runTimeout(() => { try { toggle(player); } catch (e) { console.warn(`[bayoneta] ${e}`); } }, SWAP_DELAY);
    return true;
}

try {
    world.beforeEvents.itemUse.subscribe((event) => {
        try { if (gesture(event.source, event.itemStack)) event.cancel = true; } catch (_) {}
    });
    // En pantalla tactil, tocar el suelo cuenta como usar el arma en el bloque
    world.beforeEvents.playerInteractWithBlock.subscribe((event) => {
        try { if (gesture(event.player, event.itemStack)) event.cancel = true; } catch (_) {}
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to world.itemUse/playerInteractWithBlock: ${error}`);
}
try {
    world.afterEvents.playerLeave.subscribe(({ playerId }) => pressed.delete(playerId));
} catch (error) {
    console.warn(`[event] Could not subscribe to world.playerLeave: ${error}`);
}

/* ================= GOLPE ================= */

const levelOf = (gun, name) => (readSword(gun).enchants ?? []).find(([id]) => id.endsWith(name))?.[1] ?? 0;

export const bayonetSharpness = (gun) => levelOf(gun, "sharpness");

/** Tras conectar: aspecto igneo de la espada y desgaste. Rota, el arma se queda sin ella. */
export function bayonetHit(player, targets) {
    const slot = mainhand(player);
    const gun = slot?.getItem();
    const bayonet = BAYONETS[parseArquebus(gun?.typeId)?.material];
    if (!bayonet) return;
    const fire = levelOf(gun, "fire_aspect");
    if (fire) for (const e of targets) { try { e.setOnFire(fire * 4, true); } catch (_) {} }

    if (player.getGameMode() === GameMode.Creative) return;
    if (Math.random() * (levelOf(gun, "unbreaking") + 1) >= 1) return;
    const data = readSword(gun);
    data.damage = (data.damage ?? 0) + 1;
    const max = new ItemStack(bayonet.sword, 1).getComponent(ItemDurabilityComponent.componentId)?.maxDurability ?? Infinity;
    if (data.damage >= max) {
        slot.setItem(unmount(gun));
        player.dimension.playSound("random.break", player.location);
        say(player, "udaw.bayonet.broken");
        return;
    }
    // Sobre la ranura y no con setItem: asi el arma no da un salto en la mano
    slot.setDynamicProperty(DATA, JSON.stringify(data));
}
