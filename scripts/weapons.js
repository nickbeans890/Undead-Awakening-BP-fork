import { EntityEquippableComponent, EntityHealthComponent, EntityInventoryComponent, EquipmentSlot, GameMode, ItemDurabilityComponent, ItemEnchantableComponent, ItemStack, system, world } from "@minecraft/server";
import { shootCommon, hasHeavyChestplate } from "./globalVar/u.js";
import { t, raw } from "./i18n.js";
import { startReloadPose, endReloadPose } from "./arm_pose.js";

const AMMO_ITEM      = "minecraft:iron_nugget";
const HAND_CANNON_NUGGET = "minecraft:iron_nugget";
const HAND_CANNON_POWDER = "minecraft:gunpowder";
const HAND_CANNON_NUGGET_COUNT = 9;
const HAND_CANNON_POWDER_COUNT = 1;
const HAND_CANNON_OIL      = "udaw:oil_bottle";
const HAND_CANNON_OIL_COUNT = 1;
// Estado de recarga indexado por "jugadorId:sonidoId" en vez de solo por jugador.
// El canon de mano tiene dos modos (normal y aceite) con sonidos distintos: con
// una clave global, el segundo startReloadSound se descartaba porque el primero
// seguia activo, y el modo aceite se quedaba sin sonido.
const reloadingNow   = new Set();
const reloadWatchers = new Map(); // "playerId:soundId" -> loopId
const reloadKey = (player, soundId) => `${player.id}:${soundId}`;
const handCannonNormalTimers = new Map(); // playerId -> timeoutId para 9s early complete (legacy, no usado)
const handCannonSneakPrev = new Map(); // playerId -> bool isSneaking prev

/* ================= REDUCCIÓN DE DAÑO DE PROYECTILES ================= */

const PROJECTILE_DAMAGE_MULTIPLIER = 0.5;

try {
    world.afterEvents.entityHurt.subscribe((event) => {
        try {
            if (event.damageSource.cause !== "projectile") return;
            if (!hasHeavyChestplate(event.hurtEntity)) return;
    
            const health = event.hurtEntity.getComponent(EntityHealthComponent.componentId);
            if (!health) return;
    
            const healed = Math.round(event.damage * (1 - PROJECTILE_DAMAGE_MULTIPLIER));
            health.setCurrentValue(health.currentValue + healed);
        } catch (_) {}
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to world.entityHurt: ${error}`);
}

/* ================= UTILIDADES ================= */

function removeItem(player, itemId) {
    if (player.getGameMode() !== GameMode.Creative) {
        let found = false;
        const equippable = player.getComponent(EntityEquippableComponent.componentId);
        if (!equippable) return false;
        for (const id in EquipmentSlot) {
            if (found) continue;
            const slot = equippable.getEquipmentSlot(id);
            const item = slot.getItem();
            if (item?.typeId !== itemId) continue;
            found = true;
            if (item.amount - 1 > 0) { item.amount--; slot.setItem(item); }
            else slot.setItem(undefined);
        }
        if (!found) {
            const inv = player.getComponent(EntityInventoryComponent.componentId)?.container;
            if (!inv) return false;
            for (let i = 0; i < inv.size; i++) {
                if (found) continue;
                const item = inv.getItem(i);
                if (!item || item.typeId !== itemId) continue;
                found = true;
                if (item.amount - 1 > 0) { item.amount--; inv.setItem(i, item); }
                else inv.setItem(i, undefined);
            }
        }
        return found;
    }
    return true;
}

function hasItem(player, itemId) {
    if (player.getGameMode() !== GameMode.Creative) {
        let found = false;
        const equippable = player.getComponent(EntityEquippableComponent.componentId);
        if (!equippable) return false;
        for (const id in EquipmentSlot) {
            if (found) continue;
            const slot = equippable.getEquipmentSlot(id);
            if (slot.getItem()?.typeId === itemId) found = true;
        }
        if (!found) {
            const inv = player.getComponent(EntityInventoryComponent.componentId)?.container;
            if (!inv) return false;
            for (let i = 0; i < inv.size; i++) {
                if (found) continue;
                const item = inv.getItem(i);
                if (item?.typeId === itemId) found = true;
            }
        }
        return found;
    }
    return true;
}

function decreaseItemDurability(player, item) {
    const gamemode = player.getGameMode();
    if (gamemode !== GameMode.Survival && gamemode !== GameMode.Adventure) return item;
    const comp = item.getComponent(ItemDurabilityComponent.componentId);
    if (!comp) return item;
    const unbreaking = item.getComponent(ItemEnchantableComponent.componentId)?.getEnchantment("unbreaking");
    const chance = unbreaking ? unbreaking.level * 0.25 : 0;
    if (chance > Math.random()) return item;
    if (comp.damage + 1 > comp.maxDurability) {
        player.playSound("random.break");
        return undefined;
    }
    comp.damage += 1;
    return item;
}

function getItemCount(player, itemId) {
    if (player.getGameMode() === GameMode.Creative) return 999;
    let total = 0;
    const equippable = player.getComponent(EntityEquippableComponent.componentId);
    if (equippable) {
        for (const id in EquipmentSlot) {
            const item = equippable.getEquipmentSlot(id).getItem();
            if (item?.typeId === itemId) total += item.amount;
        }
    }
    const inv = player.getComponent(EntityInventoryComponent.componentId)?.container;
    if (inv) {
        for (let i = 0; i < inv.size; i++) {
            const item = inv.getItem(i);
            if (item?.typeId === itemId) total += item.amount;
        }
    }
    return total;
}

function hasItemCount(player, itemId, count) {
    if (player.getGameMode() === GameMode.Creative) return true;
    return getItemCount(player, itemId) >= count;
}

function removeItemCount(player, itemId, count) {
    if (player.getGameMode() === GameMode.Creative) return true;
    let remaining = count;
    const equippable = player.getComponent(EntityEquippableComponent.componentId);
    if (equippable) {
        for (const id in EquipmentSlot) {
            if (remaining <= 0) break;
            const slot = equippable.getEquipmentSlot(id);
            const item = slot.getItem();
            if (!item || item.typeId !== itemId) continue;
            if (item.amount > remaining) {
                item.amount -= remaining;
                slot.setItem(item);
                remaining = 0;
            } else {
                remaining -= item.amount;
                slot.setItem(undefined);
            }
        }
    }
    const inv = player.getComponent(EntityInventoryComponent.componentId)?.container;
    if (inv && remaining > 0) {
        for (let i = 0; i < inv.size && remaining > 0; i++) {
            const item = inv.getItem(i);
            if (!item || item.typeId !== itemId) continue;
            if (item.amount > remaining) {
                item.amount -= remaining;
                inv.setItem(i, item);
                remaining = 0;
            } else {
                remaining -= item.amount;
                inv.setItem(i, undefined);
            }
        }
    }
    return remaining === 0;
}

function hasHandCannonAmmo(player) {
    return hasItemCount(player, HAND_CANNON_NUGGET, HAND_CANNON_NUGGET_COUNT)
        && hasItemCount(player, HAND_CANNON_POWDER, HAND_CANNON_POWDER_COUNT);
}

function removeHandCannonAmmo(player) {
    if (player.getGameMode() === GameMode.Creative) return true;
    if (!hasHandCannonAmmo(player)) return false;
    // consumir pólvora primero para rollback más simple
    if (!removeItemCount(player, HAND_CANNON_POWDER, HAND_CANNON_POWDER_COUNT)) return false;
    if (!removeItemCount(player, HAND_CANNON_NUGGET, HAND_CANNON_NUGGET_COUNT)) {
        // rollback pólvora si pepitas fallan (muy raro, pero por consistencia)
        try {
            const inv = player.getComponent(EntityInventoryComponent.componentId)?.container;
            if (inv) inv.addItem(new ItemStack(HAND_CANNON_POWDER, HAND_CANNON_POWDER_COUNT));
            else player.runCommand(`give @s ${HAND_CANNON_POWDER} ${HAND_CANNON_POWDER_COUNT}`);
        } catch (_) {}
        return false;
    }
    return true;
}

function hasOilInOffhand(player) {
    try {
        const off = player.getComponent(EntityEquippableComponent.componentId)
                         ?.getEquipmentSlot(EquipmentSlot.Offhand)?.getItem();
        return off?.typeId === HAND_CANNON_OIL;
    } catch (_) { return false; }
}

function hasOilModeAmmo(player) {
    return hasItemCount(player, HAND_CANNON_OIL, HAND_CANNON_OIL_COUNT)
        && hasItemCount(player, HAND_CANNON_POWDER, HAND_CANNON_POWDER_COUNT);
}

function removeOilModeAmmo(player) {
    if (player.getGameMode() === GameMode.Creative) return true;
    if (!hasOilModeAmmo(player)) return false;
    // quitar 1 oil bottle prefiriendo offhand
    let oilRemoved = false;
    try {
        const eq = player.getComponent(EntityEquippableComponent.componentId);
        const offSlot = eq?.getEquipmentSlot(EquipmentSlot.Offhand);
        const offItem = offSlot?.getItem();
        if (offItem?.typeId === HAND_CANNON_OIL) {
            if (offItem.amount > 1) { offItem.amount--; offSlot.setItem(offItem); }
            else offSlot.setItem(undefined);
            oilRemoved = true;
        }
    } catch (_) {}
    if (!oilRemoved) {
        if (!removeItemCount(player, HAND_CANNON_OIL, HAND_CANNON_OIL_COUNT)) return false;
    }
    if (!removeItemCount(player, HAND_CANNON_POWDER, HAND_CANNON_POWDER_COUNT)) {
        // rollback oil si pólvora falla
        try {
            const inv = player.getComponent(EntityInventoryComponent.componentId)?.container;
            if (inv) inv.addItem(new ItemStack(HAND_CANNON_OIL, 1));
            else player.runCommand(`give @s ${HAND_CANNON_OIL} 1`);
        } catch (_) {}
        return false;
    }
    return true;
}

function handCannonBar(player, text) {
    // Feedback transient del hand cannon: actionbar (hotbar), no chat. Infeccion usa title, sin conflicto.
    try { player.onScreenDisplay.setActionBar(text); } catch (_) {}
}
function updateHandCannonOilTag(player) {
    try {
        const main = player.getComponent(EntityEquippableComponent.componentId)
                          ?.getEquipmentSlot(EquipmentSlot.Mainhand)?.getItem();
        if (!main || main.typeId !== "udaw:hand_cannon") {
            if (player.hasTag("hand_cannon_oil")) player.removeTag("hand_cannon_oil");
            return;
        }
        if (hasOilInOffhand(player)) {
            if (!player.hasTag("hand_cannon_oil")) player.addTag("hand_cannon_oil");
        } else {
            if (player.hasTag("hand_cannon_oil")) player.removeTag("hand_cannon_oil");
        }
    } catch (_) {}
}

function convertItem(from, toId) {
    const newItem = new ItemStack(toId, from.amount);
    const durComp = from.getComponent(ItemDurabilityComponent.componentId);
    if (durComp) {
        const newDur = newItem.getComponent(ItemDurabilityComponent.componentId);
        if (newDur) newDur.damage = durComp.damage;
    }
    const enchants = from.getComponent(ItemEnchantableComponent.componentId)?.getEnchantments();
    if (enchants) newItem.getComponent(ItemEnchantableComponent.componentId)?.addEnchantments(enchants);
    if (from.nameTag) newItem.nameTag = from.nameTag;
    const lore = from.getLore();
    if (lore?.length) newItem.setLore(lore);
    return newItem;
}

/* ================= SONIDO DE RECARGA ================= */

function startReloadSound(player, soundId, watchItemId) {
    const pid = player.id;
    const key = reloadKey(player, soundId);
    if (reloadingNow.has(key)) return false;
    reloadingNow.add(key);
    player.dimension.playSound(soundId, player.location);

    const watchId = system.runInterval(() => {
        try {
            const held = player.getComponent(EntityEquippableComponent.componentId)
                               ?.getEquipmentSlot(EquipmentSlot.Mainhand)?.getItem();
            if (!held || held.typeId !== watchItemId) {
                player.runCommand(`stopsound @a ${soundId}`);
                reloadingNow.delete(key);
                system.clearRun(reloadWatchers.get(key));
                reloadWatchers.delete(key);
            }
        } catch (_) {
            system.clearRun(reloadWatchers.get(key));
            reloadWatchers.delete(key);
        }
    }, 5);
    reloadWatchers.set(key, watchId);
    return true;
}

function stopReloadSound(player, soundId) {
    const key = reloadKey(player, soundId);
    try { player.runCommand(`stopsound @a ${soundId}`); } catch (_) {}
    reloadingNow.delete(key);
    if (reloadWatchers.has(key)) {
        system.clearRun(reloadWatchers.get(key));
        reloadWatchers.delete(key);
    }
}

/* ================= PARTICULAS Y SHAKE ================= */

function spawnMuzzleEffects(player, shootSound) {
    const rot = player.getRotation();
    const rad = (rot.y * Math.PI) / 180;
    const muzzle = {
        x: player.location.x + (-Math.sin(rad) * 0.8),
        y: player.location.y + 1.4,
        z: player.location.z + (Math.cos(rad) * 0.8),
    };
    const dim = player.dimension;
    if (shootSound !== "flintlockshoot") {
        dim.playSound(shootSound, player.location, { volume: 5, maxDistance: 1000 });
    }
    dim.spawnParticle("minecraft:large_explosion", muzzle);
    dim.spawnParticle("udaw:gun_smoke", muzzle);
    dim.spawnParticle("udaw:gun_smoke", muzzle);
    dim.spawnParticle("minecraft:basic_flame_particle", muzzle);
    dim.spawnParticle("minecraft:basic_flame_particle", muzzle);
    dim.spawnParticle("minecraft:evaporation_manual", muzzle);
}

/* ================= ESTADO ================= */

const loadedPlayers = {};

// Detección offhand sin loops: si dropeas/mueves la botella de aceite estando en modo secundario, revierte al primario al instante (evento inventario, no polling)
try {
    world.afterEvents.playerInventoryItemChange.subscribe((ev) => {
        const p = ev.player;
        if (!p || !p.isValid) return;
        try {
            const eq = p.getComponent(EntityEquippableComponent.componentId);
            if (!eq) return;
            const main = eq.getEquipmentSlot(EquipmentSlot.Mainhand).getItem();
            if (!main) return;
            if ((main.typeId === "udaw:hand_cannon_oil" || main.typeId === "udaw:hand_cannon_oil_unusable" || main.typeId === "udaw:hand_cannon_loaded_oil") && !hasOilInOffhand(p)) {
                // Si no hay botella en offhand (aunque tengas en inventario, es obligatorio offhand) -> revert
                let target = "udaw:hand_cannon";
                if (main.typeId === "udaw:hand_cannon_oil_unusable") target = "udaw:hand_cannon_unusable";
                if (main.typeId === "udaw:hand_cannon_loaded_oil") target = "udaw:hand_cannon_loaded"; // revert loaded también si mueves antes de disparar
                const swapped = convertItem(main, target);
                eq.getEquipmentSlot(EquipmentSlot.Mainhand).setItem(swapped);
                handCannonBar(p, raw(
                    { text: "§a" },
                    { translate: "udaw.weapon.mode.shrapnel" },
                    { text: " §7| " },
                    { translate: "udaw.weapon.oil_revert" },
                ));
            }
        } catch (_) {}
    });
} catch (_) {}

/* ================= COMPONENTES ================= */

try {
    system.beforeEvents.startup.subscribe((startupEvent) => {
    
        /* ---------- ARQUEBUS (descargado) ---------- */
        startupEvent.itemComponentRegistry.registerCustomComponent("udaw:arquebus", {
            onCompleteUse(event) {
                const { source } = event;
                const mainhand = source.getComponent(EntityEquippableComponent.componentId)
                                       ?.getEquipmentSlot(EquipmentSlot.Mainhand);
                const item = mainhand?.getItem();
                if (!mainhand || !item) return;
                if (item.typeId !== "udaw:arcabuz") return;
    
                if (!removeItem(source, AMMO_ITEM)) return;
    
                stopReloadSound(source, "reload3");
    
                const loaded = convertItem(item, "udaw:arcabuz_loaded");
                mainhand.setItem(loaded);
                endReloadPose(source, "udaw:arcabuz_loaded");
    
                const id = source.id;
                loadedPlayers[id] = true;
                system.runTimeout(() => { delete loadedPlayers[id]; }, 7);
            },
            onUse(event) {
                const { source } = event;
                const mainhand = source.getComponent(EntityEquippableComponent.componentId)
                                       ?.getEquipmentSlot(EquipmentSlot.Mainhand);
                const item = mainhand?.getItem();
                if (!mainhand || !item) return;
                if (item.typeId !== "udaw:arcabuz") return;
    
                if (!hasItem(source, AMMO_ITEM)) {
                    mainhand.setItem(convertItem(item, "udaw:arcabuz_unusable"));
                } else {
                    // Los brazos arrancan con el sonido: la animacion esta hecha
                    // sobre los tiempos de reload3.
                    if (startReloadSound(source, "reload3", "udaw:arcabuz")) startReloadPose(source, "udaw:arcabuz");
                }
            }
        });
    
        /* ---------- ARQUEBUS CARGADO ---------- */
        startupEvent.itemComponentRegistry.registerCustomComponent("udaw:arquebus_loaded", {
            onUse(event) {
                const { source } = event;
                if (loadedPlayers[source.id]) return;
    
                const mainhand = source.getComponent(EntityEquippableComponent.componentId)
                                       ?.getEquipmentSlot(EquipmentSlot.Mainhand);
                const item = mainhand?.getItem();
                if (!mainhand || !item) return;
                if (item.typeId !== "udaw:arcabuz_loaded") return;
    
                spawnMuzzleEffects(source, "arquebusshot");
                source.runCommand("camerashake add @s 0.9 0.15 rotational");
                shootCommon(source, "udaw:bullet2", 1, 1);
    
                const degraded = decreaseItemDurability(source, item);
                mainhand.setItem(degraded ? convertItem(degraded, "udaw:arcabuz") : undefined);
            }
        });
    
        /* ---------- ARQUEBUS UNUSABLE ---------- */
        startupEvent.itemComponentRegistry.registerCustomComponent("udaw:arquebus_unusable", {
            onUse(event) {
                const { source } = event;
                const mainhand = source.getComponent(EntityEquippableComponent.componentId)
                                       ?.getEquipmentSlot(EquipmentSlot.Mainhand);
                const item = mainhand?.getItem();
                if (!mainhand || !item) return;
                if (item.typeId !== "udaw:arcabuz_unusable") return;
    
                if (hasItem(source, AMMO_ITEM)) {
                    mainhand.setItem(convertItem(item, "udaw:arcabuz"));
                }
            }
        });
    
        /* ---------- FLINTLOCK (descargado) ---------- */
        startupEvent.itemComponentRegistry.registerCustomComponent("udaw:weapon", {
            onCompleteUse(event) {
                const { source } = event;
                const mainhand = source.getComponent(EntityEquippableComponent.componentId)
                                       ?.getEquipmentSlot(EquipmentSlot.Mainhand);
                const item = mainhand?.getItem();
                if (!mainhand || !item) return;
                if (item.typeId !== "udaw:flintlockgun") return;
    
                if (!removeItem(source, AMMO_ITEM)) return;
    
                stopReloadSound(source, "reload2");
    
                const loaded = convertItem(item, "udaw:flintlockgun_loaded");
                mainhand.setItem(loaded);
                endReloadPose(source, "udaw:flintlockgun_loaded");
    
                const id = source.id;
                loadedPlayers[id] = true;
                system.runTimeout(() => { delete loadedPlayers[id]; }, 7);
            },
            onUse(event) {
                const { source } = event;
                const mainhand = source.getComponent(EntityEquippableComponent.componentId)
                                       ?.getEquipmentSlot(EquipmentSlot.Mainhand);
                const item = mainhand?.getItem();
                if (!mainhand || !item) return;
                if (item.typeId !== "udaw:flintlockgun") return;
    
                if (!hasItem(source, AMMO_ITEM)) {
                    mainhand.setItem(convertItem(item, "udaw:flintlockgun_unusable"));
                } else {
                    if (startReloadSound(source, "reload2", "udaw:flintlockgun")) startReloadPose(source, "udaw:flintlockgun");
                }
            }
        });
    
        /* ---------- FLINTLOCK CARGADO ---------- */
        startupEvent.itemComponentRegistry.registerCustomComponent("udaw:weapon_loaded", {
            onUse(event) {
                const { source } = event;
                if (loadedPlayers[source.id]) return;
    
                const mainhand = source.getComponent(EntityEquippableComponent.componentId)
                                       ?.getEquipmentSlot(EquipmentSlot.Mainhand);
                const item = mainhand?.getItem();
                if (!mainhand || !item) return;
                if (item.typeId !== "udaw:flintlockgun_loaded") return;
    
                spawnMuzzleEffects(source, "flintlockshoot");
                source.dimension.playSound("flintlockshoot", source.location, { volume: 5, maxDistance: 1000 });
                source.runCommand("camerashake add @s 0.5 0.15 rotational");
                shootCommon(source, "udaw:bullet", 1, 1);
    
                const degraded = decreaseItemDurability(source, item);
                mainhand.setItem(degraded ? convertItem(degraded, "udaw:flintlockgun") : undefined);
            }
        });
    
        /* ---------- FLINTLOCK UNUSABLE ---------- */
        startupEvent.itemComponentRegistry.registerCustomComponent("udaw:weapon_unusable", {
            onUse(event) {
                const { source } = event;
                const mainhand = source.getComponent(EntityEquippableComponent.componentId)
                                       ?.getEquipmentSlot(EquipmentSlot.Mainhand);
                const item = mainhand?.getItem();
                if (!mainhand || !item) return;
                if (item.typeId !== "udaw:flintlockgun_unusable") return;
    
                if (hasItem(source, AMMO_ITEM)) {
                    mainhand.setItem(convertItem(item, "udaw:flintlockgun"));
                }
            }
        });
    
        /* ---------- REPEATING CROSSBOW (Zhuge Nu) ---------- */
        startupEvent.itemComponentRegistry.registerCustomComponent("udaw:repeating_crossbow", {
            onCompleteUse(event) {
                const { source } = event;
                const mainhand = source.getComponent(EntityEquippableComponent.componentId)
                                       ?.getEquipmentSlot(EquipmentSlot.Mainhand);
                const item = mainhand?.getItem();
                if (!mainhand || !item) return;
                if (item.typeId !== "udaw:repeating_crossbow") return;
    
                if (!hasItemCount(source, "minecraft:arrow", 10)) {
                    try { source.onScreenDisplay.setActionBar(t("udaw.weapon.need_10_arrows")); } catch (_) {}
                    return;
                }
                if (!removeItemCount(source, "minecraft:arrow", 10)) return;
    
                source.dimension.playSound("random.bow", source.location);
    
                const loaded = convertItem(item, "udaw:repeating_crossbow_loaded");
                const durComp = loaded.getComponent(ItemDurabilityComponent.componentId);
                if (durComp) durComp.damage = 0;
                mainhand.setItem(loaded);
            },
            onUse(event) {
                const { source } = event;
                const mainhand = source.getComponent(EntityEquippableComponent.componentId)
                                       ?.getEquipmentSlot(EquipmentSlot.Mainhand);
                const item = mainhand?.getItem();
                if (!mainhand || !item) return;
                if (item.typeId !== "udaw:repeating_crossbow") return;
    
                if (!hasItemCount(source, "minecraft:arrow", 10)) {
                    try { source.onScreenDisplay.setActionBar(t("udaw.weapon.need_10_arrows")); } catch (_) {}
                } else {
                    try { source.playAnimation("animation.humanoid.crossbow_hold", { blendOutTime: 0.2, stopExpression: "1" }); } catch (_) {}
                }
            }
        });
    
        startupEvent.itemComponentRegistry.registerCustomComponent("udaw:repeating_crossbow_loaded", {
            onUse(event) {
                const { source } = event;
                const mainhand = source.getComponent(EntityEquippableComponent.componentId)
                                       ?.getEquipmentSlot(EquipmentSlot.Mainhand);
                const item = mainhand?.getItem();
                if (!mainhand || !item) return;
                if (item.typeId !== "udaw:repeating_crossbow_loaded") return;
    
                shootCommon(source, "minecraft:arrow", 1, 0);
                source.dimension.playSound("random.bow", source.location, { volume: 2, pitch: 1.2 });
    
                const durComp = item.getComponent(ItemDurabilityComponent.componentId);
                if (durComp) {
                    durComp.damage += 1;
                    if (durComp.damage >= durComp.maxDurability) {
                        const unloaded = convertItem(item, "udaw:repeating_crossbow");
                        const unComp = unloaded.getComponent(ItemDurabilityComponent.componentId);
                        if (unComp) unComp.damage = 0;
                        mainhand.setItem(unloaded);
                        source.dimension.playSound("random.click", source.location);
                    } else {
                        mainhand.setItem(item);
                    }
                } else {
                    const unloaded = convertItem(item, "udaw:repeating_crossbow");
                    mainhand.setItem(unloaded);
                }
            }
        });
    
        /* ---------- HAND CANNON (descargado) - PRIMARIO: 9 pepitas+polvora reload1 9s, 5x bullet 5° ---------- */
        startupEvent.itemComponentRegistry.registerCustomComponent("udaw:hand_cannon", {
            onCompleteUse(event) {
                const { source } = event;
                const mainhand = source.getComponent(EntityEquippableComponent.componentId)
                                       ?.getEquipmentSlot(EquipmentSlot.Mainhand);
                const item = mainhand?.getItem();
                if (!mainhand || !item) return;
                if (item.typeId !== "udaw:hand_cannon") return;
                if (!hasHandCannonAmmo(source)) return;
                if (!removeHandCannonAmmo(source)) return;
                stopReloadSound(source, "reload1");
                try { source.runCommand(`stopsound @a reload1`); } catch (_) {}
                try { source.runCommand(`stopsound @a reload2`); } catch (_) {}
                try { source.runCommand(`stopsound @a reload4`); } catch (_) {}
                const loaded = convertItem(item, "udaw:hand_cannon_loaded");
                mainhand.setItem(loaded);
                endReloadPose(source, "udaw:hand_cannon_loaded");
                const id = source.id;
                loadedPlayers[id] = true;
                system.runTimeout(() => { delete loadedPlayers[id]; }, 7);
            },
            onUse(event) {
                const { source } = event;
                const mainhand = source.getComponent(EntityEquippableComponent.componentId)
                                       ?.getEquipmentSlot(EquipmentSlot.Mainhand);
                const item = mainhand?.getItem();
                if (!mainhand || !item) return;
                if (item.typeId !== "udaw:hand_cannon") return;
                // Toggle a secundario si estás agachado + oil en offhand (reactivo, sin loops)
                if (source.isSneaking) {
                    if (hasOilInOffhand(source)) {
                        const swapped = convertItem(item, "udaw:hand_cannon_oil");
                        mainhand.setItem(swapped);
                        handCannonBar(source, raw(
                            { text: "§6" },
                            { translate: "udaw.weapon.mode.oil" },
                            { text: " §7| " },
                            { translate: "udaw.weapon.oil_mode" },
                        ));
                        try { source.playSound("random.orb"); } catch (_) {}
                        return;
                    } else {
                        handCannonBar(source, raw(
                            { text: "§a" },
                            { translate: "udaw.weapon.mode.shrapnel" },
                            { text: " §7| " },
                            { translate: "udaw.weapon.shrapnel_mode" },
                        ));
                    }
                }
                if (!hasHandCannonAmmo(source)) {
                    mainhand.setItem(convertItem(item, "udaw:hand_cannon_unusable"));
                    handCannonBar(source, raw(
                        { text: "§c" },
                        { translate: "udaw.weapon.no_ammo" },
                        { text: " §7| " },
                        { translate: "udaw.weapon.shrapnel_ammo" },
                    ));
                    return;
                }
                handCannonBar(source, raw(
                    { text: "§a" },
                    { translate: "udaw.weapon.mode.shrapnel" },
                    { text: " §7| " },
                    { translate: "udaw.weapon.reloading" },
                ));
                if (startReloadSound(source, "reload1", "udaw:hand_cannon")) startReloadPose(source, "udaw:hand_cannon");
            }
        });
    
        /* ---------- HAND CANNON OIL (descargado) - SECUNDARIO: 1 oil+1 polvo reload4 10.6s, 5x bullet3 5° ---------- */
        startupEvent.itemComponentRegistry.registerCustomComponent("udaw:hand_cannon_oil", {
            onCompleteUse(event) {
                const { source } = event;
                const mainhand = source.getComponent(EntityEquippableComponent.componentId)
                                       ?.getEquipmentSlot(EquipmentSlot.Mainhand);
                const item = mainhand?.getItem();
                if (!mainhand || !item) return;
                if (item.typeId !== "udaw:hand_cannon_oil") return;
                if (!hasOilModeAmmo(source)) return;
                if (!removeOilModeAmmo(source)) return;
                stopReloadSound(source, "reload4");
                try { source.runCommand(`stopsound @a reload4`); } catch (_) {}
                const loaded = convertItem(item, "udaw:hand_cannon_loaded_oil");
                mainhand.setItem(loaded);
                endReloadPose(source, "udaw:hand_cannon_loaded_oil");
                const id = source.id;
                loadedPlayers[id] = true;
                system.runTimeout(() => { delete loadedPlayers[id]; }, 7);
            },
            onUse(event) {
                const { source } = event;
                const mainhand = source.getComponent(EntityEquippableComponent.componentId)
                                       ?.getEquipmentSlot(EquipmentSlot.Mainhand);
                const item = mainhand?.getItem();
                if (!mainhand || !item) return;
                if (item.typeId !== "udaw:hand_cannon_oil") return;
                // Toggle a primario si estás agachado (reactivo)
                if (source.isSneaking) {
                    const swapped = convertItem(item, "udaw:hand_cannon");
                    mainhand.setItem(swapped);
                    handCannonBar(source, raw(
                        { text: "§a" },
                        { translate: "udaw.weapon.mode.shrapnel" },
                        { text: " §7| " },
                        { translate: "udaw.weapon.shrapnel_ammo" },
                    ));
                    try { source.playSound("random.orb"); } catch (_) {}
                    return;
                }
                if (!hasOilModeAmmo(source)) {
                    mainhand.setItem(convertItem(item, "udaw:hand_cannon_oil_unusable"));
                    handCannonBar(source, raw(
                        { text: "§c" },
                        { translate: "udaw.weapon.no_oil_powder" },
                        { text: " §7| " },
                        { translate: "udaw.weapon.oil_ammo" },
                    ));
                    return;
                }
                handCannonBar(source, raw(
                    { text: "§6" },
                    { translate: "udaw.weapon.mode.oil" },
                    { text: " §7| " },
                    { translate: "udaw.weapon.reloading" },
                ));
                if (startReloadSound(source, "reload4", "udaw:hand_cannon_oil")) startReloadPose(source, "udaw:hand_cannon_oil");
            }
        });
    
        /* ---------- HAND CANNON CARGADO - DISPARA 5 bullet con 5° dispersion ---------- */
        startupEvent.itemComponentRegistry.registerCustomComponent("udaw:hand_cannon_loaded", {
            onUse(event) {
                const { source } = event;
                if (loadedPlayers[source.id]) return;
    
                const mainhand = source.getComponent(EntityEquippableComponent.componentId)
                                       ?.getEquipmentSlot(EquipmentSlot.Mainhand);
                const item = mainhand?.getItem();
                if (!mainhand || !item) return;
                if (item.typeId !== "udaw:hand_cannon_loaded") return;
    
                spawnMuzzleEffects(source, "arquebusshot");
                source.runCommand("camerashake add @s 0.9 0.2 rotational");
                // 5 proyectiles udaw:bullet con 5 grados de dispersion
                shootCommon(source, "udaw:bullet", 5, 5);
    
                const degraded = decreaseItemDurability(source, item);
                mainhand.setItem(degraded ? convertItem(degraded, "udaw:hand_cannon") : undefined);
            }
        });
    
        /* ---------- HAND CANNON CARGADO OIL - DISPARA 5 bullet3 con 5° y trail fire ---------- */
        startupEvent.itemComponentRegistry.registerCustomComponent("udaw:hand_cannon_loaded_oil", {
            onUse(event) {
                const { source } = event;
                if (loadedPlayers[source.id]) return;
    
                const mainhand = source.getComponent(EntityEquippableComponent.componentId)
                                       ?.getEquipmentSlot(EquipmentSlot.Mainhand);
                const item = mainhand?.getItem();
                if (!mainhand || !item) return;
                if (item.typeId !== "udaw:hand_cannon_loaded_oil") return;
    
                spawnMuzzleEffects(source, "arquebusshot");
                // extra flame en boca para modo aceite
                try { source.dimension.spawnParticle("udaw:fire", {
                    x: source.location.x,
                    y: source.location.y + 1.4,
                    z: source.location.z
                }); } catch (_) {}
                source.runCommand("camerashake add @s 0.9 0.25 rotational");
                // 5 proyectiles udaw:bullet3 con 5 grados, catch_fire true, trail udaw:fire via bullet_trail.js
                shootCommon(source, "udaw:bullet3", 5, 5);
    
                const degraded = decreaseItemDurability(source, item);
                mainhand.setItem(degraded ? convertItem(degraded, "udaw:hand_cannon_oil") : undefined);
            }
        });
    
        /* ---------- HAND CANNON UNUSABLE ---------- */
        startupEvent.itemComponentRegistry.registerCustomComponent("udaw:hand_cannon_unusable", {
            onUse(event) {
                const { source } = event;
                const mainhand = source.getComponent(EntityEquippableComponent.componentId)
                                       ?.getEquipmentSlot(EquipmentSlot.Mainhand);
                const item = mainhand?.getItem();
                if (!mainhand || !item) return;
                if (item.typeId !== "udaw:hand_cannon_unusable") return;
                if (source.isSneaking && hasOilInOffhand(source) && hasOilModeAmmo(source)) {
                    const swapped = convertItem(item, "udaw:hand_cannon_oil_unusable");
                    mainhand.setItem(swapped);
                    handCannonBar(source, raw({ text: "§6" }, { translate: "udaw.weapon.mode.oil" }));
                    return;
                }
                if (hasHandCannonAmmo(source)) {
                    mainhand.setItem(convertItem(item, "udaw:hand_cannon"));
                    handCannonBar(source, raw({ text: "§a" }, { translate: "udaw.weapon.mode.shrapnel" }));
                } else if (hasOilModeAmmo(source) && hasOilInOffhand(source)) {
                    mainhand.setItem(convertItem(item, "udaw:hand_cannon_oil"));
                    handCannonBar(source, raw({ text: "§6" }, { translate: "udaw.weapon.mode.oil" }));
                }
            }
        });
    
        /* ---------- HAND CANNON OIL UNUSABLE ---------- */
        startupEvent.itemComponentRegistry.registerCustomComponent("udaw:hand_cannon_oil_unusable", {
            onUse(event) {
                const { source } = event;
                const mainhand = source.getComponent(EntityEquippableComponent.componentId)
                                       ?.getEquipmentSlot(EquipmentSlot.Mainhand);
                const item = mainhand?.getItem();
                if (!mainhand || !item) return;
                if (item.typeId !== "udaw:hand_cannon_oil_unusable") return;
                if (source.isSneaking) {
                    const swapped = convertItem(item, "udaw:hand_cannon_unusable");
                    mainhand.setItem(swapped);
                    handCannonBar(source, raw({ text: "§a" }, { translate: "udaw.weapon.mode.shrapnel" }));
                    return;
                }
                if (hasOilModeAmmo(source)) {
                    mainhand.setItem(convertItem(item, "udaw:hand_cannon_oil"));
                    handCannonBar(source, raw({ text: "§6" }, { translate: "udaw.weapon.mode.oil" }));
                } else if (hasHandCannonAmmo(source)) {
                    mainhand.setItem(convertItem(item, "udaw:hand_cannon"));
                    handCannonBar(source, raw({ text: "§a" }, { translate: "udaw.weapon.mode.shrapnel" }));
                }
            }
        });
    
        /* ---------- SABLES ---------- */
        // El combate de los sables (4 modos de tajo, dano por script) vive en
        // scripts/sable_combat.js. Aqui solo queda el sitio reservado.
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to system.startup: ${error}`);
}

/* ---------- HALBERD ATTACK LISTENER ---------- */
const halberdCooldowns = new Map(); // playerId -> tick

try {
    world.afterEvents.entityHurt.subscribe((event) => {
        try {
            const { damageSource, hurtEntity } = event;
            if (damageSource.cause !== "entityAttack") return;
            const player = damageSource.damagingEntity;
            if (!player || player.typeId !== "minecraft:player") return;
    
            const equippable = player.getComponent(EntityEquippableComponent.componentId);
            if (!equippable) return;
            const mainhand = equippable.getEquipment(EquipmentSlot.Mainhand);
            if (!mainhand || mainhand.typeId !== "udaw:halberd") return;
    
            const currentTick = system.currentTick;
            const lastHit = halberdCooldowns.get(player.id) ?? 0;
            if (currentTick - lastHit < 20) return; // 1 second cooldown (20 ticks)
            halberdCooldowns.set(player.id, currentTick);
    
            const pos = player.location;
            const rot = player.getRotation();
            const yaw = (rot.y * Math.PI) / 180;
            const dirX = -Math.sin(yaw);
            const dirZ = Math.cos(yaw);
    
            player.dimension.playSound("item.trident.riptide_1", pos);
    
            try {
                player.dimension.spawnParticle("udaw:headless_slash", {
                    x: pos.x + dirX * 3.0,
                    y: pos.y + 1.2,
                    z: pos.z + dirZ * 3.0
                });
            } catch (_) {}
    
            try {
                player.playAnimation("attack");
                player.playAnimation("animation.udaw.halberd_attack");
                player.playAnimation("animation.humanoid.sable_tpp");
            } catch (_) {}
    
            const damage = 11;
            const entities = player.dimension.getEntities({
                location: pos,
                maxDistance: 6,
                excludeFamilies: ["player"],
            });
    
            for (const entity of entities) {
                if (entity === player || entity === hurtEntity) continue;
    
                const dx = entity.location.x - pos.x;
                const dz = entity.location.z - pos.z;
    
                const dot = dx * dirX + dz * dirZ;
                if (dot <= 0 || dot > 5) continue;
    
                const perp = Math.abs(dx * (-dirZ) + dz * dirX);
                if (perp > 2.0) continue;
    
                const dy = entity.location.y - pos.y;
                if (Math.abs(dy) > 2.0) continue;
    
                entity.applyDamage(damage, { cause: "entityAttack", damagingEntity: player });
            }
        } catch (_) {}
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to world.entityHurt: ${error}`);
}

/* ================= SOLTAR BOTON ================= */

try {
    world.afterEvents.itemReleaseUse.subscribe((event) => {
        const item   = event.itemStack;
        const player = event.source;
        if (!item) return;
    
        const typeId = item.typeId;
    
        if (typeId === "udaw:arcabuz") {
            stopReloadSound(player, "reload3");
            endReloadPose(player, "udaw:arcabuz");
        } else if (typeId === "udaw:flintlockgun") {
            stopReloadSound(player, "reload2");
            endReloadPose(player, "udaw:flintlockgun");
        } else if (typeId === "udaw:hand_cannon") {
            stopReloadSound(player, "reload1");
            endReloadPose(player, "udaw:hand_cannon");
            if (handCannonNormalTimers.has(player.id)) {
                try { system.clearRun(handCannonNormalTimers.get(player.id)); } catch (_) {}
                handCannonNormalTimers.delete(player.id);
            }
            try { updateHandCannonOilTag(player); } catch (_) {}
        } else if (typeId === "udaw:hand_cannon_oil") {
            stopReloadSound(player, "reload4");
            endReloadPose(player, "udaw:hand_cannon_oil");
            if (handCannonNormalTimers.has(player.id)) {
                try { system.clearRun(handCannonNormalTimers.get(player.id)); } catch (_) {}
                handCannonNormalTimers.delete(player.id);
            }
            try { updateHandCannonOilTag(player); } catch (_) {}
        }
    
        if (typeId === "udaw:arcabuz_loaded" || typeId === "udaw:flintlockgun_loaded" || typeId === "udaw:hand_cannon_loaded" || typeId === "udaw:hand_cannon_loaded_oil" || typeId === "udaw:hand_cannon_oil_loaded") {
            delete loadedPlayers[player.id];
        }
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to world.itemReleaseUse: ${error}`);
}