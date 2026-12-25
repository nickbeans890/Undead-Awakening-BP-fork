import { world, system, GameMode, EquipmentSlot } from "@minecraft/server";
import * as MC from "@minecraft/server";
import { t, tr } from "./i18n.js";
import { golemEntrance } from "./entities/zombie_golem.js";
import { ravagerEntrance } from "./entities/zombie_ravager.js";
import { discover } from "./journal.js";
import { takeFallen, returnWithRaid } from "./entities/fallen_soldiers.js";

const RAID_ITEM_ID = "udaw:raid_bottle";
const RAID_SCAN_RANGE = 120;
const WAVE_REST_TICKS = 400; // 20 s entre oleadas
const RAID_SPAWN_EFFECT_TICKS = 70;
const RAID_SPAWN_ANIMATION = "animation.zombie.spawn";

const ZOMBIE_COMUN = "udaw:zombiecomun";
const ZOMBIE_RANGE = "udaw:zombierange";
const ZOMBIE_LANCE = "udaw:zombie_lance";
const ZOMBIE_MINER = "udaw:zombieminer";
const ZOMBIE_WC = "udaw:zombiewc";
const ZOMBIE_IGNITER = "udaw:zombie_igniter";
const PL_ZOMBIE = "udaw:plzombie";
const ZOMBIE_SHOVEL = "udaw:zombie_shovel";
const PILLAGER_ZOMBIE = "udaw:pillagerzombie";
const VINDICATOR_ZOMBIE = "udaw:vindicatorzombie";
const EVOCATOR_ZOMBIE = "udaw:evocatorzombie";
const ZOMBIE_CUIRASSIER = "udaw:zombie_cuirassier";
const ZOMBIE_GOLEM = "udaw:zombie_golem";
const ZOMBIE_RAVAGER = "udaw:zombie_ravager";
const ZOMBIE_SOLDIER = "udaw:zombie_soldier";
const OWN_ENTRANCE = new Set([ZOMBIE_GOLEM, ZOMBIE_RAVAGER, ZOMBIE_SOLDIER]);

// Composicion de las oleadas: el NUMERO de zombis no cambia, cambia el TIPO.
// Cada oleada mete un tipo nuevo y sube la proporcion de los mas peligrosos,
// de modo que la escalada se nota sin que el asedio crezca en cantidad.
const NORMAL_INFANTRY_MIX = {
    1: [[ZOMBIE_COMUN, 12]],
    2: [[ZOMBIE_COMUN, 9], [ZOMBIE_RANGE, 3]],
    3: [[ZOMBIE_COMUN, 7], [ZOMBIE_RANGE, 3], [ZOMBIE_LANCE, 2]],
    4: [[ZOMBIE_COMUN, 5], [ZOMBIE_RANGE, 3], [ZOMBIE_LANCE, 2], [PL_ZOMBIE, 2]],
    5: [[ZOMBIE_COMUN, 4], [ZOMBIE_RANGE, 2], [ZOMBIE_LANCE, 3], [PL_ZOMBIE, 3]]
};
const NORMAL_SPECIALIST_MIX = {
    2: [[ZOMBIE_MINER, 4]],
    3: [[ZOMBIE_MINER, 4], [ZOMBIE_WC, 2]],
    4: [[ZOMBIE_MINER, 2], [ZOMBIE_WC, 2], [ZOMBIE_SHOVEL, 2]],
    5: [[ZOMBIE_MINER, 2], [ZOMBIE_WC, 2], [ZOMBIE_SHOVEL, 2], [ZOMBIE_IGNITER, 2]]
};
const ELITE_UNITS = [PILLAGER_ZOMBIE, VINDICATOR_ZOMBIE];
// Direcciones cardinales: la clave interna (EN) se usa para la logica,
// la clave de traduccion se usa para mostrar el nombre localizado.
const CARDINAL_DIRECTIONS = [
    { id: "NORTE", key: "udaw.direction.norte" },
    { id: "SUR", key: "udaw.direction.sur" },
    { id: "ESTE", key: "udaw.direction.este" },
    { id: "OESTE", key: "udaw.direction.oeste" },
];

const DEATH_INFANTRY_MIX = {
    1: [[ZOMBIE_COMUN, 12], [ZOMBIE_RANGE, 2]],
    2: [[ZOMBIE_COMUN, 9], [ZOMBIE_RANGE, 3], [ZOMBIE_LANCE, 2]],
    3: [[ZOMBIE_COMUN, 7], [ZOMBIE_RANGE, 3], [ZOMBIE_LANCE, 2], [PL_ZOMBIE, 2]],
    4: [[ZOMBIE_COMUN, 5], [ZOMBIE_RANGE, 3], [ZOMBIE_LANCE, 2], [PL_ZOMBIE, 2], [PILLAGER_ZOMBIE, 2]],
    5: [[ZOMBIE_COMUN, 4], [ZOMBIE_RANGE, 2], [ZOMBIE_LANCE, 3], [PL_ZOMBIE, 3], [PILLAGER_ZOMBIE, 2]]
};
const DEATH_SPECIALIST_MIX = {
    1: [[ZOMBIE_MINER, 3]],
    2: [[ZOMBIE_MINER, 3], [ZOMBIE_WC, 2]],
    3: [[ZOMBIE_MINER, 2], [ZOMBIE_WC, 2], [ZOMBIE_SHOVEL, 2]],
    4: [[ZOMBIE_MINER, 2], [ZOMBIE_WC, 2], [ZOMBIE_SHOVEL, 2], [ZOMBIE_IGNITER, 2]],
    5: [[ZOMBIE_MINER, 3], [ZOMBIE_WC, 3], [ZOMBIE_SHOVEL, 2], [ZOMBIE_IGNITER, 2]]
};
const WAVE6_ELITE_POOL = [PILLAGER_ZOMBIE, VINDICATOR_ZOMBIE, EVOCATOR_ZOMBIE, ZOMBIE_CUIRASSIER];

const CAVALRY_ZOMBIE = "minecraft:zombie";
const CAVALRY_HORSE = "minecraft:zombie_horse";
const CAVALRY_HORSE_HEALTH = 120;
const CAVALRY_WEAPONS = ["minecraft:iron_spear", "udaw:iron_sable"];
const FIRE_RESISTANCE_TICKS = 200;

let cavalrySeq = 0;

const WAVE_COMPLETE_MESSAGES = [
    "udaw.raid.wavecomplete.1",
    "udaw.raid.wavecomplete.2",
    "udaw.raid.wavecomplete.3",
    "udaw.raid.wavecomplete.4",
    "udaw.raid.wavecomplete.5"
];

const DEATH_WAVE_COMPLETE_MESSAGES = [
    "udaw.raid.wavecomplete.death.1",
    "udaw.raid.wavecomplete.death.2",
    "udaw.raid.wavecomplete.death.3",
    "udaw.raid.wavecomplete.death.4",
    "udaw.raid.wavecomplete.death.5"
];

const TELEPORT_THRESHOLD = 45;
const MAX_TELEPORT_PER_CYCLE = 15;
const DESPAWN_GRACE_SCANS = 3;

const DEBUG = false;

try {
    if (system.beforeEvents?.startup) {
        system.beforeEvents.startup.subscribe(({ customCommandRegistry }) => {
            try {
                if (!customCommandRegistry || typeof customCommandRegistry.registerCommand !== "function") return;
                customCommandRegistry.registerCommand(
                    {
                        name: "udaw:cavalry",
                        // Bedrock resuelve la descripcion automaticamente con la
                        // clave "commands.<namespace>.<comando>.description".
                        description: "commands.udaw.cavalry.description",
                        permissionLevel: MC.CommandPermissionLevel.Any,
                        cheatsRequired: false,
                        optionalParameters: [
                            { name: "count", type: MC.CustomCommandParamType.Integer }
                        ]
                    },
                    (origin, count) => {
                        try {
                            const source = origin?.initiator ?? origin.sourceEntity;
                            if (!source || source.typeId !== "minecraft:player") {
                                system.run(() => {
                                    try { source?.sendMessage?.(t("udaw.command.cavalry.only_player")); } catch {}
                                });
                                return { status: MC.CustomCommandStatus.Failure };
                            }
                            const amount = Math.max(1, Math.min(Number(count) || 1, 20));
                            // La respuesta de un comando solo admite texto plano: el
                            // aviso traducido se envia aparte.
                            system.run(() => {
                                try { source.sendMessage(t("udaw.command.cavalry.invoking", amount)); } catch {}
                                spawnCavalryTest(source, amount);
                            });
                            return { status: MC.CustomCommandStatus.Success };
                        } catch {
                            return { status: MC.CustomCommandStatus.Failure };
                        }
                    }
                );
            } catch {}
        });
    }
} catch {}

const state = {
    active: false,
    player: null,
    playerId: null,
    waveIndex: 0,
    livingInWave: new Set(),
    waveSpawned: 0,
    trackedEntities: new Set(),
    waitingNext: false,
    nextWaveScheduled: false,
    lastBroadcastTick: 0,
    lastRemainingCount: -1,
    killCounter: 0,
    currentDirection: { id: "NORTE", key: "udaw.direction.norte" },
    playerDied: false,
    deathMode: false,
    lastKillTick: 0,
    idleWarningShown: false,
    zombiesDespawned: false,
    missingSince: {},
    dimensionId: null,
    mobSpawningDisabled: false,
    participants: new Map()
};

const ALLOWED_ADMINS = [];

// --- doMobSpawning por dimension ------------------------------------------
// El gamerule es global de la dimension. Antes se desactivaba en la dimension
// del jugador que inicio el asedio pero se restauraba en la del jugador que
// anunciaba (o del primero de la lista): si alguien cruzaba de dimension a
// mitad de asedio, esa dimension se quedaba sin spawns para siempre.
function setMobSpawningForDimension(dimensionId, enabled) {
    if (!dimensionId) return;
    const command = `gamerule doMobSpawning ${enabled ? "true" : "false"}`;
    try {
        world.getDimension(dimensionId).runCommand(command);
        return;
    } catch (_) {}
    try {
        for (const p of world.getPlayers()) {
            if (p.dimension?.id !== dimensionId) continue;
            p.runCommand(command);
            break;
        }
    } catch (_) {}
}

function enableRaidMobSpawning() {
    if (!state.mobSpawningDisabled) return;
    const dimensionId = state.dimensionId;
    state.mobSpawningDisabled = false;
    state.dimensionId = null;
    setMobSpawningForDimension(dimensionId, true);
}

function disableRaidMobSpawning(dimensionId) {
    if (!dimensionId) return;
    setMobSpawningForDimension(dimensionId, false);
    state.dimensionId = dimensionId;
    state.mobSpawningDisabled = true;
}

// Reparte `total` zombis entre los tipos de la mezcla respetando los pesos y
// sin perder ni uno: el ultimo tipo de la lista absorbe el resto.
function spreadComposition(total, mix) {
    const result = [];
    if (!mix || !mix.length || total <= 0) return result;
    const weightSum = mix.reduce((acc, m) => acc + m[1], 0) || 1;
    let assigned = 0;
    for (let i = 0; i < mix.length; i++) {
        const typeId = mix[i][0];
        const weight = mix[i][1];
        let count = i === mix.length - 1 ? total - assigned : Math.floor((total * weight) / weightSum);
        if (count < 0) count = 0;
        if (count > 0) result.push([typeId, count]);
        assigned += count;
    }
    return result;
}

function randomChoice(list) {
    return list[Math.floor(Math.random() * list.length)];
}

function randomBetween(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

function findGround(dimension, x, startY, z) {
    for (let y = startY; y > -64; y--) {
        const block = dimension.getBlock({
            x: Math.floor(x),
            y: Math.floor(y),
            z: Math.floor(z)
        });
        if (!block) continue;
        if (block.typeId !== "minecraft:air") {
            return y + 1;
        }
    }
    return startY;
}

function isEntityValid(entity) {
    try {
        if (!entity) return false;
        if (typeof entity.isValid === "function") return entity.isValid();
        return true;
    } catch {
        return !!entity;
    }
}

function announce(player, message) {
    try {
        player?.sendMessage(message);
    } catch {}
}

function broadcastMessage(source, message) {
    try { source?.sendMessage(message); } catch {}
    for (const p of getNearbyPlayers(source)) {
        try { if (p.id === source?.id) continue; p.sendMessage(message); } catch {}
    }
}

function applyRaidSpawnEffects(entity, deathModeResistance = false) {
    if (!isEntityValid(entity)) return;
    const apply = () => {
        try {
            if (!isEntityValid(entity)) return;
            // Tienen otro esqueleto y su propia salida del suelo
            if (!OWN_ENTRANCE.has(entity.typeId)) entity.playAnimation(RAID_SPAWN_ANIMATION);
        } catch {}
        try {
            if (!isEntityValid(entity)) return;
            entity.addEffect("minecraft:slowness", RAID_SPAWN_EFFECT_TICKS, { amplifier: 255, showParticles: false });
            entity.addEffect("minecraft:weakness", RAID_SPAWN_EFFECT_TICKS, { amplifier: 255, showParticles: false });
            entity.addEffect("minecraft:resistance", RAID_SPAWN_EFFECT_TICKS, { amplifier: 255, showParticles: false });
        } catch {}
    };
    apply();
    if (entity.typeId === ZOMBIE_GOLEM) golemEntrance(entity, "rise");
    if (entity.typeId === ZOMBIE_RAVAGER) ravagerEntrance(entity);
    system.runTimeout(apply, 2);
    system.runTimeout(() => {
        try {
            if (!isEntityValid(entity)) return;
            entity.removeEffect("minecraft:slowness");
            entity.removeEffect("minecraft:weakness");
            entity.removeEffect("minecraft:resistance");
            if (deathModeResistance) {
                entity.addEffect("minecraft:resistance", 999999, { amplifier: 1, showParticles: true });
            }
        } catch {}
    }, RAID_SPAWN_EFFECT_TICKS + 2);
}

function getNearbyPlayers(player) {
    const center = player.location;
    const result = [];
    for (const candidate of world.getPlayers()) {
        if (candidate.dimension?.id !== player.dimension?.id) continue;
        const dx = candidate.location.x - center.x;
        const dy = candidate.location.y - center.y;
        const dz = candidate.location.z - center.z;
        if (dx * dx + dy * dy + dz * dz <= RAID_SCAN_RANGE * RAID_SCAN_RANGE) {
            result.push(candidate);
        }
    }
    return result;
}

function getScalingMultiplier(player) {
    const nearby = getNearbyPlayers(player);
    const count = Math.max(1, nearby.length);
    return 1 + (count - 1) * 0.3;
}

function getWaveCounts(player) {
    const multiplier = getScalingMultiplier(player);
    return {
        1: { infantry: Math.max(12, Math.round(12 * multiplier)) },
        2: { infantry: Math.max(12, Math.round(12 * multiplier)), specialists: Math.max(4, Math.round(4 * multiplier)) },
        3: { infantry: Math.max(12, Math.round(12 * multiplier)), specialists: Math.max(6, Math.round(6 * multiplier)), tnt: 1, plZombie: 1 },
        4: { infantry: Math.max(12, Math.round(12 * multiplier)), specialists: Math.max(6, Math.round(6 * multiplier)), tnt: 1, plZombie: 1, elites: Math.max(5, Math.round(5 * multiplier)), ravagers: 1 },
        5: { infantry: Math.max(12, Math.round(12 * multiplier)), specialists: Math.max(8, Math.round(8 * multiplier)), tnt: 1, plZombie: 1, cuirassiers: Math.max(2, Math.round(2 * multiplier)), golems: 1, ravagers: 1 }
    };
}

function getDeathWaveCounts(player) {
    const multiplier = getScalingMultiplier(player);
    return {
        1: { infantry: Math.max(14, Math.round(14 * multiplier)), specialists: Math.max(3, Math.round(3 * multiplier)) },
        2: { infantry: Math.max(14, Math.round(14 * multiplier)), specialists: Math.max(5, Math.round(5 * multiplier)), elites: Math.max(3, Math.round(3 * multiplier)) },
        3: { infantry: Math.max(14, Math.round(14 * multiplier)), specialists: Math.max(6, Math.round(6 * multiplier)), elites: Math.max(4, Math.round(4 * multiplier)), cuirassiers: 1, ravagers: 1 },
        4: { infantry: Math.max(14, Math.round(14 * multiplier)), specialists: Math.max(8, Math.round(8 * multiplier)), elites: Math.max(6, Math.round(6 * multiplier)), cuirassiers: 3, golems: 1, ravagers: 1 },
        5: { infantry: Math.max(14, Math.round(14 * multiplier)), specialists: Math.max(10, Math.round(10 * multiplier)), elites: Math.max(8, Math.round(8 * multiplier)), cuirassiers: 6, golems: 2, ravagers: 2 },
        6: { deathElite: 26, ravagers: 1 }
    };
}

function getDirectionVector(dir) {
    switch (dir) {
        case "SUR": return { x: 0, z: 1 };
        case "ESTE": return { x: 1, z: 0 };
        case "OESTE": return { x: -1, z: 0 };
        default: return { x: 0, z: -1 };
    }
}

/** Devuelve el objeto de traduccion de una direccion cardinal. */
function directionKey(dir) {
    const found = CARDINAL_DIRECTIONS.find((d) => d.id === dir);
    return found ? found.key : "udaw.direction.norte";
}

function makePersistent(entity) {
    try {
        const despawn = entity.getComponent("minecraft:despawn");
        if (despawn) {
            despawn.despawnFromDistance = { maxDistance: 999999 };
            despawn.despawnFromInactivity = false;
            despawn.despawnFromSimulationEdge = false;
        }
    } catch (e) {}
    try { entity.triggerEvent("minecraft:spawn_for_raid"); } catch (e) {}
}

function spawnRaidEntity(dimension, base, entityId, directionVec) {
    const distance = randomBetween(25, 30);
    const spreadAngle = (Math.random() - 0.5) * 1.2;
    const angle = Math.atan2(directionVec.z, directionVec.x) + spreadAngle;
    const x = base.x + Math.cos(angle) * distance;
    const z = base.z + Math.sin(angle) * distance;
    const y = findGround(dimension, x, base.y + 40, z);
    try {
        const entity = dimension.spawnEntity(entityId, { x, y, z });
        if (!isEntityValid(entity)) return null;
        try { entity.addTag("udaw_raid_zombie"); } catch {}
        makePersistent(entity);
        applyRaidSpawnEffects(entity, state.deathMode);
        return entity;
    } catch { return null; }
}

function spawnCavalryZombie(dimension, base, directionVec) {
    const distance = randomBetween(25, 30);
    const spreadAngle = (Math.random() - 0.5) * 1.2;
    const angle = Math.atan2(directionVec.z, directionVec.x) + spreadAngle;
    const x = base.x + Math.cos(angle) * distance;
    const z = base.z + Math.sin(angle) * distance;
    const y = findGround(dimension, x, base.y + 40, z);

    let horse = null;
    try {
        horse = dimension.spawnEntity(CAVALRY_HORSE, { x, y, z });
    } catch { return null; }
    if (!isEntityValid(horse)) return null;

    try { horse.addTag("udaw_raid_zombie"); } catch {}
    makePersistent(horse);

    const cavSeq = ++cavalrySeq;
    const riderTag = "udaw_cav_rider_" + cavSeq;
    const mountTag = "udaw_cav_mount_" + cavSeq;
    try { horse.addTag(mountTag); } catch {}

    try {
        const health = horse.getComponent("minecraft:health");
        if (health) {
            health.setMaxHealth(CAVALRY_HORSE_HEALTH);
            health.setCurrentValue(CAVALRY_HORSE_HEALTH);
        }
    } catch {}

    applyRaidSpawnEffects(horse, false);
    try {
        horse.addEffect("minecraft:fire_resistance", FIRE_RESISTANCE_TICKS, { amplifier: 0, showParticles: false });
    } catch {}

    system.runTimeout(() => {
        try {
            if (!isEntityValid(horse)) return;
            horse.triggerEvent("minecraft:spawn_adult_with_rider");
        } catch {}
    }, 4);

    system.runTimeout(() => {
        try {
            if (!isEntityValid(horse)) return;
            horse.runCommand("replaceitem entity @s slot.armor.body 0 horsearmordiamond 1");
        } catch {}
        try {
            if (!isEntityValid(horse)) return;
            const equippable = horse.getComponent("minecraft:equippable");
            if (equippable && typeof equippable.setEquipment === "function") {
                equippable.setEquipment(EquipmentSlot.Body, new MC.ItemStack("horsearmordiamond", 1));
            }
        } catch {}
    }, 10);

    system.runTimeout(() => {
        try {
            if (!isEntityValid(horse)) return;
            horse.addEffect("minecraft:resistance", 999999, { amplifier: 1, showParticles: true });
            horse.addEffect("minecraft:speed", 999999, { amplifier: 1, showParticles: true });
        } catch {}
    }, RAID_SPAWN_EFFECT_TICKS + 4);

    const setupRider = (rider) => {
        if (!isEntityValid(rider)) return;
        try { rider.addTag("udaw_raid_zombie"); } catch {}
        try { rider.addTag(riderTag); } catch {}
        makePersistent(rider);
        applyRaidSpawnEffects(rider, state.deathMode);
        try {
            rider.addEffect("minecraft:fire_resistance", FIRE_RESISTANCE_TICKS, { amplifier: 0, showParticles: false });
        } catch {}
        const cavalryWeapon = randomChoice(CAVALRY_WEAPONS);
        system.runTimeout(() => {
            try {
                if (!isEntityValid(rider)) return;
                rider.runCommand("replaceitem entity @s slot.armor.head 0 udaw:heavy_diamond_helmet 1");
                rider.runCommand("replaceitem entity @s slot.armor.chest 0 udaw:heavy_diamond_chestplate 1");
                rider.runCommand("replaceitem entity @s slot.armor.legs 0 minecraft:diamond_leggings 1");
                rider.runCommand("replaceitem entity @s slot.armor.feet 0 minecraft:diamond_boots 1");
                rider.runCommand(`replaceitem entity @s slot.weapon.mainhand 0 ${cavalryWeapon} 1`);
            } catch {}
        }, 6);
    };

    let findAttempts = 0;
    const findRider = () => {
        if (!isEntityValid(horse)) return;
        findAttempts++;
        let riders = [];
        try {
            const rideable = horse.getComponent("minecraft:rideable");
            if (rideable && typeof rideable.getRiders === "function") riders = rideable.getRiders() || [];
        } catch {}
        if (riders.length > 0 && isEntityValid(riders[0])) {
            setupRider(riders[0]);
            return;
        }
        if (findAttempts < 4) {
            system.runTimeout(findRider, 12);
        } else {
            let zombie = null;
            try { zombie = dimension.spawnEntity(CAVALRY_ZOMBIE, { x, y, z }); } catch {}
            if (isEntityValid(zombie)) {
                try { zombie.triggerEvent("minecraft:spawn_as_rider"); } catch {}
                setupRider(zombie);
                system.runTimeout(() => {
                    try {
                        const rideable = horse.getComponent("minecraft:rideable");
                        if (rideable && typeof rideable.addRider === "function") rideable.addRider(zombie);
                    } catch {}
                }, 6);
            }
        }
    };
    system.runTimeout(findRider, 12);

    return horse;
}

function spawnCavalryTest(player, count) {
    if (!isEntityValid(player)) return;
    const dimension = player.dimension;
    const base = player.location;
    const amount = Math.max(1, Math.min(count || 1, 20));
    let spawned = 0;
    for (let i = 0; i < amount; i++) {
        const dirVec = getDirectionVector(CARDINAL_DIRECTIONS[i % CARDINAL_DIRECTIONS.length].id);
        const horse = spawnCavalryZombie(dimension, base, dirVec);
        if (horse) spawned++;
    }
    const text = spawned > 0
        ? t("udaw.cavalry.spawned", spawned)
        : t("udaw.cavalry.failed");
    try { player.sendMessage(text); } catch {}
}

function getAnnouncePlayer() {
    if (isEntityValid(state.player)) return state.player;
    if (state.origin) {
        for (const p of world.getPlayers()) {
            try {
                if (p.dimension?.id !== state.origin.dimension) continue;
                const dx = p.location.x - state.origin.x;
                const dy = p.location.y - state.origin.y;
                const dz = p.location.z - state.origin.z;
                if (dx * dx + dy * dy + dz * dz <= RAID_SCAN_RANGE * RAID_SCAN_RANGE) return p;
            } catch {}
        }
    }
    return world.getPlayers()[0] || null;
}

function broadcastRemaining(player) {
    try {
        const remaining = state.livingInWave.size;
        if (remaining <= 0) return;
        const text = state.deathMode
            ? t("udaw.raid.remaining.death", remaining)
            : t("udaw.raid.remaining", remaining);
        player?.sendMessage(text);
        for (const p of getNearbyPlayers(player)) {
            try { if (p.id === player?.id) continue; p.sendMessage(text); } catch {}
        }
    } catch {}
}

function refreshLivingSet() {
    try {
        if (!state.active || !isEntityValid(state.player)) return;
        if (state.waitingNext) return;
        const dim = state.player.dimension;
        const loc = state.player.location;
        const found = dim.getEntities({
            location: loc,
            maxDistance: RAID_SCAN_RANGE,
            tags: ["udaw_raid_zombie"],
            excludeTypes: ["minecraft:item", "minecraft:xp_orb"]
        }) || [];
        const foundIds = new Set(found.map(e => e.id).filter(Boolean));

        for (const id of foundIds) {
            if (!state.trackedEntities.has(id)) {
                state.trackedEntities.add(id);
                state.livingInWave.add(id);
            }
            try {
                const e = dim.getEntity(id);
                if (e) makePersistent(e);
            } catch {}
        }

        const now = system.currentTick;
        if (!state.missingSince) state.missingSince = {};
        for (const existingId of [...state.livingInWave]) {
            if (foundIds.has(existingId)) {
                delete state.missingSince[existingId];
                continue;
            }
            let stillExists = false;
            try { stillExists = isEntityValid(dim.getEntity(existingId)); } catch {}
            if (stillExists) {
                delete state.missingSince[existingId];
                continue;
            }
            if (!state.missingSince[existingId]) state.missingSince[existingId] = now;
            if (now - state.missingSince[existingId] >= DESPAWN_GRACE_SCANS * 100) {
                const maybeLast = state.livingInWave.size <= 1;
                state.livingInWave.delete(existingId);
                state.trackedEntities.delete(existingId);
                delete state.missingSince[existingId];
                state.waveSpawned = Math.max(0, state.waveSpawned - 1);
                if (maybeLast) {
                    const p = getAnnouncePlayer();
                    if (p) announce(p, t("udaw.raid.faded"));
                }
            }
        }
        if (state.livingInWave.size === 0 && !state.nextWaveScheduled) {
            completeWave(getAnnouncePlayer() || state.player);
        }
    } catch {}
}

function refreshZombiePositions() {
    try {
        if (!state.active || !isEntityValid(state.player)) return;
        if (state.waitingNext) return;
        const player = state.player;
        const dim = player.dimension;
        const playerLoc = player.location;
        const directionVec = getDirectionVector(state.currentDirection.id);
        let teleported = 0;

        for (const entityId of state.livingInWave) {
            if (teleported >= MAX_TELEPORT_PER_CYCLE) break;
            try {
                const entity = dim.getEntity(entityId);
                if (!isEntityValid(entity)) continue;
                const dx = entity.location.x - playerLoc.x;
                const dz = entity.location.z - playerLoc.z;
                if (dx * dx + dz * dz > TELEPORT_THRESHOLD * TELEPORT_THRESHOLD) {
                    const distance = randomBetween(20, 28);
                    const spreadAngle = (Math.random() - 0.5) * 1.2;
                    const angle = Math.atan2(directionVec.z, directionVec.x) + spreadAngle;
                    const nx = playerLoc.x + Math.cos(angle) * distance;
                    const nz = playerLoc.z + Math.sin(angle) * distance;
                    const ny = findGround(dim, nx, playerLoc.y + 40, nz);
                    entity.teleport({ x: nx, y: ny, z: nz }, { dimension: dim });
                    teleported++;
                }
            } catch {}
        }
    } catch {}
}

// --- Participantes del asedio ---------------------------------------------
// Cuenta como participante quien inicio el asedio y quien golpeo a un zombi
// del asedio (tag udaw_raid_zombie), directamente o con un proyectil.
function creditParticipant(player, kill) {
    if (!player || player.typeId !== "minecraft:player") return;
    let rec = state.participants.get(player.id);
    if (!rec) {
        rec = { id: player.id, kills: 0, died: false };
        state.participants.set(player.id, rec);
        discover(player, "raid");
    }
    if (kill) rec.kills++;
}

function getDamageSourcePlayer(damageSource) {
    try {
        const direct = damageSource?.damagingEntity;
        if (direct && direct.typeId === "minecraft:player") return direct;
        const owner = damageSource?.projectile?.owner;
        if (owner && owner.typeId === "minecraft:player") return owner;
    } catch (_) {}
    return null;
}

function getRaidParticipants() {
    const list = [];
    const players = world.getPlayers();
    for (const rec of state.participants.values()) {
        const p = players.find(x => x.id === rec.id);
        if (!p) continue;
        list.push({ player: p, kills: rec.kills, died: rec.died });
    }
    // Quien inicio el asedio cuenta siempre, aunque no haya golpeado a nadie.
    if (state.player && isEntityValid(state.player) && !list.some(x => x.player.id === state.player.id)) {
        list.push({ player: state.player, kills: 0, died: state.playerDied });
    }
    return list;
}

function giveBasicRewards(player) {
    if (!isEntityValid(player)) return;
    const isDeath = state.deathMode;
    const ironCount = isDeath ? BASIC_IRON_COUNT * 2 : BASIC_IRON_COUNT;
    const appleCount = isDeath ? 12 : GOLDEN_APPLE_COUNT;
    const repairPct = isDeath ? 0.6 : 0.35;

    player.runCommand(`give @s iron_ingot ${ironCount}`);
    player.runCommand(`give @s golden_apple ${appleCount}`);

    try {
        const equippable = player.getComponent("minecraft:equippable");
        if (!equippable) return;
        const slots = [EquipmentSlot.Head, EquipmentSlot.Chest, EquipmentSlot.Legs, EquipmentSlot.Feet, EquipmentSlot.Offhand, EquipmentSlot.Mainhand];
        for (const slot of slots) {
            const item = equippable.getEquipment(slot);
            if (!item) continue;
            const fixed = item.clone();
            const durability = fixed.getComponent("minecraft:durability");
            if (!durability) continue;
            const repair = Math.floor(durability.maxDamage * repairPct);
            durability.damage = Math.max(0, durability.damage - repair);
            equippable.setEquipment(slot, fixed);
        }
    } catch (e) {
        if (DEBUG) console.warn("Repair error: " + e);
    }
}

function giveBonusRewards(player) {
    if (!isEntityValid(player)) return;
    const isDeath = state.deathMode;
    const diamondCount = isDeath ? 20 : BONUS_DIAMOND_COUNT;
    const xpCount = isDeath ? BONUS_XP_BOTTLE_COUNT * 2 : BONUS_XP_BOTTLE_COUNT;
    const totemCount = isDeath ? 2 : 1;
    try {
        player.runCommand(`give @s diamond ${diamondCount}`);
        player.runCommand(`give @s experience_bottle ${xpCount}`);
        player.runCommand(`give @s totem_of_undying ${totemCount}`);
    } catch {}
}

function giveDeathSurvivalBonus(player) {
    if (!isEntityValid(player)) return;
    try {
        player.runCommand("give @s diamond 10");
        player.runCommand("give @s totem_of_undying 1");
    } catch {}
}

function finishRaid(player) {
    const wasDeathMode = state.deathMode;

    enableRaidMobSpawning();

    // El botin se entrega a CADA participante: en multijugador el asedio no
    // se queda solo con el jugador que lo inicio.
    const participants = getRaidParticipants();
    const recipients = participants.length
        ? participants
        : (isEntityValid(player) ? [{ player: player, kills: 0, died: state.playerDied }] : []);

    for (const part of recipients) {
        const target = part.player;
        if (!isEntityValid(target)) continue;
        giveBasicRewards(target);
        if (wasDeathMode) {
            target.sendMessage(t("udaw.raid.rewards.death.title"));
            target.sendMessage(t("udaw.raid.rewards.death.body"));
            target.sendMessage(t("udaw.raid.rewards.death.delivered"));
        } else {
            target.sendMessage(t("udaw.raid.rewards.normal.title"));
            target.sendMessage(t("udaw.raid.rewards.normal.body"));
            target.sendMessage(t("udaw.raid.rewards.normal.delivered"));
        }

        if (wasDeathMode || !part.died) {
            giveBonusRewards(target);
            if (wasDeathMode) {
                target.sendMessage(t("udaw.raid.rewards.war.title"));
                target.sendMessage(t("udaw.raid.rewards.war.body"));
                target.sendMessage(t("udaw.raid.rewards.war.delivered"));
            } else {
                target.sendMessage(t("udaw.raid.rewards.immortal.title"));
                target.sendMessage(t("udaw.raid.rewards.immortal.body"));
                target.sendMessage(t("udaw.raid.rewards.immortal.delivered"));
            }
        }

        if (wasDeathMode && !part.died) {
            giveDeathSurvivalBonus(target);
            target.sendMessage(t("udaw.raid.rewards.soul.title"));
            target.sendMessage(t("udaw.raid.rewards.soul.body"));
            target.sendMessage(t("udaw.raid.rewards.soul.delivered"));
        }
    }

    state.active = false;
    state.player = null;
    state.playerId = null;
    state.waveIndex = 0;
    state.livingInWave = new Set();
    state.waveSpawned = 0;
    state.trackedEntities = new Set();
    state.killCounter = 0;
    state.playerDied = false;
    state.deathMode = false;
    state.zombiesDespawned = false;
    state.missingSince = {};
    state.participants = new Map();
}

function cleanupRaid() {
    state.active = false;
    state.player = null;
    state.playerId = null;
    state.waveIndex = 0;
    state.livingInWave = new Set();
    state.waveSpawned = 0;
    state.trackedEntities = new Set();
    state.killCounter = 0;
    state.playerDied = false;
    state.deathMode = false;
    state.zombiesDespawned = false;
    state.missingSince = {};
    state.participants = new Map();
    enableRaidMobSpawning();
}

function advanceRaid(player) {
    if (!isEntityValid(player)) return;

    if (state.active) {
        announce(player, t("udaw.raid.active"));
        return;
    }

    const badOmen = player.getEffect("minecraft:bad_omen");
    state.deathMode = badOmen !== undefined && badOmen !== null;
    if (state.deathMode) {
        try { player.removeEffect("minecraft:bad_omen"); } catch {}
    }
    state.playerDied = false;
    state.participants = new Map();
    creditParticipant(player, false);

    // El spawn natural se apaga solo en la dimension donde ocurre el asedio.
    disableRaidMobSpawning(player.dimension.id);

    if (state.deathMode) {
        broadcastMessage(player, t("udaw.raid.start.death.title"));
        broadcastMessage(player, t("udaw.raid.start.death.body"));
        broadcastMessage(player, t("udaw.raid.start.death.noescape"));
    } else {
        broadcastMessage(player, t("udaw.raid.start.normal.title"));
        broadcastMessage(player, t("udaw.raid.start.normal.body"));
    }

    system.runTimeout(() => {
        if (!isEntityValid(player)) return;
        startWave(player, 1);
    }, 20);
}

function completeWave(player) {
    if (!state.active) return;

    const announcer = getAnnouncePlayer();

    if (DEBUG && announcer) {
        try { announcer.sendMessage(`DEBUG: completeWave wave=${state.waveIndex} living=${state.livingInWave.size}`); } catch {}
    }

    const maxWave = state.deathMode ? 6 : 5;
    const completeMsgs = state.deathMode ? DEATH_WAVE_COMPLETE_MESSAGES : WAVE_COMPLETE_MESSAGES;
    if (announcer) broadcastMessage(announcer, t(randomChoice(completeMsgs)));

    if (state.waveIndex >= maxWave) {
        finishRaid(announcer || player);
        return;
    }

    if (state.nextWaveScheduled) return;
    state.nextWaveScheduled = true;
    state.waitingNext = true;

    if (announcer) {
        const text = state.deathMode
            ? t("udaw.raid.nextwave.death")
            : t("udaw.raid.nextwave");
        broadcastMessage(announcer, text);
    }

    scheduleCountdown(announcer, 20);

    system.runTimeout(() => {
        if (!state.active) return;
        const starter = getAnnouncePlayer() || announcer || player;
        state.waitingNext = false;
        state.nextWaveScheduled = false;
        startWave(starter, state.waveIndex + 1);
    }, WAVE_REST_TICKS + 20);
}

function startWave(player, waveNumber) {
    if (!isEntityValid(player)) return;

    const dimension = player.dimension;
    const base = player.location;
    const isDeath = state.deathMode;
    const counts = isDeath ? getDeathWaveCounts(player)[waveNumber] : getWaveCounts(player)[waveNumber];

    // Si el jugador cambio de dimension entre el inicio y esta oleada, el
    // gamerule viaja con el asedio.
    if (state.dimensionId !== dimension.id) {
        enableRaidMobSpawning();
        disableRaidMobSpawning(dimension.id);
    }

    state.currentDirection = randomChoice(CARDINAL_DIRECTIONS);
    state.active = true;
    state.player = player;
    state.playerId = player.id;
    state.waveIndex = waveNumber;
    state.livingInWave = new Set();
    state.waveSpawned = 0;
    state.trackedEntities = new Set();
    state.origin = { dimension: dimension.id, x: base.x, y: base.y, z: base.z };
    state.waitingNext = false;
    state.nextWaveScheduled = false;
    state.killCounter = 0;
    state.lastKillTick = system.currentTick;
    state.idleWarningShown = false;
    state.zombiesDespawned = false;
    state.missingSince = {};

    const directionVec = getDirectionVector(state.currentDirection.id);
    const dirName = tr(state.currentDirection.key);

    try { dimension.playSound("horde", base, { volume: 2, maxDistance: 120 }); } catch {}

    if (isDeath) {
        broadcastMessage(player, t("udaw.raid.wave.death", waveNumber));
        broadcastMessage(player, t("udaw.raid.wave.condemned", dirName));
        broadcastMessage(player, t("udaw.raid.wave.mercy"));
    } else {
        broadcastMessage(player, t("udaw.raid.wave.normal", waveNumber));
        broadcastMessage(player, t("udaw.raid.wave.from", dirName));
        broadcastMessage(player, t("udaw.raid.wave.prepare"));
    }

    const register = (entity) => {
        if (!isEntityValid(entity)) return;
        const entityId = entity.id;
        if (!entityId) return;
        state.livingInWave.add(entityId);
        state.trackedEntities.add(entityId);
        state.waveSpawned += 1;
    };

    const spawnCavalry = (count) => {
        for (let i = 0; i < count; i++) {
            const horse = spawnCavalryZombie(dimension, base, directionVec);
            if (!horse) continue;
            register(horse);
        }
    };

    // Tropas del jugador que se levantaron y nadie remato: vuelven con la horda
    if (waveNumber >= 2) {
        for (const who of takeFallen(2)) {
            const soldier = spawnRaidEntity(dimension, base, ZOMBIE_SOLDIER, directionVec);
            if (!soldier) continue;
            register(soldier);
            returnWithRaid(soldier, who, getNearbyPlayers(player));
        }
    }

    if (isDeath) {
        const deathInfantryMix = DEATH_INFANTRY_MIX[waveNumber] || [];
        const deathSpecialistMix = DEATH_SPECIALIST_MIX[waveNumber] || [];

        for (const [typeId, count] of spreadComposition(counts.infantry || 0, deathInfantryMix)) {
            for (let i = 0; i < count; i++) {
                register(spawnRaidEntity(dimension, base, typeId, directionVec));
            }
        }

        if (waveNumber >= 1) {
            for (const [typeId, count] of spreadComposition(counts.specialists || 0, deathSpecialistMix)) {
                for (let i = 0; i < count; i++) {
                    register(spawnRaidEntity(dimension, base, typeId, directionVec));
                }
            }
        }

        if (waveNumber >= 2 && counts.elites) {
            for (let i = 0; i < counts.elites; i++) {
                register(spawnRaidEntity(dimension, base, randomChoice(ELITE_UNITS), directionVec));
            }
        }

        if (waveNumber >= 3 && counts.cuirassiers) {
            for (let i = 0; i < counts.cuirassiers; i++) {
                register(spawnRaidEntity(dimension, base, ZOMBIE_CUIRASSIER, directionVec));
            }
        }

        if (waveNumber === 6 && counts.deathElite) {
            for (let i = 0; i < counts.deathElite; i++) {
                register(spawnRaidEntity(dimension, base, randomChoice(WAVE6_ELITE_POOL), directionVec));
            }
        }

        for (let i = 0; i < (counts.golems || 0); i++) {
            register(spawnRaidEntity(dimension, base, ZOMBIE_GOLEM, directionVec));
        }
        for (let i = 0; i < (counts.ravagers || 0); i++) {
            register(spawnRaidEntity(dimension, base, ZOMBIE_RAVAGER, directionVec));
        }

        if (waveNumber === 5) spawnCavalry(1);
        if (waveNumber === 6) spawnCavalry(2);
    } else {
        const normalInfantryMix = NORMAL_INFANTRY_MIX[waveNumber] || [];
        const normalSpecialistMix = NORMAL_SPECIALIST_MIX[waveNumber] || [];

        for (const [typeId, count] of spreadComposition(counts.infantry || 0, normalInfantryMix)) {
            for (let i = 0; i < count; i++) {
                register(spawnRaidEntity(dimension, base, typeId, directionVec));
            }
        }

        if (waveNumber >= 2) {
            for (const [typeId, count] of spreadComposition(counts.specialists || 0, normalSpecialistMix)) {
                for (let i = 0; i < count; i++) {
                    register(spawnRaidEntity(dimension, base, typeId, directionVec));
                }
            }
            for (let i = 0; i < (counts.tnt || 0); i++) {
                register(spawnRaidEntity(dimension, base, ZOMBIE_IGNITER, directionVec));
            }
            for (let i = 0; i < (counts.plZombie || 0); i++) {
                register(spawnRaidEntity(dimension, base, PL_ZOMBIE, directionVec));
            }
        }

        if (waveNumber >= 4 && counts.elites) {
            for (let i = 0; i < counts.elites; i++) {
                register(spawnRaidEntity(dimension, base, randomChoice(ELITE_UNITS), directionVec));
            }
        }

        if (waveNumber === 5 && counts.cuirassiers) {
            for (let i = 0; i < counts.cuirassiers; i++) {
                register(spawnRaidEntity(dimension, base, ZOMBIE_CUIRASSIER, directionVec));
            }
        }

        for (let i = 0; i < (counts.golems || 0); i++) {
            register(spawnRaidEntity(dimension, base, ZOMBIE_GOLEM, directionVec));
        }
        for (let i = 0; i < (counts.ravagers || 0); i++) {
            register(spawnRaidEntity(dimension, base, ZOMBIE_RAVAGER, directionVec));
        }

        if (waveNumber === 5) spawnCavalry(1);
    }

    if (state.waveSpawned <= 0) {
        finishRaid(player);
    }
}

function scheduleCountdown(player, totalSeconds) {
    try {
        if (!player) return;
        const announceTimes = [20, 10, 5, 4, 3, 2, 1];
        for (const s of announceTimes) {
            if (s > totalSeconds) continue;
            const delayTicks = (totalSeconds - s) * 20;
            system.runTimeout(((sec) => {
                return () => {
                    try {
                        const announcer = getAnnouncePlayer();
                        if (!state.active || !announcer) return;
                        const text = state.deathMode
                            ? (sec > 5 ? t("udaw.raid.countdown.death.far", sec) : t("udaw.raid.countdown.death.near", sec))
                            : (sec > 5 ? t("udaw.raid.countdown.normal.far", sec) : t("udaw.raid.countdown.normal.near", sec));
                        announce(announcer, text);
                        for (const p of getNearbyPlayers(announcer)) {
                            try { if (p.id === announcer.id) continue; p.sendMessage(text); } catch {}
                        }
                    } catch {}
                };
            })(s), delayTicks);
        }
    } catch {}
}

const BASIC_IRON_COUNT = 32;
const GOLDEN_APPLE_COUNT = 4;
const BONUS_DIAMOND_COUNT = 5;
const BONUS_XP_BOTTLE_COUNT = 10;

system.runInterval(() => {
    try {
        if (!state.active) return;
        refreshLivingSet();
        refreshZombiePositions();

        const now = system.currentTick;
        if (state.waitingNext || state.nextWaveScheduled) return;

        const idleTicks = now - state.lastKillTick;
        const hasZombies = state.livingInWave.size > 0;

        if (!hasZombies) {
            if (idleTicks > 400 && !state.idleWarningShown) {
                state.idleWarningShown = true;
                const p = getAnnouncePlayer();
                if (p) announce(p, t("udaw.raid.nozombies"));
            }
            if (idleTicks > 600) {
                const p = getAnnouncePlayer() || state.player;
                if (state.zombiesDespawned) {
                    if (p) announce(p, t("udaw.raid.fled"));
                    cleanupRaid();
                } else {
                    if (p) announce(p, t("udaw.raid.inactive"));
                    finishRaid(p);
                }
                return;
            }
        } else {
            const timeout = state.deathMode ? 2400 : 3600;
            const warnTime = state.deathMode ? 1200 : 2400;
            if (idleTicks > warnTime && !state.idleWarningShown) {
                state.idleWarningShown = true;
                const msg = state.deathMode
                    ? t("udaw.raid.regroup.death")
                    : t("udaw.raid.regroup");
                const p = getAnnouncePlayer();
                if (p) announce(p, msg);
            }
            if (idleTicks > timeout) {
                const p = getAnnouncePlayer() || state.player;
                if (state.zombiesDespawned) {
                    if (p) announce(p, t("udaw.raid.fled"));
                    cleanupRaid();
                } else {
                    if (p) announce(p, t("udaw.raid.inactive"));
                    finishRaid(p);
                }
            }
        }
    } catch {}
}, 100);

try {
    world.afterEvents.itemUse.subscribe((event) => {
        const player = event.source;
        const item = event.itemStack;
    
        if (!player || !item || item.typeId !== RAID_ITEM_ID) return;
    
        if (state.active) {
            announce(player, t("udaw.raid.active"));
            return;
        }
    
        event.cancel = true;
    
        try { player.runCommand(`clear @s ${RAID_ITEM_ID} 0 1`); } catch {}
    
        system.runTimeout(() => {
            if (!isEntityValid(player)) return;
            advanceRaid(player);
        }, 1);
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to world.itemUse: ${error}`);
}

try {
    // Quien golpea a un zombi del asedio cuenta como participante, aunque no
    // llegue a matarlo: el botin se reparte entre los que han lutado.
    world.afterEvents.entityHurt.subscribe((event) => {
        try {
            if (!state.active) return;
            const hurt = event.hurtEntity;
            if (!hurt) return;
            let tagged = false;
            try { tagged = hurt.hasTag("udaw_raid_zombie"); } catch (_) {}
            if (!tagged) return;
            creditParticipant(getDamageSourcePlayer(event.damageSource), false);
        } catch (_) {}
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to world.entityHurt: ${error}`);
}

try {
    world.afterEvents.entityDie.subscribe((event) => {
        const entity = event.deadEntity;
        if (!isEntityValid(entity)) return;
    
        if (state.active && state.playerId && entity.id === state.playerId) {
            state.playerDied = true;
        }

        // Si muere un participante, deja de cobrar el bonus de supervivencia.
        if (entity.typeId === "minecraft:player") {
            const rec = state.participants.get(entity.id);
            if (rec) rec.died = true;
        }

        const entityId = entity.id;
        if (!entityId) return;
        if (!state.active || !isEntityValid(state.player)) return;
        if (!state.livingInWave.has(entityId) && !state.trackedEntities.has(entityId)) return;

        // Credito de baja: quien mato al zombi del asedio cuenta como participante.
        creditParticipant(getDamageSourcePlayer(event.damageSource), true);

        state.livingInWave.delete(entityId);
        state.trackedEntities.delete(entityId);
        state.waveSpawned = Math.max(0, state.waveSpawned - 1);
    
        state.killCounter++;
        state.lastKillTick = system.currentTick;
        state.idleWarningShown = false;
        if (state.killCounter >= 5) {
            state.killCounter = 0;
            const p = getAnnouncePlayer();
            if (p) broadcastRemaining(p);
        }
    
        if (state.livingInWave.size <= 0) {
            if (state.zombiesDespawned) {
                const p = getAnnouncePlayer() || state.player;
                if (p) announce(p, t("udaw.raid.fled"));
                cleanupRaid();
            } else {
                completeWave(getAnnouncePlayer() || state.player);
            }
        }
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to world.entityDie: ${error}`);
}

// scriptEventReceive vive en system.afterEvents, NO en world.afterEvents.
// Si se suscribe sobre world.afterEvents el plugin principal lanza al
// arrancar y aborta el grafo de modulos, dejando sin registrar TODOS los
// demas sistemas del pack (raids, caracol, espantapajaros, barcos...).
try {
    system.afterEvents.scriptEventReceive.subscribe((event) => {
        try {
            const player = event.sourceEntity;
            if (!player || player.typeId !== "minecraft:player") return;
            if (event.id === "udaw:cancel_raid") {
                cancelRaid(player);
                return;
            }
            if (event.id === "udaw:cavalry") {
                let count = 1;
                try {
                    const parsed = parseInt((event.message || "").trim(), 10);
                    if (!isNaN(parsed) && parsed > 0) count = parsed;
                } catch {}
                spawnCavalryTest(player, count);
            }
        } catch {}
    });
} catch (error) {
    console.warn(`[raid] Could not subscribe to scriptEventReceive: ${error}`);
}

try {
    world.beforeEvents.chatSend.subscribe((event) => {
        try {
            const sender = event.sender;
            const msg = (event.message || "").trim();
            if (!sender || sender.typeId !== "minecraft:player") return;
            if (msg === "/cancelraid" || msg === "!cancelraid") {
                event.cancel = true;
                cancelRaid(sender);
                return;
            }
            const cavMatch = msg.match(/^[!/]cavalry(?:\s+(\d+))?$/);
            if (cavMatch) {
                event.cancel = true;
                spawnCavalryTest(sender, cavMatch[1] ? parseInt(cavMatch[1], 10) : 1);
                return;
            }
        } catch {}
    });
} catch {}

function cancelRaid(player) {
    if (!isEntityValid(player)) return;

    const name = player.name || player.getName?.() || "";
    const isAdminName = ALLOWED_ADMINS.includes(name);
    const isCreative = (typeof player.getGameMode === "function" && player.getGameMode() === GameMode.Creative);
    const hasAdminTag = player.hasTag?.("admin") || player.hasTag?.("op") || player.hasTag?.("udaw_admin");

    if (!isAdminName && !isCreative && !hasAdminTag) {
        announce(player, t("udaw.raid.cancel.noauth"));
        return;
    }

    if (!state.active) {
        announce(player, t("udaw.raid.cancel.none"));
        return;
    }

    announce(player, t("udaw.raid.cancel.success"));
    finishRaid(player);
}
