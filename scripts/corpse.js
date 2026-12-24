// Cadaveres con ragdoll simulado.
//
// El zombi NO muere de forma "normal": al morir (minecraft:on_death en el
// Behavior Pack) se transforma en su entidad cadaver
// (minecraft:transformation), que aparece en el mismo sitio, con la misma
// orientacion y con el mismo impulso. Al sustituir la entidad durante la
// fase de "dying" se cancelan la caida vanilla de 90 grados y el humo de la
// muerte, pero la muerte es real: el loot y la experiencia los sigue
// dando el motor, sin ningun cambio.
//
// El cadaver usa la fisica NATIVA del motor (minecraft:physics con colision
// y gravedad, igual que los cubos de azufre): el motor integra el impulso,
// frena solo, choca con las paredes y se puede empujar.
//
// Este script solo hace cuatro cosas:
//
//   1. Cachea los datos de la muerte (velocidad, direccion, orientacion)
//      cuando el zombi muere, para pasarlos al cadaver cuando aparece.
//   2. Al aparecer el cadaver, le da el impulso de la muerte y escribe las
//      entity properties que el Resource Pack lee con q.property(...):
//        udaw:corpse_push_yaw   hacia donde lo empuja el golpe (yaw del mundo)
//        udaw:corpse_push       fuerza del golpe (0..1)
//        udaw:corpse_seed       semilla aleatoria (1..999), 0 = sin asignar
//        udaw:corpse_flap       velocidad actual normalizada (0..1)
//      Con eso el cliente SIMULA la caida en Molang (ver
//      tools/generate-ragdoll.mjs en el Resource Pack): no hay animaciones
//      pre hechas ni coste de servidor por hueso.
//   3. Gira lentamente el cadaver mientras desliza y lo frena al llegar.
//   4. Si la transformacion no llegara a aplicarse (por si el motor
//      rechazara el componente), crea el cadaver a mano tras unas decimas.
//
// El cadaver se autodestruye a los 15 segundos via minecraft:timer (no depende
// de que el script siga vivo). Limite de 16 cadaveres vivos para que una
// oleada no llene el mundo de cuerpos.
//
// El cadaver sale siempre con un impulso: si el zombi murria con velocidad
// (el empujon del arma) se respeta su direccion, y si el motor ya la ha
// reiniciado a 0 se usa el impulso base hacia atras (como un zombi que
// recibe un disparo de frente).

import { world, system } from "@minecraft/server";
import { resolveAttacker } from "./globalVar/zombies.js";

const CORPSE_MAP = new Map([
    ["udaw:zombiecomun", "udaw:corpse_zombiecomun"],
    ["udaw:zombie_cuirassier", "udaw:corpse_zombie_cuirassier"],
    ["udaw:zombierange", "udaw:corpse_zombierange"],
    ["udaw:zombieminer", "udaw:corpse_zombieminer"],
    ["udaw:zombie_lance", "udaw:corpse_zombie_lance"],
    ["udaw:zombie_igniter", "udaw:corpse_zombie_igniter"],
    ["udaw:zombie_shovel", "udaw:corpse_zombie_shovel"],
    ["udaw:zombiewc", "udaw:corpse_zombiewc"],
    ["udaw:zombie_fisher", "udaw:corpse_zombie_fisher"],
    ["udaw:zombie_boarder", "udaw:corpse_zombie_boarder"],
    ["udaw:zombie_ballast", "udaw:corpse_zombie_ballast"],
    ["udaw:zombie_caulker", "udaw:corpse_zombie_caulker"],
    ["udaw:zombie_lantern", "udaw:corpse_zombie_lantern"],
    ["udaw:plzombie", "udaw:corpse_plzombie"],
    ["udaw:pillagerzombie", "udaw:corpse_pillagerzombie"],
    ["udaw:vindicatorzombie", "udaw:corpse_vindicatorzombie"],
    ["udaw:evocatorzombie", "udaw:corpse_evocatorzombie"],
    ["udaw:zombietnt", "udaw:corpse_zombietnt"],
]);
// Zombis cuyo cuerpo no es el normal de su tipo (sin piernas, tumbado, sin
// barril): id del zombi -> cadaver. Lo apunta el script de cada zombi y tiene
// que coincidir con la transformacion que elige su JSON.
export const corpseLook = new Map();
const CORPSE_IDS = new Set([
    ...CORPSE_MAP.values(),
    "udaw:corpse_zombiecomun_legless",
    "udaw:corpse_zombiecomun_lying",
    "udaw:corpse_zombietnt_unarmed",
]);

// Entidades auxiliares que mueren a proposito y no son cadaveres: los
// donantes de XP (mueren un tick despues de crearlos para que el motor
// suelte sus orbes de experiencia). La mina revienta: no deja cuerpo.
const IGNORED_DEATHS = new Set(["udaw:xp_donor", "udaw:xp_donor_big", "udaw:zombie_mine"]);

const MAX_CORPSES = 16;
const GROUND_SCAN = 8;
// Ticks que se espera a que aparezca el cadaver antes de crearlo a mano.
// tiene que ser mayor que el tiempo que tarda la transformacion, para que
// no se creen dos cadaveres del mismo zombi.
const FALLBACK_TICKS = 15;
// Cada cuanto se repasa el mundo en busca de cadaveres que el script no
// haya visto (por si el motor no dispara entitySpawn al transformar).
//
// ANTES: se recorria TODA la dimension cada 5 ticks, y una vez por cada
// tipo de cadaver pendiente: en una oleada de 15 zombis eso eran hasta 30
// barridos completos de la dimension por segundo.
// AHORA: una busqueda espacial (radio corto) alrededor de cada muerte
// pendiente, y cada 10 ticks.
const RESCAN_TICKS = 10;
const RESCAN_RADIUS = 4;

// --- fisicas del cadaver -------------------------------------------------
// Duracion del deslizamiento (30 ticks = 1.5 s).
const SLIDE_TICKS = 30;
// Rozamiento por tick: la velocidad se multiplica por este valor cada tick.
const SLIDE_DAMPING = 0.82;
// Velocidad maxima del cadaver en bloques por tick (limite de seguridad).
const MAX_SLIDE_SPEED = 0.8;
// Impulso base del cadaver: sale disparado SIEMPRE, aunque el zombi
// morriera parado (el motor reinicia su velocidad al entrar en "dying", asi
// que no se puede depender solo del empujon del arma). 0.35 bloques/tick
// son ~7 bloques/s: reacciona de inmediato y recorre casi 2 bloques antes
// de frenarse.
const BASE_IMPULSE = 0.35;
// Velocidad a la que el "flap" (la inclinacion del torso y el arrastre de
// las extremidades) llega a 1. Con 0.3 un empujon normal ya da la respuesta
// completa; con 0.6 los conservatism se quedaban en la mitad.
const FLAP_REFERENCE = 0.3;
// Giro lento mientras desliza, en grados por tick.
const SPIN_MIN_DEG = 1.5;
const SPIN_MAX_DEG = 4.5;
// Impulso cuando la muerte es por explosion.
const EXPLOSION_IMPULSE = 0.7;
// Por debajo de esta velocidad no hay empujon real que conservar.
const MIN_PUSH_SPEED = 0.02;
// Por debajo de esta altura el cadaver cae al vacio y se elimina.
const VOID_Y = -64;

const PROP_FLAP = "udaw:corpse_flap";
const PROP_PUSH_YAW = "udaw:corpse_push_yaw";
const PROP_PUSH = "udaw:corpse_push";
const PROP_SEED = "udaw:corpse_seed";
const MAX_SEED = 999;

// Un cadaver vive 15 s (300 ticks): pasado este tiempo se olvida su id.
const KNOWN_TICKS = 400;
// Cadaveres ya preparados: id -> tick. Sin esto, el repaso del mundo volvia a
// preparar cadaveres quietos que estuvieran cerca de una muerte nueva.
const knownCorpses = new Map();

// Cadaveres con fisicas activas: entity -> { ticks, spin, vx, vz, ... }.
const activeCorpses = new Map();
// Muertes esperando a que su cadaver aparezca (lo crea la transformacion).
const pendingDeaths = [];

// DIAGNOSTICO: una traza por tipo de zombi en el content log, para saber
// que ids mueren y cuales no entran en la lista de cadaveres. Se puede quitar
// cuando el ragdoll este validado.
const reportedTypes = new Set();

function trace(typeId, message) {
    if (reportedTypes.has(typeId)) return;
    reportedTypes.add(typeId);
    console.warn(`[corpse] ${typeId}: ${message}`);
}

// DIAGNOSTICO: tres muestras de velocidad por cadaver (ticks 1, 5 y 15) para
// ver en el content log si el corpse se desliza, si cae o si se queda
// clavado en el sitio.
const movementSamples = new Map();

function sampleMovement(corpse, state) {
    if (state.ticks !== 1 && state.ticks !== 5 && state.ticks !== 15) return;
    const typeId = corpse.typeId;
    const count = movementSamples.get(typeId) ?? 0;
    if (count >= 3) return;
    movementSamples.set(typeId, count + 1);
    let speed = 0;
    let vertical = 0;
    let height = 0;
    try {
        const velocity = corpse.getVelocity();
        speed = Math.hypot(velocity.x, velocity.z);
        vertical = velocity.y;
        height = corpse.location.y;
    } catch {
        // sin datos de velocidad
    }
    console.warn(
        `[corpse] ${typeId}: tick ${state.ticks} vel ${speed.toFixed(3)} vy ${vertical.toFixed(3)} alt ${height.toFixed(2)}`
    );
}

function setProperty(entity, id, value) {
    try {
        entity.setProperty(id, value);
    } catch {
        // la entity puede haberse invalidado entre tick y tick
    }
}

function purgeInvalidCorpses() {
    for (const corpse of activeCorpses.keys()) {
        if (!corpse.isValid) activeCorpses.delete(corpse);
    }
}

// El cadaver tiene gravedad, asi que cae solo hasta el suelo. Este barrido
// solo se usa en el caso de reserva (cuando el cadaver se crea a mano).
function groundLocation(dimension, location) {
    try {
        const x = Math.floor(location.x);
        const z = Math.floor(location.z);
        for (let dy = 0; dy <= GROUND_SCAN; dy++) {
            const y = Math.floor(location.y) - dy;
            const block = dimension.getBlock({ x, y, z });
            if (block && !block.isAir) {
                return { x: location.x, y: y + 1.05, z: location.z };
            }
        }
    } catch {
        // sin lectura de bloques, se usa la posicion de muerte
    }
    return location;
}

function stopCorpse(corpse) {
    // Solo se frena la velocidad HORIZONTAL. clearVelocity() borraria tambien
    // la vertical y el cadaver se quedaria flotando en el aire en vez de
    // caer al suelo.
    try {
        const velocity = corpse.getVelocity();
        corpse.applyImpulse({
            x: -velocity.x,
            y: 0,
            z: -velocity.z,
        });
    } catch {
        // sin velocidad no hay nada que parar
    }
    setProperty(corpse, PROP_FLAP, 0);
}

// Busca la muerte pendiente que corresponde a este cadaver: la mas cercana
// y reciente. La consume (la marca como ya usada).
function matchPendingDeath(corpse) {
    let location;
    try {
        location = corpse.location;
    } catch {
        return null;
    }
    let best = null;
    let bestDistance = Infinity;
    for (const death of pendingDeaths) {
        if (death.corpseId !== corpse.typeId) continue;
        const distance = Math.hypot(death.x - location.x, death.z - location.z);
        if (distance > 3) continue;
        if (distance < bestDistance) {
            bestDistance = distance;
            best = death;
        }
    }
    if (best) {
        const index = pendingDeaths.indexOf(best);
        if (index !== -1) pendingDeaths.splice(index, 1);
    }
    return best;
}

// Prepara un cadaver recien creado: lo mete en la lista de cadaveres con
// fisicas y le da el impulso de la muerte (si se sabe de que muerte viene).
function setupCorpse(corpse, death) {
    if (!corpse || !corpse.isValid) return;
    if (knownCorpses.has(corpse.id)) return;
    const now = system.currentTick;
    for (const [id, tick] of knownCorpses) {
        if (now - tick > KNOWN_TICKS) knownCorpses.delete(id);
    }
    knownCorpses.set(corpse.id, now);

    purgeInvalidCorpses();
    if (activeCorpses.size >= MAX_CORPSES) {
        trace(corpse.typeId, "se omite por limite de cadaveres vivos");
        try {
            corpse.remove();
        } catch {
            // si no se puede quitar, se autodestruye solo a los 5 s
        }
        return;
    }

    // Lo normal es que la muerte ya este registrada: cuanto antes llegue el
    // empujon al cliente, antes empieza a caer el cuerpo.
    death = death ?? matchPendingDeath(corpse);

    let location;
    try {
        location = corpse.location;
    } catch {
        location = { x: 0, y: 0, z: 0 };
    }

    let yaw = 0;
    try {
        yaw = corpse.getRotation().y;
    } catch {
        yaw = 0;
    }

    activeCorpses.set(corpse, {
        ticks: 0,
        spin: Math.random() < 0.5 ? -1 : 1,
        // Velocidad horizontal que se quiere mantener durante el
        // deslizamiento. Si se deja a 0, el bucle frena el cadaver en el
        // primer tick (por eso se guarda aqui la velocidad de la muerte).
        vx: death ? death.vx : 0,
        vz: death ? death.vz : 0,
        setup: !death,
        stuckTicks: 0,
        lastX: location.x,
        lastZ: location.z,
        // La orientacion se lleva aqui para no tener que leerla del motor en
        // cada tick: el giro del cadaver es acumulativo.
        yaw: death ? death.yaw : yaw,
    });

    if (death) {
        applyDeathImpulse(corpse, death, activeCorpses.get(corpse));
    }
}

// Le dice al cliente como cae el cuerpo. La semilla va la ULTIMA y una sola
// vez: es la senal de que la direccion y la fuerza ya son las buenas.
function startRagdoll(corpse, pushYaw, push) {
    setProperty(corpse, PROP_PUSH_YAW, wrapDegrees(pushYaw));
    setProperty(corpse, PROP_PUSH, push);
    setProperty(corpse, PROP_SEED, 1 + Math.floor(Math.random() * MAX_SEED));
}

function wrapDegrees(angle) {
    return angle - 360 * Math.round(angle / 360);
}

// Le da al cadaver el impulso de la muerte y conserva la orientacion del
// zombi. El motor integra ese impulso con su fisica nativa.
function applyDeathImpulse(corpse, death, state) {
    try {
        corpse.setRotation({ x: 0, y: death.yaw });
    } catch {
        // orientacion opcional
    }
    try {
        const velocity = corpse.getVelocity();
        corpse.applyImpulse({
            x: death.vx - velocity.x,
            y: 0,
            z: death.vz - velocity.z,
        });
    } catch {
        // sin velocidad, el cadaver se queda donde cayo
    }
    if (state) {
        state.vx = death.vx;
        state.vz = death.vz;
        state.yaw = death.yaw;
    }
    const speed = Math.hypot(death.vx, death.vz);
    startRagdoll(
        corpse,
        (Math.atan2(-death.vx, death.vz) * 180) / Math.PI,
        Math.min(1, Math.max(0, (speed - BASE_IMPULSE) / (MAX_SLIDE_SPEED - BASE_IMPULSE)))
    );
    trace(
        corpse.typeId,
        `cadaver creado empuje ${speed.toFixed(2)} (muerte vel ${(death.pushSpeed ?? 0).toFixed(2)})`
    );
}

// Bucle de fisicas: rozamiento, giro lento y escritura de las properties
// que lee la animacion.
//
// El cadaver tiene componente de fisica, asi que el motor es el que integra
// el movimiento (rozamiento del suelo, colisiones, gravedad). El script solo
// mantiene la velocidad deseada y vigila que el cadaver no se quede
// empujando contra una pared sin avanzar.
function updateCorpses() {
    for (const [corpse, state] of activeCorpses) {
        if (!corpse.isValid) {
            activeCorpses.delete(corpse);
            continue;
        }

        let location;
        try {
            location = corpse.location;
        } catch {
            activeCorpses.delete(corpse);
            continue;
        }

        state.ticks++;

        // En el vacio no hay cadaver que levantar.
        if (location.y < VOID_Y) {
            try {
                corpse.remove();
            } catch {
                // si no se puede quitar, se autodestruye solo a los 5 s
            }
            activeCorpses.delete(corpse);
            continue;
        }

        // Primer tick: si aun no se sabe de que muerte viene este cadaver
        // (el motor ha creado el cadaver antes de que llegara el evento de
        // muerte), se busca ahora.
        if (state.setup) {
            const death = matchPendingDeath(corpse);
            if (death) {
                applyDeathImpulse(corpse, death, state);
                state.setup = false;
            } else if (state.ticks > 3) {
                state.setup = false;
                startRagdoll(corpse, state.yaw + 180, 0);
                trace(corpse.typeId, "cadaver creado sin impulso");
            }
        }

        // Rozamiento: la velocidad se va apagando sola.
        state.vx *= SLIDE_DAMPING;
        state.vz *= SLIDE_DAMPING;
        const desired = Math.hypot(state.vx, state.vz);

        // Todavia se busca su muerte: aun no hay nada que frenar.
        if (state.setup) continue;

        if (state.ticks > SLIDE_TICKS || desired < 0.01) {
            stopCorpse(corpse);
            activeCorpses.delete(corpse);
            continue;
        }

        // Se mantiene la velocidad deseada para que el rozamiento del suelo
        // no pare el cadaver en seco. Las colisiones las sigue mandando el
        // motor: si choca, no avanza (mas abajo se detecta y se frena).
        try {
            const velocity = corpse.getVelocity();
            corpse.applyImpulse({
                x: state.vx - velocity.x,
                y: 0,
                z: state.vz - velocity.z,
            });
        } catch {
            // sin velocidad, el cadaver se queda donde esta
        }

        sampleMovement(corpse, state);

        // Si el cadaver no se mueve (choque con una pared, con otro cadaver
        // o con un bloque) se frena en el sitio.
        const moved = Math.hypot(
            location.x - state.lastX,
            location.z - state.lastZ
        );
        if (moved < 0.002 && desired > 0.02 && state.ticks > 2) {
            state.stuckTicks++;
            if (state.stuckTicks >= 3) {
                stopCorpse(corpse);
                activeCorpses.delete(corpse);
                continue;
            }
        } else {
            state.stuckTicks = 0;
        }
        state.lastX = location.x;
        state.lastZ = location.z;

        // Giro lento mientras desliza: el cliente lo nota (body_y_rotation) y
        // las extremidades se quedan atras por inercia.
        const ratio = Math.min(1, desired / FLAP_REFERENCE);
        const spin = state.spin * (SPIN_MIN_DEG + (SPIN_MAX_DEG - SPIN_MIN_DEG) * ratio);
        state.yaw += spin;
        try {
            corpse.setRotation({ x: 0, y: state.yaw });
        } catch {
            // orientacion opcional
        }

        setProperty(corpse, PROP_FLAP, ratio);
    }
}

// Vector horizontal unitario desde quien causo la muerte hacia el zombi, o
// null si no hay nadie detras del dano.
function directionFromAttacker(dead, damageSource) {
    try {
        const attacker = resolveAttacker(damageSource);
        if (!attacker || attacker.id === dead.id) return null;
        const dx = dead.location.x - attacker.location.x;
        const dz = dead.location.z - attacker.location.z;
        const distance = Math.hypot(dx, dz);
        if (distance < 0.05) return null;
        return { x: dx / distance, z: dz / distance };
    } catch {
        return null;
    }
}

// Envejece las muertes pendientes. Si la transformacion no llego a
// aplicarse (el motor la rechazo), el cadaver se crea a mano para que el
// ragdoll no se pierda.
function agePendingDeaths() {
    for (let i = pendingDeaths.length - 1; i >= 0; i--) {
        const death = pendingDeaths[i];
        death.age++;
        if (death.age < FALLBACK_TICKS) continue;
        pendingDeaths.splice(i, 1);
        try {
            const dimension = world.getDimension(death.dimensionId);
            // OJO: la muerte guarda la posicion en x/y/z sueltos, no en un
            // objeto "location" (por eso el cadaver de reserva nunca se
            // creaba: se pasaba undefined al spawn).
            const location = groundLocation(dimension, { x: death.x, y: death.y, z: death.z });
            const corpse = dimension.spawnEntity(death.corpseId, location);
            setupCorpse(corpse, death);
            trace(death.corpseId, "transformacion no aplicada: cadaver creado a mano");
        } catch (error) {
            console.warn("[corpse] no se pudo crear el cadaver de reserva:", error);
        }
    }
}

// Repasa el mundo en busca de cadaveres que el script no tenga fichados (por
// si el motor no dispara entitySpawn cuando transforma una entidad). Solo
// mira las dimensiones donde hay alguna muerte pendiente y solo busca los
// tipos de cadaver que hay pendientes (no los 15 del mapa).
//
// La busqueda es ESPACIAL: alrededor del punto de la muerte, no en toda la
// dimension. El cadaver aparece en el sitio donde cayo el zombi, asi que no
// hace falta mas radio.
function rescanCorpses() {
    if (pendingDeaths.length === 0) return;
    for (let i = pendingDeaths.length - 1; i >= 0; i--) {
        const death = pendingDeaths[i];
        let dimension;
        try {
            dimension = world.getDimension(death.dimensionId);
        } catch {
            continue;
        }
        let entities;
        try {
            entities = dimension.getEntities({
                type: death.corpseId,
                location: { x: death.x, y: death.y, z: death.z },
                maxDistance: RESCAN_RADIUS
            });
        } catch {
            continue;
        }
        if (!entities) continue;
        for (const corpse of entities) {
            setupCorpse(corpse, null);
        }
    }
}

try {
    world.afterEvents.entityDie.subscribe((event) => {
        try {
            const dead = event.deadEntity;
            if (!dead || !dead.isValid) return;
            if (IGNORED_DEATHS.has(dead.typeId)) return;
            const corpseId = corpseLook.get(dead.id) ?? CORPSE_MAP.get(dead.typeId);
            if (!corpseId) {
                // DIAGNOSTICO: avisa de los zombis que mueren sin estar en
                // la lista de cadaveres, para saber que ids hay que cubrir.
                if (dead.typeId.startsWith("udaw:") || dead.typeId === "minecraft:zombie") {
                    trace(dead.typeId, "muere pero no esta en la lista de cadaveres");
                }
                return;
            }

            // Velocidad del zombi al morir: incluye el empujon del arma.
            // OJO: al entrar en estado "dying" el motor suele reiniciar esta
            // velocidad a 0, asi que no se puede depender solo de ella.
            let pushX = 0;
            let pushZ = 0;
            try {
                const velocity = dead.getVelocity();
                pushX = velocity.x;
                pushZ = velocity.z;
            } catch {
                // sin velocidad, el cadaver sale con el impulso base
            }
            const pushSpeed = Math.hypot(pushX, pushZ);

            // Orientacion que tenia el zombi al morir.
            let yaw = 0;
            try {
                yaw = dead.getRotation().y;
            } catch {
                // sin rotacion disponible, el cadaver queda orientado al norte
            }
            const radians = (yaw * Math.PI) / 180;
            // Vector "hacia delante" del zombi (yaw 0 = mirando al sur, +Z).
            const forwardX = -Math.sin(radians);
            const forwardZ = Math.cos(radians);

            // Impulso con el que sale el cadaver.
            //
            // - Si hay empujon real, manda su direccion y su magnitud, pero
            //   nunca menos que el impulso base: asi el corpse siempre
            //   reacciona de forma noticeable.
            // - Si no hay empujon (el motor lo reinicio al morir), el cadaver
            //   sale en direccion contraria a quien lo mato: un golpe por la
            //   espalda lo tira de bruces y uno lateral, de lado.
            // - Si no lo mato nadie (caida, fuego...), cae hacia atras.
            let vx;
            let vz;
            if (pushSpeed > MIN_PUSH_SPEED) {
                const magnitude = Math.min(
                    Math.max(pushSpeed, BASE_IMPULSE),
                    MAX_SLIDE_SPEED
                );
                vx = (pushX / pushSpeed) * magnitude;
                vz = (pushZ / pushSpeed) * magnitude;
            } else {
                const away = directionFromAttacker(dead, event.damageSource);
                const cause = event.damageSource?.cause;
                const impulse =
                    cause === "entityExplosion" || cause === "blockExplosion"
                        ? EXPLOSION_IMPULSE
                        : BASE_IMPULSE;
                vx = (away ? away.x : -forwardX) * impulse;
                vz = (away ? away.z : -forwardZ) * impulse;
            }

            let location;
            try {
                location = dead.location;
            } catch {
                location = { x: 0, y: 0, z: 0 };
            }

            // El cadaver lo crea la transformacion del zombi (un tick
            // despues). Se guardan los datos para darselos cuando aparezca.
            pendingDeaths.push({
                corpseId,
                vx,
                vz,
                yaw,
                pushSpeed,
                x: location.x,
                y: location.y,
                z: location.z,
                dimensionId: dead.dimension.id,
                age: 0,
            });
        } catch (error) {
            console.warn("[corpse] error al registrar la muerte:", error);
        }
    });
} catch (error) {
    console.warn("[corpse] no se pudo suscribir a entityDie:", error);
}

try {
    world.afterEvents.entitySpawn.subscribe((event) => {
        try {
            const entity = event.entity;
            if (!entity || !entity.isValid) return;
            if (!CORPSE_IDS.has(entity.typeId)) return;
            setupCorpse(entity, null);
        } catch (error) {
            console.warn("[corpse] error al preparar el cadaver:", error);
        }
    });
} catch (error) {
    console.warn("[corpse] no se pudo suscribir a entitySpawn:", error);
}

system.runInterval(updateCorpses, 1);
system.runInterval(agePendingDeaths, 1);
system.runInterval(rescanCorpses, RESCAN_TICKS);

try {
    world.afterEvents.entityRemove.subscribe((event) => {
        corpseLook.delete(event.removedEntityId);
    });
} catch (error) {
    console.warn("[corpse] no se pudo suscribir a entityRemove:", error);
}
