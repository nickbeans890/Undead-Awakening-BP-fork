/* Paginas del diario, en orden. El titulo, el texto y la nota de cada una estan
 * en los .lang (udaw.journal.<id>.title / .text / .note) y el dibujo, en
 * textures/ui/journal/<picture ?? id>.png.
 *
 * Una pagina se descubre de una de estas formas:
 *   mob    ver o tener cerca a la criatura (la nota sale al vencer a una)
 *   near   estar a menos de `range` de una entidad de ese tipo
 *   item   tener el objeto encima
 *   when   una condicion sobre lo que ya se ha descubierto
 *   discover(player, id) desde otro script
 * `always` son las que estan escritas desde el principio.
 *
 * Los textos estan medidos: en la pagina caben unas 15 lineas de 20 letras. */

const mob = (id, ...types) => ({ id, mob: types.length ? types : [`udaw:${id}`] });
const ally = (id) => ({ ...mob(id), ally: true });
const item = (id, ...items) => ({ id, item: items });
const credit = (name, role) => ({ id: `c_${name}`, always: true, role });

export const SECTIONS = [
  { // Historia
    entries: [
      { id: "h_intro", always: true },
      { id: "h_war", when: (j) => j.has("pillager") || j.has("pillager_soldier") || j.has("pillager_officer") || j.has("pillager_cannon") || j.has("warship") },
      { id: "h_magic", when: (j) => j.has("evocatorzombie") || j.kills() >= 15 },
      { id: "h_inside", when: (j) => j.kills() >= 40 },
      { id: "h_letters", when: (j) => j.has("manor") },
      { id: "h_fallen", when: (j) => j.has("zombie_soldier") }
    ]
  },
  { // Lugares y sucesos
    entries: [
      { id: "manor", near: "udaw:manor", range: 40 },
      { id: "camp", near: "udaw:spawner2", range: 40 },
      { id: "glow" },
      { id: "fortress" },
      { id: "hollow", near: "udaw:scarecrow", range: 32 },
      { id: "mist" },
      { id: "battle" },
      { id: "watcher", near: "udaw:headless_watcher", range: 48 },
      { id: "ghost_ship", near: "udaw:ghost_ship", range: 60 },
      { id: "warship", near: "udaw:big_ship_hostile", range: 48 },
      { id: "raid" },
      { id: "caravan", near: "udaw:caravan", range: 32 },
      { id: "silence" },
      { id: "tide" }
    ]
  },
  { // Bestiario
    entries: [
      mob("zombiecomun", "udaw:zombiecomun", "minecraft:zombie"),
      mob("zombie_lance"), mob("zombieminer"), mob("zombiewc"), mob("zombie_shovel"), mob("zombierange"),
      mob("zombietnt"), mob("zombie_igniter"), mob("plzombie"), mob("zombie_cuirassier"), mob("pillagerzombie"),
      mob("vindicatorzombie"), mob("evocatorzombie"), mob("zombie_golem"), mob("zombie_ravager"), mob("zombie_soldier"), mob("zombie_viral"),
      mob("zombie_boarder"), mob("zombie_fisher"), mob("zombie_ballast"), mob("zombie_caulker"), mob("zombie_mine"),
      mob("zombie_ferryman"), mob("zombie_castaway"), mob("zombie_netter"),
      mob("headless_rider"), mob("pillager", "udaw:pillager", "udaw:pillager_crew"), mob("pillager_soldier"), mob("pillager_officer"), mob("pillager_cannon"), mob("marshal"),
      ally("musketeer"), ally("pikeman"), ally("swordman"), ally("plague_doctor")
    ]
  },
  { // Armas y equipo. Vale el nombre exacto o el principio, si acaba en *
    entries: [
      item("sable", "udaw:copper_sable", "udaw:iron_sable", "udaw:diamond_sable"),
      item("halberd", "udaw:halberd"),
      item("arcabuz", "udaw:arcabuz*"),
      item("bayonet", "udaw:arcabuz_bayonet*"),
      item("flintlock", "udaw:flintlock*"),
      item("hand_cannon", "udaw:hand_cannon*"),
      item("crossbow", "udaw:repeating_crossbow*"),
      item("kalthoff", "udaw:kalthoff*"),
      item("lorenzoni", "udaw:lorenzoni*"),
      item("armor", "udaw:heavy_copper*", "udaw:heavy_iron*", "udaw:heavy_diamond*"),
      item("oil_bottle", "udaw:oil_bottle*"),
      item("battle_horn", "udaw:battle_horn"),
      { ...item("cannon", "udaw:cannon_spawn_egg"), near: "udaw:cannon", range: 8 },
      { ...item("ship", "udaw:big_ship_spawn_egg"), near: "udaw:big_ship", range: 24 }
    ]
  },
  { // Consejos
    entries: [
      { id: "t_infection", always: true }, { id: "t_horde", always: true }, { id: "t_night", always: true },
      { id: "t_guns", always: true }, { id: "t_allies", always: true }
    ]
  },
  { // Creditos: siempre a la vista, no son paginas por descubrir
    credits: true,
    entries: [
      credit("team", "team"),
      credit("pingu", "models"), credit("aaymann", "models"), credit("spacemarine32", "builder"),
      credit("bobjt", "music"),
      credit("nick30004", "code"), credit("folkor", "code"), credit("clubex", "code"),
      credit("borox", "tester")
    ]
  }
];
