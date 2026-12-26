/* El diario: un libro con pantalla propia que se rellena solo.
 *
 * Es un formulario normal (@minecraft/server-ui) con el titulo UDAW_JOURNAL. El RP
 * (ui/server_form.json) lo reconoce por ese titulo y dibuja cada boton en su sitio
 * de la pagina, asi que el orden de los botones (SLOT) tiene que ser el mismo en
 * tools/generate-journal-ui.py.
 *
 * Cada jugador tiene su diario: lo descubierto se guarda en el, no en el objeto,
 * asi que perder el libro no borra nada.
 *
 * Para verlo entero: /scriptevent udaw:journal all  (reset para vaciarlo) */

import { world, system, ItemStack } from "@minecraft/server";
import { ActionFormData, FormCancelationReason, uiManager } from "@minecraft/server-ui";
import { t } from "./i18n.js";
import { SECTIONS } from "./journal_pages.js";
import { isMisty } from "./mist.js";
import { isSilent } from "./silence.js";
import { hearsBattle } from "./distant_battle.js";
import { resolveAttacker } from "./globalVar/zombies.js";

const ITEM = "udaw:journal";
const SAVE_KEY = "udaw:journal", GIVEN_KEY = "udaw:journal_given";
const SLOT = { tabs: 0, prev: 6, next: 7, title: 8, subtitle: 9, picture: 10, caption: 11, body: 12, note: 13, pageLeft: 14, pageRight: 15, rows: 16 };
const ROWS = 17;                        // 8 a la izquierda y 9 a la derecha
const LOOK_EVERY = 20, LOOK_RANGE = 24; // mirar a una criatura la apunta
const AREA_EVERY = 100;
const SAVE_EVERY = 200;

const ENTRIES = new Map();              // id -> { ...entry, section }
SECTIONS.forEach((s, section) => s.entries.forEach((e) => ENTRIES.set(e.id, Object.assign(e, { section }))));
const ALL = [...ENTRIES.values()];
const BY_MOB = new Map(ALL.flatMap((e) => (e.mob ?? []).map((type) => [type, e])));
const WITH_ITEM = ALL.filter((e) => e.item), PLACES = ALL.filter((e) => e.near), DERIVED = ALL.filter((e) => e.when);

const attempt = (fn) => { try { return fn(); } catch { return undefined; } };
const key = (id, part) => t(`udaw.journal.${id}.${part}`);
const matches = (pattern, id) => (pattern.endsWith("*") ? id.startsWith(pattern.slice(0, -1)) : id === pattern);

// ───────── Lo que sabe cada jugador ─────────

const journals = new Map();             // id del jugador -> Journal

class Journal {
  constructor(player) {
    const saved = attempt(() => JSON.parse(player.getDynamicProperty(SAVE_KEY) ?? "{}")) ?? {};
    this.found = saved.found ?? {};     // id -> vencidos
    this.read = new Set(saved.read ?? []);
    this.dirty = false;
    this.last = undefined;              // por donde iba abierto
  }
  has(id) { return ENTRIES.get(id)?.always === true || this.found[id] !== undefined; }
  count(id) { return this.found[id] ?? 0; }
  kills() { return ALL.reduce((sum, e) => sum + (e.mob && !e.ally ? this.count(e.id) : 0), 0); }
  save(player) {
    if (!this.dirty) return;
    this.dirty = false;
    attempt(() => player.setDynamicProperty(SAVE_KEY, JSON.stringify({ found: this.found, read: [...this.read] })));
  }
}

function journalOf(player) {
  let journal = journals.get(player.id);
  if (!journal) journals.set(player.id, journal = new Journal(player));
  return journal;
}

/** Apunta una pagina nueva en el diario del jugador. Si ya la tenia, no hace nada. */
export function discover(player, id, silent = false) {
  const journal = journalOf(player);
  if (!ENTRIES.has(id) || journal.has(id)) return false;
  journal.found[id] = 0;
  journal.dirty = true;
  if (!silent) {
    attempt(() => player.onScreenDisplay.setActionBar(t("udaw.journal.new_page", key(id, "title"))));
    attempt(() => player.playSound("item.book.page_turn", { volume: 0.7 }));
  }
  checkDerived(player, journal, silent);
  return true;
}

function checkDerived(player, journal, silent) {
  const next = DERIVED.find((e) => !journal.has(e.id) && e.when(journal));
  if (!next) return;
  // Un poco despues, para no pisar el aviso de la pagina que la ha traido
  if (silent) discover(player, next.id, true);
  else system.runTimeout(() => { if (player.isValid) discover(player, next.id); }, 70);
}

// ───────── Descubrir ─────────

function lookAhead(player) {
  for (const { entity } of player.getEntitiesFromViewDirection({ maxDistance: LOOK_RANGE })) {
    const entry = BY_MOB.get(entity.typeId);
    if (entry) return discover(player, entry.id);
  }
}

function checkArea(player, journal) {
  const { dimension, location } = player;
  for (const place of PLACES) {
    if (journal.has(place.id)) continue;
    if (dimension.getEntities({ type: place.near, location, maxDistance: place.range, closest: 1 }).length) return discover(player, place.id);
  }
  if (dimension.id !== "minecraft:overworld") return;
  if (!journal.has("silence") && isSilent()) return discover(player, "silence");
  if (!journal.has("mist") && isMisty()) return discover(player, "mist");
  if (!journal.has("battle") && hearsBattle(player)) discover(player, "battle");
}

function checkItem(player, typeId, silent) {
  if (!typeId?.startsWith("udaw:")) return;
  for (const entry of WITH_ITEM) if (entry.item.some((p) => matches(p, typeId))) discover(player, entry.id, silent);
}

system.runInterval(() => {
  const area = system.currentTick % AREA_EVERY < LOOK_EVERY, save = system.currentTick % SAVE_EVERY < LOOK_EVERY;
  for (const player of world.getAllPlayers()) {
    attempt(() => lookAhead(player));
    if (area) attempt(() => checkArea(player, journalOf(player)));
    if (save) journalOf(player).save(player);
  }
}, LOOK_EVERY);

try {
  world.afterEvents.entityDie.subscribe(({ deadEntity, damageSource }) => {
    const entry = attempt(() => BY_MOB.get(deadEntity.typeId));
    if (!entry) return;
    const player = attempt(() => resolveAttacker(damageSource));
    if (player?.typeId !== "minecraft:player" || !player.isValid) return;
    discover(player, entry.id);
    const journal = journalOf(player);
    journal.found[entry.id] = journal.count(entry.id) + 1;
    if (journal.count(entry.id) === 1) journal.read.delete(entry.id);    // hay una nota nueva que leer
    journal.dirty = true;
    checkDerived(player, journal);
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to world.entityDie: ${error}`);
}

try {
  world.afterEvents.playerInventoryItemChange.subscribe(({ player, itemStack }) => { if (itemStack) checkItem(player, itemStack.typeId); });
} catch (error) {
  console.warn(`[event] Could not subscribe to world.playerInventoryItemChange: ${error}`);
}

try {
  world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
    if (!initialSpawn) return;
    system.runTimeout(() => attempt(() => {
      if (!player.isValid) return;
      const bag = player.getComponent("minecraft:inventory").container;
      // Lo que ya llevaba encima de antes se apunta sin avisar una por una
      for (let i = 0; i < bag.size; i++) checkItem(player, bag.getItem(i)?.typeId, true);
      if (player.getDynamicProperty(GIVEN_KEY)) return;
      const left = bag.addItem(new ItemStack(ITEM));
      if (left) player.dimension.spawnItem(left, player.location);
      player.setDynamicProperty(GIVEN_KEY, true);
      player.sendMessage(t("udaw.journal.given"));
    }), 60);
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to world.playerSpawn: ${error}`);
}

try {
  world.beforeEvents.playerLeave.subscribe(({ player }) => {
    journals.get(player.id)?.save(player);
    journals.delete(player.id);
    reading.delete(player.id);
  });
} catch (error) {
  console.warn(`[event] Could not subscribe to world.playerLeave: ${error}`);
}

// ───────── Paginas ─────────
// Una vista es { section, spread } (indice) o { section, entry }.

/** Todas las paginas dobles que se pueden pasar con las flechas, en orden. */
export function viewsOf(journal) {
  return SECTIONS.flatMap(({ entries }, section) => [
    ...Array.from({ length: Math.ceil(entries.length / ROWS) }, (_, spread) => ({ section, spread })),
    ...entries.filter((e) => journal.has(e.id)).map((e) => ({ section, entry: e.id }))
  ]);
}

const same = (a, b) => a.section === b.section && a.spread === b.spread && a.entry === b.entry;

/** El contenido de cada hueco: [texto, imagen]. Los que faltan quedan vacios. */
export function compose(journal, view) {
  const slots = [], views = viewsOf(journal), at = views.findIndex((v) => same(v, view));
  const { entries } = SECTIONS[view.section];
  SECTIONS.forEach((_, i) => { slots[SLOT.tabs + i] = [t(`udaw.journal.tab_${i}`), `tab_${i}_${i === view.section ? "on" : "off"}`]; });
  if (at > 0) slots[SLOT.prev] = ["<"];
  if (at < views.length - 1) slots[SLOT.next] = [">"];
  slots[SLOT.pageLeft] = [`${at * 2 + 1}`];
  slots[SLOT.pageRight] = [`${at * 2 + 2}`];
  const targets = { [SLOT.prev]: views[at - 1], [SLOT.next]: views[at + 1] };
  SECTIONS.forEach((_, i) => { targets[SLOT.tabs + i] = { section: i, spread: 0 }; });

  if (view.entry === undefined) {
    slots[SLOT.title] = [t(`udaw.journal.tab_${view.section}`)];
    const known = entries.filter((e) => journal.has(e.id)).length;
    slots[SLOT.subtitle] = [SECTIONS[view.section].credits ? "Caracol Studios" : t("udaw.journal.pages", known, entries.length)];
    entries.slice(view.spread * ROWS, (view.spread + 1) * ROWS).forEach((e, i) => {
      if (!journal.has(e.id)) return void (slots[SLOT.rows + i] = ["§8???"]);
      const title = key(e.id, "title").rawtext[0];
      slots[SLOT.rows + i] = [e.role || journal.read.has(e.id) ? { rawtext: [title] } : { rawtext: [{ text: "§4* §r" }, title] }];
      targets[SLOT.rows + i] = { section: view.section, entry: e.id };
    });
    return { slots, targets };
  }

  const entry = ENTRIES.get(view.entry), count = journal.count(entry.id);
  slots[SLOT.title] = [key(entry.id, "title")];
  slots[SLOT.subtitle] = [t(`udaw.journal.tab_${view.section}`)];
  slots[SLOT.picture] = ["", entry.picture ?? entry.id];
  if (entry.mob) slots[SLOT.caption] = [entry.ally ? t("udaw.journal.ally") : t("udaw.journal.defeated", count)];
  if (entry.role) slots[SLOT.caption] = [t(`udaw.journal.role_${entry.role}`)];
  slots[SLOT.body] = [key(entry.id, "text")];
  slots[SLOT.note] = [entry.mob && !entry.ally && !count ? t("udaw.journal.undefeated") : key(entry.id, "note")];
  return { slots, targets };
}

const reading = new Map();              // id del jugador -> lectura en curso
const REOPEN_TICKS = 10;                // el mismo toque puede llegar dos veces
const TURN_TICKS = 2;                   // deja que la pantalla anterior termine de cerrarse

/** Abre el diario. Si habia otra lectura (abierta o colgada), la sustituye: usar el
 *  libro siempre lo abre, pase lo que pase con el formulario anterior. */
async function open(player) {
  const before = reading.get(player.id);
  if (before && system.currentTick - before.since < REOPEN_TICKS) return;
  const mine = { since: system.currentTick };
  reading.set(player.id, mine);
  const current = () => player.isValid && reading.get(player.id) === mine;
  try {
    if (before) {
      attempt(() => uiManager.closeAllForms(player));
      await system.waitTicks(TURN_TICKS);
    }
    const journal = journalOf(player);
    let view = journal.last ?? { section: 0, entry: "h_intro" }, busy = 0;
    while (view && current()) {
      if (view.entry && !journal.read.has(view.entry)) { journal.read.add(view.entry); journal.dirty = true; }
      const { slots, targets } = compose(journal, view);
      const form = new ActionFormData().title("UDAW_JOURNAL");
      for (let i = 0; i < SLOT.rows + ROWS; i++) {
        const [text, picture] = slots[i] ?? [""];
        if (picture) form.button(text, `textures/ui/journal/${picture}`);
        else form.button(text);
      }
      const { canceled, cancelationReason, selection } = await form.show(player);
      if (!current()) return;
      if (canceled) {
        if (cancelationReason !== FormCancelationReason.UserBusy || busy++ >= 5) return;
        await system.waitTicks(4);
        continue;
      }
      busy = 0;
      journal.last = view = targets[selection] ?? view;
      await system.waitTicks(TURN_TICKS);
    }
  } catch (error) {
    console.warn(`[journal] ${error}`);
    journalOf(player).last = undefined;  // que una pagina rota no deje el libro sin abrir
  } finally {
    if (reading.get(player.id) === mine) reading.delete(player.id);
  }
}

try {
  world.afterEvents.itemUse.subscribe(({ source, itemStack }) => { if (itemStack?.typeId === ITEM) open(source); });
} catch (error) {
  console.warn(`[event] Could not subscribe to world.itemUse: ${error}`);
}

try {
  system.afterEvents.scriptEventReceive.subscribe(({ id, message, sourceEntity }) => {
    if (id !== "udaw:journal" || sourceEntity?.typeId !== "minecraft:player") return;
    const journal = journalOf(sourceEntity);
    if (message.trim() === "reset") { journal.found = {}; journal.read.clear(); }
    if (message.trim() === "all") for (const e of ALL) journal.found[e.id] ??= e.mob && !e.ally ? 1 : 0;
    journal.last = undefined;
    journal.dirty = true;
    journal.save(sourceEntity);
  }, { namespaces: ["udaw"] });
} catch (error) {
  console.warn(`[event] Could not subscribe to system.scriptEventReceive: ${error}`);
}
