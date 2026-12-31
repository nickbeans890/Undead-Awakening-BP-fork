import { world, system } from "@minecraft/server";
import { t } from "./i18n.js";
import { isZombie, resolveAttacker } from "./globalVar/zombies.js";
import { playerDied } from "./entities/viral.js";

// ══════════════════════════════════════════════════════════════════════
//  INFECCIÓN
//
//  Reglas:
//    · TODOS los zombis infectan el 100 % de las veces (antes la mitad).
//    · Cada golpe da puntos según el tipo de zombi (el más peligroso da más).
//    · Romper bloques quita 1 punto con un 20 % de probabilidad. Ni poner
//      bloques ni agacharse penalizan: esas reglas se eliminaron.
//    · La infección sube sola con el tiempo, más rápido de noche, en el
//      Nether y con zombis cerca.
//    · Se puede salir de la infección comiendo (ver handleFood).
// ══════════════════════════════════════════════════════════════════════

const map = new Map();
function getInf(p){
    if(map.has(p.id)) return map.get(p.id);
    let value=0;
    try{ value=Math.max(0,Math.min(100,Number(p.getDynamicProperty("udaw:infection"))||0)); }catch(_){ }
    map.set(p.id,value);
    return value;
}
// Protocolo UI: canal title oculto "UDAW_INF_<0-100>". Event-driven, sin loops.
// La RP lo captura en hud_screen.json y oculta el title vanilla solo si coincide.
function infProtocol(value){
    return "UDAW_INF_"+value;
}
function pushInfUI(p,v){
    // stay largo: el binding #hud_title_text_string conserva el valor sin reenvios ni loops.
    // Se reenvia en cada cambio de infeccion y al aparecer (playerSpawn).
    try{ p.onScreenDisplay.setTitle(infProtocol(v), {fadeInDuration:5, stayDuration:72000, fadeOutDuration:5, subtitle:""}); }
    catch(e){ console.warn("[infection] pushInfUI FAIL "+v+" :: "+e); }
}
function setInf(p,v){
    const c=Math.max(0,Math.min(100,v|0));
    map.set(p.id,c);
    try{ p.setDynamicProperty("udaw:infection", c); }catch(_){}
    updateDebuffs(p,c);
    pushInfUI(p,c);
    notifyTierChange(p,c);
    return c;
}

try {
    world.afterEvents.playerSpawn.subscribe(ev=>{
        system.run(()=>{
            const player=ev.player;
            setInf(player,getInf(player));
        });
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to world.playerSpawn: ${error}`);
}

try {
    world.afterEvents.entityDie.subscribe(ev=>{
        const player=ev.deadEntity;
        if(!player || player.typeId!=="minecraft:player") return;
        playerDied(player,getInf(player));      // con mas del 40 %, su cuerpo se levanta
        setInf(player,0);
        periodicAcc.delete(player.id);
    });
} catch (error) {
    console.warn(`[event] Could not subscribe to world.entityDie: ${error}`);
}

// Escala de infeccion en 7 tramos. Los efectos se recalculan cada vez que
// cambia el valor, asi que al curarse (comida) el jugador se queda solo con
// los efectos que le tocan por su nivel actual: la infeccion nunca es una
// sentencia, se puede salir de ella comiendo.
//   0-20   limpio
//   21-40  lentitud I
//   41-60  lentitud I + debilidad I
//   61-80  lentitud II + debilidad I + fatiga minera I
//   81-90  lentitud II + debilidad II + fatiga minera I + hambre II + nausea
//   91-99  lentitud III + debilidad II + fatiga minera II + hambre III + nausea + ceguera
//   100    todo lo anterior + wither (el Abismo te reclama; se corta comiendo)
const INFECTION_TIERS = [
    { min: 0,   effects: [] },
    { min: 21,  effects: [["slowness",0]] },
    { min: 41,  effects: [["slowness",0],["weakness",0]] },
    { min: 61,  effects: [["slowness",1],["weakness",0],["mining_fatigue",0]] },
    { min: 81,  effects: [["slowness",1],["weakness",1],["mining_fatigue",0],["hunger",1],["nausea",0]] },
    { min: 91,  effects: [["slowness",2],["weakness",1],["mining_fatigue",1],["hunger",2],["nausea",0],["blindness",0]] },
    { min: 100, effects: [["slowness",2],["weakness",1],["mining_fatigue",1],["hunger",2],["nausea",0],["blindness",0],["wither",0]] }
];
const INFECTION_EFFECTS = ["slowness","weakness","nausea","wither","mining_fatigue","hunger","blindness"];
const INFECTION_DUR = 1000000;

// 0 = sano, 6 = tramo final. Cuanto mas alto, peor.
function infectionTier(lvl){
    let tier = 0;
    for(let i=0;i<INFECTION_TIERS.length;i++){
        if(lvl>=INFECTION_TIERS[i].min) tier=i;
    }
    return tier;
}

// Aviso sonoro al cambiar de tramo: un solo sonido, sin mensajes en el chat,
// para que el jugador note que la infeccion le ha cambiado el cuerpo.
const tierMap = new Map();
function notifyTierChange(p, v){
    const tier = infectionTier(v);
    const prev = tierMap.get(p.id);
    tierMap.set(p.id, tier);
    if(prev === undefined || prev === tier) return;
    try{
        if(tier > prev){
            p.dimension.playSound("minecraft:entity.wither.ambient", p.location, {volume:0.35, pitch:1.6});
        }else{
            p.dimension.playSound("minecraft:item.honey_bottle.drink", p.location, {volume:0.45, pitch:1.0});
        }
    }catch(_){}
}

function updateDebuffs(player, lvl){
    try{
        for(const id of INFECTION_EFFECTS){
            try{ player.removeEffect(id); }catch(_){}
        }
        const tier = INFECTION_TIERS[infectionTier(lvl)];
        for(const [id, amplifier] of tier.effects){
            try{ player.addEffect(id, INFECTION_DUR, {amplifier:amplifier, showParticles:false}); }catch(_){}
        }
        // Overlay JSON UI en RP: captura el protocolo UDAW_INF_<n> del title (sin actionbar, sin loops)
    }catch(e){ console.warn("[infection] debuff fail "+e); }
}
function bar(v){
    const f=Math.round(v/10);
    return t("udaw.infection.bar", "I".repeat(f)+"-".repeat(10-f), v);
}

// ══════════════════════════════════════════════════════════════════════
//  QUIÉN INFECTA Y CUÁNTO
// ══════════════════════════════════════════════════════════════════════

// Los zombis infecciosos viven en el catalogo compartido
// (scripts/globalVar/zombies.js): los 15 del pack + los dos de vanilla.

// Puntos por golpe: golpear a lo mas peligroso vale mas.
// El comun y los de su categoria (minero, pala, wc, igniter, fisher,
// boarder, tnt y los vanilla) dan 3; los mas especializados dan 4; el
// coracero, el mas peligroso, da 5.
const HIT_POINTS = new Map([
    ["udaw:zombie_cuirassier", 5],   // coracero
    ["udaw:zombie_golem", 5],        // golem
    ["udaw:zombie_ravager", 5],      // ravager
    ["udaw:zombie_soldier", 4],      // tropa caida
    ["udaw:zombie_viral", 4],        // cuerpo de un jugador
    ["udaw:zombierange", 4],         // arquero
    ["udaw:zombie_lance", 4],        // lanza
    ["udaw:plzombie", 4],            // plaga
    ["udaw:pillagerzombie", 4],      // pillager
    ["udaw:vindicatorzombie", 4],    // vindicador
    ["udaw:evocatorzombie", 4]       // evocador
]);
const DEFAULT_HIT_POINTS = 3;        // comun, minero, pala, wc, igniter, fisher, boarder, tnt, vanilla

function isInfectious(entity){
    return isZombie(entity);
}

function hitPoints(entity){
    return HIT_POINTS.get(entity.typeId) ?? DEFAULT_HIT_POINTS;
}

// Registro de trazas: como maximo una linea cada 10 ticks por jugador, para
// no llenar el content log en una horda.
const lastLog = new Map();
function traceInfection(player, zid, nxt){
    const now = system.currentTick;
    const last = lastLog.get(player.id) ?? -999;
    if(now - last < 10) return;
    lastLog.set(player.id, now);
    console.warn("[infection] "+player.name+" "+zid+" -> "+nxt);
}

/** Cura de fuera de la comida (el medico). */
export function treatInfection(player, points){
    if(getInf(player)>0) setInf(player, getInf(player) - points);
}

function addInf(player, points){
    if(!player || !points) return getInf(player);
    const nxt = setInf(player, getInf(player) + points);
    return nxt;
}

// ══════════════════════════════════════════════════════════════════════
//  GOLPES
// ══════════════════════════════════════════════════════════════════════

// melee fiable
try{
    world.afterEvents.entityHitEntity.subscribe(ev=>{
        const hit=ev.hitEntity, dam=ev.damagingEntity;
        if(!hit || hit.typeId!=="minecraft:player") return;
        if(!dam) return;
        if(!isInfectious(dam)) return;
        const nxt=addInf(hit, hitPoints(dam));
        traceInfection(hit, dam.typeId, nxt);
    });
    console.warn("[infection] hitEntity ok");
}catch(e){ console.warn("[infection] hitEntity fail "+e); }

// daño general + proyectiles + explosiones
try{
    world.afterEvents.entityHurt.subscribe(ev=>{
        const hurt=ev.hurtEntity;
        if(!hurt || hurt.typeId!=="minecraft:player") return;
        const cause=ev.damageSource?.cause;
        // el melee ya se cuenta en entityHitEntity: aqui solo lo demas
        if(cause==="entityAttack") return;
        const attacker=resolveAttacker(ev.damageSource);
        if(!attacker || !isInfectious(attacker)) return;
        const nxt=addInf(hurt, hitPoints(attacker));
        traceInfection(hurt, attacker.typeId, nxt);
    });
    console.warn("[infection] hurt ok");
}catch(e){ console.warn("[infection] hurt fail "+e); }

// ══════════════════════════════════════════════════════════════════════
//  INFECCIÓN PERIÓDICA (sube sola con el tiempo)
// ══════════════════════════════════════════════════════════════════════

// El temporizador corre cada 20 ticks (1 s) y cada jugador lleva su propio
// acumulador: el ritmo se ajusta al acelerante que toque en ese momento.
const PERIODIC_TICKS = 20;
const BASE_PERIOD = 1200;      // +1 cada 60 s (base, Overworld de dia)
const FAST_PERIOD = 600;       // +1 cada 30 s (de noche o en el Nether)
const CLOSE_PERIOD = 400;      // +1 cada 20 s (con un zombi a <= 12 bloques)
const CLOSE_RADIUS = 12;
const NIGHT_START = 13000;
const NIGHT_END = 23000;
const periodicAcc = new Map();

function dayTime(){
    try{ return world.getTimeOfDay(); }catch(_){ return -1; }
}
function isNight(){
    const t=dayTime();
    return t>=NIGHT_START && t<NIGHT_END;
}
function isSurvivalLike(player){
    let mode;
    try{ mode=player.getGameMode(); }catch(_){ return true; }
    if(mode===undefined || mode===null) return true;
    const m=String(mode).toLowerCase();
    return m==="survival" || m==="adventure";
}
function isDead(player){
    try{
        const health=player.getComponent("minecraft:health");
        if(health && typeof health.currentValue==="number") return health.currentValue<=0;
    }catch(_){}
    return false;
}
function zombieCloseTo(player){
    try{
        const near=player.dimension.getEntities({
            families:["zombie"],
            location:player.location,
            maxDistance:CLOSE_RADIUS
        });
        for(const e of near){
            try{ if(e.isValid && isInfectious(e)) return true; }catch(_){}
        }
    }catch(_){}
    return false;
}

function updatePeriodicInfection(){
    let players;
    try{ players=world.getAllPlayers(); }catch(_){ return; }
    if(!players || players.length===0) return;
    for(const player of players){
        try{
            if(!player.isValid) continue;
            if(!isSurvivalLike(player)) continue;
            if(isDead(player)) continue;
            const cur=getInf(player);
            if(cur>=100) continue;

            let period=BASE_PERIOD;
            // De noche o en el Nether: el doble de rapido.
            if(isNight() || player.dimension.id==="minecraft:nether") period=Math.min(period,FAST_PERIOD);
            // Con un zombi cerca: el triple de rapido.
            if(zombieCloseTo(player)) period=Math.min(period,CLOSE_PERIOD);

            let acc=(periodicAcc.get(player.id) ?? 0) + PERIODIC_TICKS;
            while(acc>=period){
                acc-=period;
                const nxt=addInf(player,1);
                if(nxt>=100) console.warn("[infection] "+player.name+" infeccion completa por tiempo");
            }
            periodicAcc.set(player.id,acc);
        }catch(_){}
    }
}
system.runInterval(updatePeriodicInfection, PERIODIC_TICKS);

// ══════════════════════════════════════════════════════════════════════
//  CURAS (el jugador puede salir de la infeccion comiendo)
// ══════════════════════════════════════════════════════════════════════

function handleFood(p,id){
    let d=0;
    if(id==="minecraft:golden_apple"||id==="minecraft:enchanted_golden_apple") d=-15;
    else if(id==="minecraft:golden_carrot") d=-20;
    else if(id==="minecraft:rotten_flesh") d=5;
    else d=-3;
    const before=getInf(p);
    const nxt=setInf(p,before+d);
    // Sonido de cura (Resource Pack: udaw.zombie.remedy): solo cuando la
    // infeccion baja de verdad, no cuando el jugador ya estaba limpio.
    if(d<0 && before>0){
        try{ p.dimension.playSound("udaw.zombie.remedy", p.location, {volume:0.9, pitch:1.0}); }catch(_){}
    }
    console.warn("[infection] food "+id+" "+d+" -> "+nxt);
}
try{
    world.afterEvents.itemCompleteUse.subscribe(ev=>{
        try{
            const p=ev.source;
            if(!p || p.typeId!=="minecraft:player") return;
            const id=ev.itemStack?.typeId;
            if(!id) return;
            // específicos primero
            if(id==="minecraft:golden_apple"||id==="minecraft:enchanted_golden_apple"){ handleFood(p,id); return; }
            if(id==="minecraft:golden_carrot"){ handleFood(p,id); return; }
            if(id==="minecraft:rotten_flesh"){ handleFood(p,id); return; }
            // genérico: lista + componente
            const foods=new Set(["minecraft:apple","minecraft:bread","minecraft:cooked_beef","minecraft:cooked_chicken","minecraft:cooked_porkchop","minecraft:cooked_mutton","minecraft:cooked_rabbit","minecraft:baked_potato","minecraft:cookie","minecraft:melon_slice","minecraft:beetroot","minecraft:beetroot_soup","minecraft:mushroom_stew","minecraft:rabbit_stew","minecraft:pumpkin_pie","minecraft:potato","minecraft:carrot","minecraft:sweet_berries","minecraft:glow_berries","minecraft:dried_kelp","minecraft:chorus_fruit","minecraft:honey_bottle","minecraft:carrot","minecraft:potato","minecraft:beetroot"]);
            let isFood=foods.has(id);
            if(!isFood){
                try{ if(ev.itemStack.getComponent("minecraft:food")!==undefined) isFood=true; }catch(_){}
            }
            if(isFood) handleFood(p,id);
        }catch(e){ console.warn("[infection] food handler err "+e); }
    });
    console.warn("[infection] food ok");
}catch(e){ console.warn("[infection] food fail "+e); }

    // Romper bloques: solo 1 punto y con un 20 % de probabilidad.
    // Poner bloques y agacharse ya NO penalizan (reglas eliminadas).
    try{
        world.afterEvents.playerBreakBlock.subscribe(ev=>{
            const p=ev.player;
            if(!p || Math.random()>=0.2) return;
            const nxt=setInf(p,getInf(p)-1);
            console.warn("[infection] break -1 -> "+nxt);
        });
        console.warn("[infection] break ok");
    }catch(e){ console.warn("[infection] break fail "+e); }

try{
    system.afterEvents.scriptEventReceive.subscribe(ev=>{
        // Pruebas: /scriptevent udaw:infection 60
        if(ev.id==="udaw:infection" && ev.sourceEntity?.typeId==="minecraft:player" && ev.message!=="") setInf(ev.sourceEntity,Number(ev.message)||0);
        if(ev.id==="udaw:get_infection"){
            const p=ev.sourceEntity;
            if(p) try{
                p.sendMessage(bar(getInf(p)));
                // DEBUG biseccion: title VISIBLE (sin prefijo protocolo). Si aparece,
                // el canal BP->title funciona y el problema esta en la captura UI.
                p.onScreenDisplay.setTitle(t("udaw.infection.debug_title", getInf(p)), {fadeInDuration:10, stayDuration:40, fadeOutDuration:10});
            }catch(_){}
        }
    });
    console.warn("[infection] scriptEvent ok");
}catch(e){ console.warn("[infection] scriptEvent fail "+e); }

console.warn("[infection] ready entityHurt");
