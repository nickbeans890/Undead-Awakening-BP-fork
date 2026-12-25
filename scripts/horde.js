// ══════════════════════════════════════════════════════════════════════
//  MENTE COLECTIVA DE LA HORDA
//
//  ANTES NO FUNCIONABA, y se sabe por que:
//
//  · El script asignaba el blanco con "entity.target = jugador". Esa
//    propiedad NO existe en la API 2.4.0 (@minecraft/server 2.4.0:
//    Entity no declara ningun "target"), asi que la asignacion solo
//    creaba un campo JS inerte: el motor nunca recibia el objetivo y
//    la horda no alarmaba a nadie.
//  · Las 15 entidades tenian "reselect_targets": false, de modo que cada
//    zombi se quedaba clavado en el primer objetivo que se cruzaba (el
//    aldeano del pueblo) y solo una parte de la manada se daba la vuelta.
//
//  AHORA SON DOS CAPAS QUE SI FUNCIONAN:
//
//  1. LA IA NATIVA (en el JSON de cada zombi)
//     · minecraft:behavior.nearest_attackable_target con prioridad 0 y un
//       UNICO componente: las familias van ordenadas en el array, jugador
//       el primero (radio 64), y despues ilagers, aldeanos, golems de nieve
//       y hierro y brujas (radio 32). El orden es lo que decide, igual que
//       en el zombi vanilla: si hay un jugador en rango, el zombi va a por
//       el aunque tenga un aldeano al lado.
//       OJO: esto NO puede vivir en un component group. Un grupo SOBRESCRIBE
//       el componente base, asi que el grupo udaw:hunt_mobs (aldeanos con
//       prioridad 2) estaba anulando el "prioriza jugador": el unico
//       objetivo que quedaba era hurt_by_target (prioridad 1), y por eso
//       los zombis solo atacaban a quien les habias golpeado primero.
//     · minecraft:behavior.hurt_by_target con prioridad 1 para replicar.
//
//  2. EL SCRIPT (lo que se ve y se siente)
//     · LA OLA: un golpe enciende una alerta que se expande 64 bloques en
//       bandas de 8 (4 s de viaje). Cada zombi que la ola alcanza se gira
//       hacia el jugador y gana prisa (speed I): la manada entera se vuelve
//       a la vez y viene de lejos.
//     · EL DIRECTOR: cada 0,5 s se busca el jugador mas amenazado (el que
//       tiene mas zombis encima) y se marca como FOCO. Los zombis de su
//       entorno se orientan hacia el, asi que la horda se
//       reagrupa alrededor de el en vez de repartirse.
//
//  Coste: cero hasta que hay combate. Las consultas son siempre espaciales
//  (location + maxDistance), nunca globales, y las escrituras tienen un
//  presupuesto por tick para que una horda grande no congele un frame.
//
//  Este script NO pisa la logica propia de los zombis especiales (coracero,
//  minero, zombi TNT): solo los alerta y los orienta.
// ══════════════════════════════════════════════════════════════════════

import { world, system } from "@minecraft/server";
import { ZOMBIE_FAMILY, isZombie, resolveAttacker } from "./globalVar/zombies.js";

// ─── Tablas ───────────────────────────────────────────────────────────────
// La onda: 8 bloques cada 0,5 s hasta 64 (8 bandas, 4 s de viaje).
const WAVE_RADIUS = 64;
const WAVE_STEP = 8;
const WAVE_TICK = 10;
const WAVE_LIFE_TICKS = 160;     // margen de vida de la onda
const MAX_WAVES = 8;             // olas simultaneas como maximo
const WAVE_SEED_COOLDOWN = 20;   // ticks entre ondas del mismo jugador
const ZOMBIE_MARK_CD = 20;       // ticks sin volver a marcar al mismo zombi

// El director: 2 Hz, radio de busqueda y reparto.
const FOCUS_TICKS = 10;
const FOCUS_RADIUS = 64;
const FOCUS_BUDGET = 48;         // zombis marcados por ciclo como maximo

// Presupuesto global de escrituras por tick (ondas + director).
const TICK_BUDGET = 48;

// Prisa de la horda alertada: speed I durante 10 s desde el ultimo golpe.
// Solo la da la ola: si la diera tambien el director, la tendrian siempre.
// OJO: el efecto que acelera el movimiento es "speed" ("haste" solo acelera
// la mineria y el ataque; las mobs no se ven afectadas por el).
const SPEED_TICKS = 200;
const SPEED_AMPLIFIER = 0;

// ─── Estado ───────────────────────────────────────────────────────────────
const waves = [];                // { dimId, origin, target, radius, born }
const lastSeed = new Map();      // playerId -> tick de la ultima onda
const lastMark = new Map();      // entityId -> tick del ultimo marcado
let waveCounter = 0;
let focusCursor = 0;
let budgetTick = -1;
let tickBudget = TICK_BUDGET;

function isAlive(entity) {
    try {
        return entity != null && entity.isValid;
    } catch (_) {
        return false;
    }
}

// Presupuesto por tick: las olas y el director comparten el mismo bote.
function takeBudget(amount) {
    const tick = system.currentTick;
    if (tick !== budgetTick) {
        budgetTick = tick;
        tickBudget = TICK_BUDGET;
    }
    if (tickBudget < amount) return false;
    tickBudget -= amount;
    return true;
}

// Marca a un zombi como parte de la horda: se gira hacia el jugador y
// acquires prisa. Devuelve true si lo ha marcado (y no estaba marcado
// hace muy poco).
//
// OJO: el objetivo de IA NO se puede poner desde el script (no hay
// Entity.target en la API 2.4.0). El blanco lo pone el motor con los
// behaviours del JSON; aqui solo se prepara el terreno: orientacion y
// velocidad. Por eso el radio de la IA (64) y el de la ola (64) son el
// mismo numero: lo que la ola alcanza, la IA lo persigue.
function markZombie(zombie, player, now, rush = false) {
    try {
        if (!isAlive(zombie) || !isAlive(player)) return false;
        // El que se hace el muerto no se gira ni se delata
        if (zombie.typeId === "udaw:zombiecomun" && zombie.getProperty("udaw:kind") === 2) return false;
        const last = lastMark.get(zombie.id);
        if (!rush && last !== undefined && now - last < ZOMBIE_MARK_CD) return false;
        const loc = player.location;
        try {
            zombie.lookAt({ x: loc.x, y: loc.y, z: loc.z });
        } catch (_) {
            // sin giro: el zombi sigue su camino
        }
        if (rush) try {
            zombie.addEffect("speed", SPEED_TICKS, {
                amplifier: SPEED_AMPLIFIER,
                showParticles: false,
            });
        } catch (_) {
            // sin efecto: el zombi igualmente va hacia el jugador
        }
        lastMark.set(zombie.id, now);
        return true;
    } catch (_) {
        return false;
    }
}

// ─── Capa 1: la onda expansiva ───────────────────────────────────────────

// Enciende una onda desde un punto, con un jugador como objetivo.
function seedWave(player, origin) {
    try {
        if (!isAlive(player)) return;
        const now = system.currentTick;
        const last = lastSeed.get(player.id);
        if (last !== undefined && now - last < WAVE_SEED_COOLDOWN) return;
        lastSeed.set(player.id, now);
        if (waves.length >= MAX_WAVES) waves.shift();
        waves.push({
            id: ++waveCounter,
            dimId: player.dimension.id,
            origin: { x: origin.x, y: origin.y, z: origin.z },
            target: player,
            radius: 0,
            born: now,
        });
    } catch (_) {}
}

// La onda crece una banda por paso. Cada banda hace UNA consulta espacial
// (solo el anillo nuevo), no una consulta por tick.
function processWaves() {
    if (waves.length === 0) return;
    const now = system.currentTick;
    for (let i = waves.length - 1; i >= 0; i--) {
        const wave = waves[i];
        if (now - wave.born > WAVE_LIFE_TICKS) {
            waves.splice(i, 1);
            continue;
        }
        if (!isAlive(wave.target)) {
            waves.splice(i, 1);
            continue;
        }
        const nextRadius = wave.radius + WAVE_STEP;
        if (nextRadius > WAVE_RADIUS) {
            waves.splice(i, 1);
            continue;
        }
        const minDistance = wave.radius;
        wave.radius = nextRadius;

        let dimension;
        try {
            dimension = world.getDimension(wave.dimId);
        } catch (_) {
            waves.splice(i, 1);
            continue;
        }

        let found;
        try {
            const query = {
                families: [ZOMBIE_FAMILY],
                location: wave.origin,
                maxDistance: nextRadius,
            };
            // La primera banda coge todo lo que hay dentro; las siguientes
            // solo el anillo nuevo (sin repetir lo ya alertado).
            if (minDistance > 0) query.minDistance = minDistance;
            found = dimension.getEntities(query);
        } catch (_) {
            continue;
        }
        if (!found || found.length === 0) continue;

        for (const zombie of found) {
            if (!takeBudget(1)) break;
            try {
                if (!isAlive(zombie) || !isZombie(zombie)) continue;
                markZombie(zombie, wave.target, now, true);
            } catch (_) {}
        }
    }
}

// ─── Capa 2: el director y el foco ───────────────────────────────────────

function updateFocus() {
    let players;
    try {
        players = world.getAllPlayers();
    } catch (_) {
        return;
    }
    if (!players || players.length === 0) return;

    // Una consulta espacial por jugador: que zombis hay a su alrededor.
    const perPlayer = new Map();
    for (const player of players) {
        try {
            if (!isAlive(player)) continue;
            const list = player.dimension.getEntities({
                families: [ZOMBIE_FAMILY],
                location: player.location,
                maxDistance: FOCUS_RADIUS,
            });
            if (!list || list.length === 0) continue;
            const zombies = [];
            for (const zombie of list) {
                if (isAlive(zombie) && isZombie(zombie)) zombies.push(zombie);
            }
            if (zombies.length > 0) perPlayer.set(player.id, { player, zombies });
        } catch (_) {}
    }
    if (perPlayer.size === 0) return;

    // FOCO: el jugador mas amenazado, el que tiene mas zombis encima. Si
    // nadie tiene zombis cerca, la horda no tiene a donde ir.
    let focusEntry = null;
    let best = 0;
    for (const entry of perPlayer.values()) {
        if (entry.zombies.length > best) {
            best = entry.zombies.length;
            focusEntry = entry;
        }
    }
    if (!focusEntry || best <= 0) return;

    // Reparto round-robin: se empieza por un punto distinto cada ciclo para
    // que no se marquen siempre los mismos zombis.
    const now = system.currentTick;
    const zombies = focusEntry.zombies;
    const offset = focusCursor % zombies.length;
    const ordered = zombies.slice(offset).concat(zombies.slice(0, offset));

    let marked = 0;
    for (const zombie of ordered) {
        if (marked >= FOCUS_BUDGET) break;
        if (!takeBudget(1)) break;
        if (markZombie(zombie, focusEntry.player, now)) marked++;
    }
    focusCursor = (focusCursor + marked + 1) % Math.max(1, zombies.length);
}

// Limpieza periodica de los mapas de estado (evita que crezcan sin control).
function cleanupState() {
    const now = system.currentTick;
    for (const [id, tick] of lastMark) {
        if (now - tick > ZOMBIE_MARK_CD * 8) lastMark.delete(id);
    }
    for (const [id, tick] of lastSeed) {
        if (now - tick > WAVE_LIFE_TICKS * 8) lastSeed.delete(id);
    }
}

// ─── Disparadores ─────────────────────────────────────────────────────────

// Un zombi golpea a un jugador, o un jugador golpea a un zombi: la horda
// se entera y la alerta se propaga como una onda.
try {
    world.afterEvents.entityHurt.subscribe((event) => {
        try {
            const hurt = event.hurtEntity;
            if (!isAlive(hurt)) return;
            const attacker = resolveAttacker(event.damageSource);
            if (!attacker) return;
            if (hurt.typeId === "minecraft:player" && isZombie(attacker)) {
                seedWave(hurt, hurt.location);
                return;
            }
            if (isZombie(hurt) && attacker.typeId === "minecraft:player") {
                seedWave(attacker, hurt.location);
            }
        } catch (_) {}
    });
    console.warn("[horde] entityHurt ok");
} catch (error) {
    console.warn(`[event] Could not subscribe to world.entityHurt: ${error}`);
}

// Melee: el golpe cuerpo a cuerpo tambien avisa a la horda (el entityHurt
// puede no dispararse si el golpe no hace dano). El cooldown por jugador
// evita que se enciendan dos olas por el mismo golpe.
try {
    world.afterEvents.entityHitEntity.subscribe((event) => {
        try {
            const hit = event.hitEntity;
            const attacker = event.damagingEntity;
            if (!isAlive(hit) || hit.typeId !== "minecraft:player") return;
            if (!attacker || !isZombie(attacker)) return;
            seedWave(hit, hit.location);
        } catch (_) {}
    });
    console.warn("[horde] entityHitEntity ok");
} catch (error) {
    console.warn(`[event] Could not subscribe to world.entityHitEntity: ${error}`);
}

// Limpieza de zombies que mueren.
try {
    world.afterEvents.entityDie.subscribe((event) => {
        const id = event.deadEntity?.id;
        if (id !== undefined) {
            lastMark.delete(id);
            for (let i = waves.length - 1; i >= 0; i--) {
                if (waves[i].target?.id === id) waves.splice(i, 1);
            }
        }
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to world.entityDie: ${error}`);
}

system.runInterval(processWaves, WAVE_TICK);
system.runInterval(updateFocus, FOCUS_TICKS);
system.runInterval(cleanupState, 200);

console.warn("[horde] listo: ondas de 64 bloques + foco de horda sobre los jugadores");
