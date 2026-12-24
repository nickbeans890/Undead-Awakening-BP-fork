/**
 * Combate de los sables y de la alabarda: 4 modos de tajo, animacion y dano
 * aplicado por el script. Cada arma tiene su perfil en WEAPONS.
 *
 * - Click izquierdo (INPUT, no "al golpear"): el evento de balanceo del
 *   jugador (world.afterEvents.playerSwingStart con swingSource "Attack")
 *   arranca el tajo del modo actual, aunque el golpe no conecte con nada.
 *   El ARMA no hace dano (minecraft:damage = 0): el script decide cuanto se
 *   hace y lo aplica en el fotograma de impacto de la animacion.
 * - Click derecho (usar el item): cambia de modo de tajo. El modo actual se
 *   muestra en el action bar con una flecha.
 * - Mientras un tajo esta en marcha el jugador lleva debilidad 10 sin
 *   particulas y no puede encadenar otro tajo.
 *
 * Los tiempos de impacto son los de las animaciones.
 *   Sable (1,1667 s): up 0,50 s, down 0,30 s, left 0,50 s y right 0,60 s.
 *   Alabarda (1,5 s, tools/generate-halberd.mjs del RP): up 0,65 s,
 *   down 0,50 s, left 0,60 s y right 0,65 s.
 *   Bayoneta (1 s, tools/generate-bayonet-combat.mjs del RP): 0,35 s. Es el
 *   arcabuz con una espada (bayonet.js): su click derecho recarga y dispara,
 *   asi que no tiene modos y va turnando el tajo de arriba y el de abajo.
 */

import { EntityEquippableComponent, EntityHealthComponent, EntitySwingSource, ItemDurabilityComponent, ItemEnchantableComponent, EquipmentSlot, GameMode, system, world } from "@minecraft/server";
import { raw } from "./i18n.js";
import { isReloading, playGunSwing } from "./arm_pose.js";
import { BAYONETS, arquebusId, bayonetHit, bayonetSharpness } from "./bayonet.js";

/* ================= CONFIGURACION ================= */

// Dano base de cada sable: es el valor que declaraba "minecraft:damage" en su
// item (cobre 6, hierro 7, diamante 8). El script lo usa de referencia para
// los modos que bonifican o recortan el dano.
const SABER_DAMAGE = {
    "udaw:copper_sable": 6,
    "udaw:iron_sable": 7,
    "udaw:diamond_sable": 8,
};

// Orden del ciclo (click derecho). El modo inicial es "right": dano base y un
// solo objetivo, para no castigar a quien acaba de coger el sable.
const MODES = ["up", "down", "left", "right"];
const DEFAULT_MODE = "right";

// Configuracion de cada tajo.
//   impact : tick del impacto (1 tick = 0,05 s), el que marca la animacion.
//   delta  : puntos de dano sobre el dano base del sable.
//   pierce : cuantos enemigos alcanza la hoja, de cerca hacia atras.
//   reach  : alcance del tajo, en bloques, desde los pies del jugador.
//   arc    : anchura lateral del tajo, en bloques.
//   close  : a menos de esta distancia el tajo barre TODO alrededor
//            (cuerpo a cuerpo), sin mirar la direccion.
//   behind : cuanto se permite hitting detras del jugador.
//   minY/maxY : altura que barre la hoja (el origen esta a los pies).
// Los tajos de arriba y abajo son los que mas se estiran hacia delante; los
// laterales barren mucho mas ancho (la hoja va de lado a lado).
const MODE_CONFIG = {
    up: {
        anim: "animation.humanoid.sable_tpp_up",
        impact: 10,          // 0,50 s
        delta: +2,
        pierce: 2,
        reach: 6.0,
        arc: 3.2,
        close: 2.5,
        behind: 1.0,
        minY: -1.5,
        maxY: 3.0,
        arrow: "↑",
    },
    down: {
        anim: "animation.humanoid.sable_tpp_down",
        impact: 6,           // 0,30 s
        delta: -2,
        pierce: 3,
        reach: 6.0,
        arc: 3.2,
        close: 2.5,
        behind: 1.0,
        minY: -3.0,
        maxY: 1.5,
        arrow: "↓",
    },
    left: {
        anim: "animation.humanoid.sable_tpp_left",
        impact: 10,          // 0,50 s
        delta: 0,
        pierce: 1,
        reach: 5.0,
        arc: 4.5,
        close: 2.5,
        behind: 1.0,
        minY: -2.0,
        maxY: 2.0,
        arrow: "←",
    },
    right: {
        anim: "animation.humanoid.sable_tpp_right",
        impact: 12,          // 0,60 s
        delta: 0,
        pierce: 1,
        reach: 5.0,
        arc: 4.5,
        close: 2.5,
        behind: 1.0,
        minY: -2.0,
        maxY: 2.0,
        arrow: "→",
    },
};

// Alabarda: mas lenta y pesada que el sable, pero llega mucho mas lejos y sus
// barridos alcanzan a varios. Campos propios:
//   push : empujon hacia fuera y hacia arriba.
const HALBERD_MODES = {
    up: {
        anim: "animation.humanoid.halberd_up",
        impact: 13,          // 0,65 s
        delta: +4,
        pierce: 3,
        reach: 8.5,
        arc: 1.8,
        close: 1.8,
        behind: 0.5,
        minY: -2.0,
        maxY: 3.5,
        push: [0.5, 0.1],
        arrow: "↑",
    },
    down: {
        anim: "animation.humanoid.halberd_down",
        impact: 10,          // 0,50 s
        delta: -2,
        pierce: 3,
        reach: 8.0,
        arc: 1.8,
        close: 1.8,
        behind: 0.5,
        minY: -3.0,
        maxY: 3.5,
        push: [0.3, 0.65],   // levanta al enemigo
        arrow: "↓",
    },
    left: {
        anim: "animation.humanoid.halberd_left",
        impact: 12,          // 0,60 s
        delta: 0,
        pierce: 5,
        reach: 7.0,
        arc: 6.0,
        close: 2.5,
        behind: 0.5,
        minY: -2.0,
        maxY: 2.5,
        push: [0.9, 0.25],
        arrow: "←",
    },
    right: {
        anim: "animation.humanoid.halberd_right",
        impact: 13,          // 0,65 s
        delta: 0,
        pierce: 5,
        reach: 7.0,
        arc: 6.0,
        close: 2.5,
        behind: 0.5,
        minY: -2.0,
        maxY: 2.5,
        push: [0.9, 0.25],
        arrow: "→",
    },
};

// Perfil de cada arma. `ticks` es lo que dura el tajo (bloquea el siguiente y
// lleva la debilidad); `heavy` son los extras de la alabarda: segunda animacion
// de cintura y piernas, sonido, particula, empujon y desgaste a distancia.
const WEAPONS = {};
for (const [id, damage] of Object.entries(SABER_DAMAGE)) WEAPONS[id] = { damage, modes: MODE_CONFIG, ticks: 24 };
WEAPONS["udaw:halberd"] = { damage: 11, modes: HALBERD_MODES, ticks: 30, heavy: true };

// Bayoneta: algo mas lenta que una espada, pero con el largo del arma.
const BAYONET_REACH = { impact: 7, pierce: 2, reach: 5.5, arc: 1.5, close: 1.8, behind: 0.3, minY: -2.5, maxY: 3.0 };
const bayonetModes = (suffix) => ({
    down: { ...BAYONET_REACH, anim: `animation.humanoid.bayonet_down${suffix}`, body: "animation.humanoid.bayonet_down_body", delta: 1 },
    up: { ...BAYONET_REACH, anim: `animation.humanoid.bayonet_up${suffix}`, body: "animation.humanoid.bayonet_up_body", delta: 0, push: [0.35, 0.3] },
});
for (const [material, { damage }] of Object.entries(BAYONETS)) {
    for (const state of ["", "loaded", "unusable"]) {
        WEAPONS[arquebusId(material, state)] = { damage, modes: bayonetModes(state === "loaded" ? "_loaded" : ""), ticks: 20, bayonet: true };
    }
}

/** Alcance del golpe normal del juego: mas alla, el arma no se desgasta sola. */
const VANILLA_REACH = 3.5;
// "Debilidad 10": el amplifier 0 es el nivel I, asi que el 10 es amplifier 9.
const WEAKNESS_AMPLIFIER = 9;
const WEAKNESS_EFFECT = "minecraft:weakness";

/* ================= ESTADO ================= */

const playerMode = new Map();      // playerId -> modo de tajo
const attacking = new Map();       // playerId -> { mode, endTick, token }
const heldType = new Map();        // playerId -> typeId que lleva en la mano
const weaknessBefore = new Map();  // playerId -> debilidad previa (o null)
const lastBayonet = new Map();     // playerId -> ultimo tajo de bayoneta
const scriptedDamage = new Map();  // entityId -> tick del ultimo dano del script
let lastCycleTick = 0;            // tick del ultimo cambio de modo

/* ================= UTILIDADES ================= */

function getHeldItem(player) {
    try {
        return player.getComponent(EntityEquippableComponent.componentId)
                      ?.getEquipmentSlot(EquipmentSlot.Mainhand)?.getItem();
    } catch (_) {
        return undefined;
    }
}

/**
 * Lo que el tajo puede cortar: solo entidades con vida y que no sean un
 * cadaver del ragdoll. Los cadaveres tienen componente de vida pero no
 * reciben dano, asi que gastaban la penetracion del tajo sin hacer nada.
 */
function isSlashable(entity) {
    if (entity.typeId.startsWith("udaw:corpse_")) return false;
    return !!entity.getComponent(EntityHealthComponent.componentId);
}

const weaponOf = (item) => (item ? WEAPONS[item.typeId] : undefined);

function getMode(player) {
    let mode = playerMode.get(player.id);
    if (!mode) {
        mode = DEFAULT_MODE;
        playerMode.set(player.id, mode);
    }
    return mode;
}

function showMode(player) {
    if (weaponOf(getHeldItem(player))?.bayonet) return;     // sin modos
    // Las flechas son las mismas en todas las armas.
    const cfg = MODE_CONFIG[getMode(player)];
    try {
        // En el action bar solo va la flechita del modo: sin texto, para que
        // no tape los mensajes del resto del pack.
        player.onScreenDisplay.setActionBar(raw({ text: "§f" + cfg.arrow }));
    } catch (_) {}
}

function cycleMode(player) {
    // El motor puede avisar dos veces del mismo click derecho (use y use on),
    // asi que se ignora un cambio que llega en el mismo instante.
    const now = system.currentTick;
    if (now - lastCycleTick < 2) return getMode(player);
    lastCycleTick = now;

    const current = getMode(player);
    const index = MODES.indexOf(current);
    const next = MODES[(index + 1) % MODES.length];
    playerMode.set(player.id, next);
    showMode(player);
    return next;
}

/* ================= DEBILIDAD DEL TAJO ================= */

function applyAttackWeakness(player, ticks) {
    try {
        const previous = player.getEffect(WEAKNESS_EFFECT);
        weaknessBefore.set(
            player.id,
            previous ? { amplifier: previous.amplifier, duration: previous.duration } : null,
        );
        player.addEffect(WEAKNESS_EFFECT, ticks + 2, {
            amplifier: WEAKNESS_AMPLIFIER,
            showParticles: false,
        });
    } catch (_) {}
}

function clearAttackWeakness(player) {
    try {
        const previous = weaknessBefore.get(player.id);
        weaknessBefore.delete(player.id);
        if (previous) {
            // El jugador ya tenia debilidad: se le restaura la suya.
            player.addEffect(WEAKNESS_EFFECT, previous.duration, {
                amplifier: previous.amplifier,
            });
        } else {
            player.removeEffect(WEAKNESS_EFFECT);
        }
    } catch (_) {}
}

/* ================= TAJO ================= */

/**
 * Arranca el tajo del modo actual. Si ya hay un tajo en marcha se ignora:
 * solo se puede encadenar uno cuando el anterior ha terminado.
 */
function startAttack(player) {
    if (!player || player.typeId !== "minecraft:player" || !player.isValid) return;

    const item = getHeldItem(player);
    const weapon = weaponOf(item);
    if (!weapon) return;

    const now = system.currentTick;
    const current = attacking.get(player.id);
    if (current && current.endTick > now) return;

    let mode = getMode(player);
    if (weapon.bayonet) {
        if (isReloading(player)) return;
        mode = lastBayonet.get(player.id) === "down" ? "up" : "down";
        lastBayonet.set(player.id, mode);
    }
    const cfg = weapon.modes[mode];
    // Token unico: el final del tajo solo se ocupa de su propio ataque.
    const token = {};
    attacking.set(player.id, { mode, endTick: now + weapon.ticks, token });

    // Animacion de tercera persona del tajo.
    // "override_previous_animation" (en el RP) hace que el tajo pise la
    // animacion vanilla de golpe, asi que se ve entera desde el click.
    // TODO: sonido propio del sable (el usuario pondra el definitivo).
    try {
        if (weapon.bayonet) playGunSwing(player, cfg.anim, weapon.ticks);
        else player.playAnimation(cfg.anim, {
            blendOutTime: 0.05,
            stopExpression: "query.any_animation_finished",
        });
        // Va en su propio controlador para sumarse a la anterior.
        const body = cfg.body ?? (weapon.heavy && `${cfg.anim}_body`);
        if (body) player.playAnimation(body, {
            controller: "udaw_halberd_body",
            blendOutTime: 0.1,
            stopExpression: "query.any_animation_finished",
        });
    } catch (_) {}

    // Debilidad 10 sin particulas mientras dura el tajo.
    applyAttackWeakness(player, weapon.ticks);

    // El dano sale en el fotograma de impacto de la animacion.
    system.runTimeout(() => {
        try { applySlashDamage(player, mode, weapon); } catch (_) {}
    }, cfg.impact);

    // Al acabar el tajo se libera el siguiente y se quita la debilidad.
    system.runTimeout(() => {
        const state = attacking.get(player.id);
        if (!state || state.token !== token) return;
        attacking.delete(player.id);
        clearAttackWeakness(player);
    }, weapon.ticks);
}

/**
 * Aplica el dano del tajo en el momento del impacto.
 *
 * El area es generosa (como la espada desalmada de Conflict Honor): el tajo
 * barre un cono hacia delante de `reach` bloques y, a menos de `close`
 * bloques, se permite todo alrededor, para que golpear sea facil.
 */
function applySlashDamage(player, mode, weapon) {
    const cfg = weapon.modes[mode];

    // Si cambio de arma a medio tajo, no hay golpe.
    const held = getHeldItem(player);
    if (weaponOf(held) !== weapon) return;

    const base = weapon.damage;
    let damage = Math.max(1, base + cfg.delta);

    // Filo (Sharpness) suma su bonus: antes lo ponia el motor al golpear.
    try {
        const sharp = held.getComponent(ItemEnchantableComponent.componentId)
                          ?.getEnchantment("sharpness");
        const level = Math.max(sharp?.level ?? 0, weapon.bayonet ? bayonetSharpness(held) : 0);
        damage += level * 1.25;
    } catch (_) {}

    const pos = player.location;
    const rot = player.getRotation();
    const yaw = (rot.y * Math.PI) / 180;
    const dirX = -Math.sin(yaw);
    const dirZ = Math.cos(yaw);

    if (weapon.heavy) swingEffects(player, dirX, dirZ);
    if (weapon.bayonet) { try { player.dimension.playSound("item.trident.riptide_1", pos, { volume: 0.35, pitch: 1.3 }); } catch (_) {} }
    // Con tanto alcance, que no se lleve por delante a los tuyos ni atraviese paredes.
    const careful = weapon.heavy || weapon.bayonet;

    let entities = [];
    try {
        entities = player.dimension.getEntities({
            location: pos,
            maxDistance: cfg.reach + 1,
            excludeFamilies: careful ? ["player", "villager", "inanimate"] : ["player"],
            excludeTypes: [
                "minecraft:item",
                "minecraft:arrow",
                "minecraft:xp_orb",
                "minecraft:fireball",
                "minecraft:snowball",
                "minecraft:egg",
                "udaw:ship_deck",
            ],
        });
    } catch (_) {}

    const hits = [];
    for (const entity of entities) {
        if (!entity || entity.id === player.id || !entity.isValid) continue;

        const dx = entity.location.x - pos.x;
        const dz = entity.location.z - pos.z;
        const dy = entity.location.y - pos.y;

        const forward = dx * dirX + dz * dirZ;              // distancia hacia delante
        const lateral = Math.abs(dx * -dirZ + dz * dirX);   // desvio lateral
        const dist = Math.sqrt(dx * dx + dz * dz);         // distancia total

        if (dist > cfg.reach) continue;                    // alcance maximo
        if (forward < -cfg.behind) continue;                // detras del jugador
        // Cuerpo a cuerpo barre todo; a distancia tiene que mirar de frente.
        if (dist > cfg.close && lateral > cfg.arc) continue;
        if (dy < cfg.minY || dy > cfg.maxY) continue;

        try {
            if (!isSlashable(entity)) continue;
            if (careful && (isOwn(player, entity) || !inSight(player, entity))) continue;
        } catch (_) {
            continue;
        }

        hits.push({ entity, dist, isBehind: forward < 0 });
    }

    // Primero los que estan delante, del mas cercano al mas lejano
    // (penetracion). Los que quedan a la espalda solo se llevan el tajo si
    // sobra penetracion.
    hits.sort((a, b) => (a.isBehind - b.isBehind) || (a.dist - b.dist));
    const targets = hits.slice(0, cfg.pierce);

    for (const hit of targets) {
        try {
            // Se marca el tick para no confundir este dano con el del motor.
            scriptedDamage.set(hit.entity.id, system.currentTick);
            system.runTimeout(() => scriptedDamage.delete(hit.entity.id), 10);
            hit.entity.applyDamage(damage, { cause: "entityAttack", damagingEntity: player });
        } catch (_) {}
        if (cfg.push) shove(hit.entity, pos, dirX, dirZ, cfg.push);
    }
    if (weapon.heavy && targets.length && targets[0].dist > VANILLA_REACH) wear(player, held);
    if (weapon.bayonet && targets.length) bayonetHit(player, targets.map((hit) => hit.entity));

    // TODO: particula propia del tajo (el usuario pondra la definitiva).
}

/* ================= PESO DE LA ALABARDA ================= */

function swingEffects(player, dirX, dirZ) {
    const l = player.location;
    try { player.dimension.playSound("item.trident.riptide_1", l, { volume: 0.7, pitch: 0.8 }); } catch (_) {}
    try {
        player.dimension.spawnParticle("udaw:headless_slash", { x: l.x + dirX * 3.5, y: l.y + 1.2, z: l.z + dirZ * 3.5 });
    } catch (_) {}
}

/** Empuja hacia fuera; a quien esta pegado, hacia donde mira el jugador. */
function shove(entity, from, dirX, dirZ, [out, up]) {
    try {
        if (!entity.isValid) return;
        const [x, z] = [entity.location.x - from.x, entity.location.z - from.z];
        const d = Math.hypot(x, z);
        const [nx, nz] = d > 0.5 ? [x / d, z / d] : [dirX, dirZ];
        entity.applyKnockback({ x: nx * out, z: nz * out }, up);
    } catch (_) {} // hay entidades sin retroceso
}

/** Con tanto alcance, que no atraviese paredes. */
function inSight(player, entity) {
    const from = player.getHeadLocation();
    const feet = entity.location;
    for (const y of [0.4, 1.4]) {
        const d = { x: feet.x - from.x, y: feet.y + y - from.y, z: feet.z - from.z };
        const length = Math.hypot(d.x, d.y, d.z);
        if (length < 1) return true;
        const block = player.dimension.getBlockFromRay(from, { x: d.x / length, y: d.y / length, z: d.z / length }, {
            maxDistance: length - 0.4, includePassableBlocks: false, includeLiquidBlocks: false,
        });
        if (!block) return true;
    }
    return false;
}

/** Mascotas y la montura del jugador. */
function isOwn(player, entity) {
    try {
        if (entity.getComponent("minecraft:tameable")?.isTamed || entity.getComponent("minecraft:is_tamed")) return true;
        return player.getComponent("minecraft:riding")?.entityRidingOn?.id === entity.id;
    } catch (_) {
        return false;
    }
}

/** Un uso de desgaste, respetando Irrompibilidad. */
function wear(player, item) {
    try {
        if (player.getGameMode() === GameMode.Creative) return;
        const durability = item.getComponent(ItemDurabilityComponent.componentId);
        if (!durability) return;
        const unbreaking = item.getComponent(ItemEnchantableComponent.componentId)?.getEnchantment("unbreaking")?.level ?? 0;
        if (Math.random() * (unbreaking + 1) >= 1) return;
        const slot = player.getComponent(EntityEquippableComponent.componentId)?.getEquipmentSlot(EquipmentSlot.Mainhand);
        if (durability.damage + 1 >= durability.maxDurability) {
            slot?.setItem(undefined);
            player.dimension.playSound("random.break", player.location);
            return;
        }
        durability.damage += 1;
        slot?.setItem(item);
    } catch (_) {}
}

/* ================= COMPONENTE DEL ITEM ================= */

try {
    system.beforeEvents.startup.subscribe((startupEvent) => {
        const handlers = {
            // Click derecho: cambiar de modo de tajo.
            onUse(event) {
                try {
                    const player = event.source;
                    if (!player || player.typeId !== "minecraft:player") return;
                    if (!weaponOf(event.itemStack ?? getHeldItem(player))) return;
                    cycleMode(player);
                } catch (_) {}
            },
            // Click derecho sobre un bloque: tambien cambia de modo.
            onUseOn(event) {
                try {
                    const player = event.source;
                    if (!player || player.typeId !== "minecraft:player") return;
                    if (!weaponOf(event.itemStack ?? getHeldItem(player))) return;
                    cycleMode(player);
                } catch (_) {}
            },
        };
        startupEvent.itemComponentRegistry.registerCustomComponent("udaw:sable", handlers);
        startupEvent.itemComponentRegistry.registerCustomComponent("udaw:halberd_combat", handlers);
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to system.startup: ${error}`);
}

/* ================= INPUT DEL GOLPE (CLICK IZQUIERDO) ================= */

/**
 * El tajo arranca con el INPUT del click izquierdo, no cuando el golpe
 * conecta: asi la animacion y el anticipacion salen al pulsar, igual que la
 * espada desalmada de Conflict Honor.
 *
 * `world.afterEvents.playerSwingStart` salta con cualquier balanceo del
 * jugador, asi que se filtra por `swingSource`:
 *   - "Attack"  -> click izquierdo: aqui se lanza el tajo.
 *   - "Interact"/"UseItem" -> click derecho: lo gestiona el componente.
 *   - "Mine"/"Build" -> picar o colocar: se ignoran.
 */
try {
    world.afterEvents.playerSwingStart.subscribe((event) => {
        try {
            const player = event?.player;
            if (!player || !player.isValid || player.typeId !== "minecraft:player") return;
            if (event.swingSource !== EntitySwingSource.Attack) return;

            const item = event.heldItemStack ?? getHeldItem(player);
            if (!weaponOf(item)) return;

            startAttack(player);
        } catch (_) {}
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to world.playerSwingStart: ${error}`);
}

/* ================= EL DANO DEL MOTOR SE ANULA ================= */

/**
 * Con "minecraft:damage": 0 el motor aun aplica su golpe base (1 de dano)
 * en el impacto. Como el dano del sable lo decide el script, ese golpe base
 * se devuelve: el objetivo no pierde vida hasta el fotograma del tajo.
 */
try {
    world.afterEvents.entityHurt.subscribe((event) => {
        try {
            const source = event.damageSource;
            if (!source || source.cause !== "entityAttack") return;

            const attacker = source.damagingEntity;
            if (!attacker || attacker.typeId !== "minecraft:player") return;
            if (!weaponOf(getHeldItem(attacker))) return;

            // Es el dano del propio script: no se toca.
            const tick = scriptedDamage.get(event.hurtEntity.id);
            if (tick !== undefined && tick >= system.currentTick - 5) return;

            // Es el golpe del motor (base + Filo): se devuelve entero.
            if (event.damage > 32) return;

            const health = event.hurtEntity.getComponent(EntityHealthComponent.componentId);
            if (!health) return;
            const max = health.effectiveMax ?? health.maxValue;
            health.setCurrentValue(Math.min(max, health.currentValue + event.damage));
        } catch (_) {}
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to world.entityHurt: ${error}`);
}

/* ================= ACTION BAR ================= */

/**
 * El action bar es compartido con otros mensajes del pack (barcos, canon,
 * caracol...), asi que aqui solo se escribe cuando cambia algo: al coger o
 * soltar el sable y al cambiar de modo.
 */
try {
    system.runInterval(() => {
        for (const player of world.getPlayers()) {
            const item = getHeldItem(player);
            const typeId = item?.typeId;
            const previous = heldType.get(player.id);
            if (previous === typeId) continue;

            heldType.set(player.id, typeId);
            if (weaponOf(item)) {
                showMode(player);
            } else if (previous && WEAPONS[previous] && !WEAPONS[previous].bayonet) {
                // Se guardo el sable: el action bar vuelve a quedar libre.
                try { player.onScreenDisplay.setActionBar(""); } catch (_) {}
            }
        }
    }, 10);
} catch (error) {
    console.warn(`[event] Could not start the action bar interval: ${error}`);
}

// Refresco lento: si otro sistema del pack escribio en el action bar, el modo
// vuelve a verse sin tener que cambiar de modo.
try {
    system.runInterval(() => {
        for (const player of world.getPlayers()) {
            if (!weaponOf(getHeldItem(player))) continue;
            showMode(player);
        }
    }, 40);
} catch (error) {
    console.warn(`[event] Could not start the action bar refresh interval: ${error}`);
}

/* ================= LIMPIEZA AL SALIR ================= */

try {
    world.afterEvents.playerLeave.subscribe((event) => {
        const id = event.playerId;
        playerMode.delete(id);
        attacking.delete(id);
        lastBayonet.delete(id);
        heldType.delete(id);
        weaknessBefore.delete(id);
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to world.playerLeave: ${error}`);
}
