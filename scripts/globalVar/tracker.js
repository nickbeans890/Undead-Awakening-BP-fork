import { world, system } from "@minecraft/server";

/* Lista de los vivos de un tipo, apuntados al aparecer o al cargarse su zona y borrados
 * al desaparecer. Sale gratis mientras no haya ninguno: sin ella, cada script tenia que
 * pedirle al juego todas las entidades de las tres dimensiones varias veces por segundo. */

const DIMENSIONS = ["overworld", "nether", "the_end"];
const RESCAN = 600;       // red de seguridad, por si se escapa algun evento

/**
 * @param {string} type
 * @returns {Map<string, import("@minecraft/server").Entity>} id -> entidad
 */
export function trackType(type) {
    const members = new Map();
    const add = (entity) => { try { if (entity.typeId === type) members.set(entity.id, entity); } catch (_) {} };
    const scan = () => {
        for (const id of DIMENSIONS) {
            try { for (const entity of world.getDimension(id).getEntities({ type })) members.set(entity.id, entity); } catch (_) {}
        }
    };
    try {
        world.afterEvents.entitySpawn.subscribe((ev) => add(ev.entity));
        world.afterEvents.entityLoad.subscribe((ev) => add(ev.entity));
        world.afterEvents.entityRemove.subscribe((ev) => { members.delete(ev.removedEntityId); });
    } catch (error) {
        console.warn(`[event] Could not track ${type}: ${error}`);
    }
    system.run(scan);
    system.runInterval(scan, RESCAN);
    return members;
}
