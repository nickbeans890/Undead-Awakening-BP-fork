#!/usr/bin/env python3
"""Construye la fortaleza de los saqueadores (structures/udaw/fortress_*.mcstructure).

Uso: python3 tools/build-fortress.py [celdas.json]      (desde la raiz del behavior pack)

Coordenadas: x hacia el este, z hacia el sur (la puerta), y = 0 a ras de suelo.
Se guarda en 9 piezas porque entera no cabria en una sola. Las coloca
scripts/entities/fortress.js, que antes allana el terreno: en las piezas no hay
aire, lo que no se construye se deja como este.
Escribe tambien scripts/entities/fortress_data.js: piezas, puestos y bloques que
hay que unir a sus vecinos. Los puestos se comprueban aqui (suelo y sitio libre).
"""
import importlib.util, json, math, os, random, sys

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("manor", os.path.join(HERE, "build-manor.py"))
manor = importlib.util.module_from_spec(spec); spec.loader.exec_module(manor)
ROOT, S_, L_, C_, I_, B_ = manor.ROOT, manor.S_, manor.L_, manor.C_, manor.I_, manor.B_
rnd = random.Random(1571); r = rnd.random

W, D = 46, 54                                           # mitad de la planta (hasta la cara de fuera de los muros)
H, H2 = 10, 14                                          # adarve de la muralla y de la segunda
KX, KZ0, KZ1 = 17, -47, -15                             # castillo
FLOORS = [-1, 9, 18, 27, 37]                            # forjados del castillo; el ultimo es la azotea
VX, VZ = 0, -31                                         # vortice

f = manor.Piece((-56, -1, -61), (56, 58, 63))
AIR = "air"
SOLID_AIR = set()                                       # huecos abiertos a proposito

def put(x, y, z, n, **s): f.put(x, y, z, n, **s)
def rm(x, y, z): f.cells.pop((x, y, z), None); f.tiles.pop((x, y, z), None)
def fill(x0, x1, y0, y1, z0, z1, n, **s): f.fill(x0, x1, y0, y1, z0, z1, n, **s)
def clear(x0, x1, y0, y1, z0, z1):
    for x in range(x0, x1 + 1):
        for y in range(y0, y1 + 1):
            for z in range(z0, z1 + 1): rm(x, y, z)
def get(x, y, z): return f.cells.get((x, y, z), (AIR,))[0]
def log(x, y, z, axis="y"): put(x, y, z, "dark_oak_log", pillar_axis=axis)
def hay(x, y, z): put(x, y, z, "hay_block", deprecated=0, pillar_axis="y")
def barrel(x, y, z): put(x, y, z, "barrel", facing_direction=1, open_bit=False)
def lantern(x, y, z, hanging=False): put(x, y, z, "lantern", hanging=hanging)
def slab(x, y, z, n, top=False): put(x, y, z, n, **{"minecraft:vertical_half": "top" if top else "bottom"})
def stair(x, y, z, up, kind="spruce_stairs", flip=False): manor.stair(f, x, y, z, up, kind, flip)
def chest(x, y, z, facing, table): manor.box(f, x, y, z, facing, table)
def banner(x, y, z, facing=3):
    put(x, y, z, "wall_banner", facing_direction=facing)
    f.tiles[x, y, z] = {"id": (S_, "Banner"), "Base": (I_, 15), "Type": (I_, 1)}    # el estandarte de los saqueadores
def bed(x, y, z):                                       # la cabecera hacia -z
    for dz, head in ((0, True), (1, False)):
        put(x, y, z + dz, "bed", direction=2, head_piece_bit=head, occupied_bit=False)
        f.tiles[x, y, z + dz] = {"id": (S_, "Bed"), "color": (B_, 14 if x % 2 else 7)}

def wall(x, y, z):
    a = r()
    if y < 2: return "cobblestone" if a < .6 else "mossy_cobblestone"
    return "cracked_stone_bricks" if a < .16 else "mossy_stone_bricks" if a < .16 + max(0, .18 - y * .02) else "cobblestone" if a < .4 else "stone_bricks"

def keep(x, y, z):                                      # cuanto mas arriba, mas lo ha cambiado la magia
    t, a = (y - 20) / 22, r()
    if a < max(0, t) * .95: return "crying_obsidian" if r() < .12 else "polished_blackstone_bricks" if r() < .55 else "chiseled_polished_blackstone"
    return "deepslate_bricks" if a > .45 else "cracked_deepslate_bricks" if a > .35 else "polished_deepslate"

# ───────── Suelo ─────────
for x in range(-W + 1, W):
    for z in range(-D + 1, D):
        a = r(); path = abs(x) <= 2 + (r() < .4) and z > -14
        put(x, -1, z, "gravel" if path and a < .75 else "coarse_dirt" if a < .42 else "gravel" if a < .5 else "grass_block")
for z in range(D, 64):
    for x in range(-3, 4):
        if r() < .8 - abs(x) * .12: put(x, -1, z, "gravel")

# ───────── Muralla ─────────
def tower(cx, cz, R, h, floors, roof=True):
    """Torre cuadrada con las esquinas cortadas, maciza hasta el primer piso."""
    low = floors[0]
    for x in range(cx - R, cx + R + 1):
        for z in range(cz - R, cz + R + 1):
            dx, dz = abs(x - cx), abs(z - cz)
            if dx == R and dz == R: continue
            edge = dx == R or dz == R or (dx == R - 1 and dz == R - 1)
            clear(x, x, 0, h + 1, z, z)
            for y in range(h):
                if edge or y < low: put(x, y, z, wall(x, y, z) if edge else "cobblestone")
            for y in [*floors, h]: put(x, y, z, wall(x, y, z) if edge else "dark_oak_planks")
    for x in range(cx - R - 1, cx + R + 2):
        for z in range(cz - R - 1, cz + R + 2):
            dx, dz = abs(x - cx), abs(z - cz)
            if max(dx, dz) == R + 1 and not (dx >= R and dz >= R):
                put(x, h, z, wall(x, h, z)); put(x, h + 1, z, wall(x, h + 1, z))
                if (x + z) % 2: put(x, h + 2, z, wall(x, h + 2, z))
    for y in range(4, h - 1, 5):
        for sx, sz in ((R, 0), (-R, 0), (0, R), (0, -R)):
            if y > low: rm(cx + sx, y + 1, cz + sz); rm(cx + sx, y + 2, cz + sz)
    if roof:
        for sx in (-1, 1):
            for sz in (-1, 1):
                for y in range(h + 1, h + 6): log(cx + sx * (R - 1), y, cz + sz * (R - 1))
        for i in range(R + 2):
            q = R + 1 - i
            for x in range(cx - q, cx + q + 1):
                for z in range(cz - q, cz + q + 1):
                    if max(abs(x - cx), abs(z - cz)) == q: put(x, h + 6 + i, z, "spruce_planks" if r() < .12 else "dark_oak_planks")
        put(cx, h + 6 + R + 1 - 0, cz, "dark_oak_planks")
        for y in range(h + 6, h + 6 + R + 1): put(cx, y, cz, "dark_oak_fence")
        lantern(cx, h + 5, cz, True)

def ladder(x, y0, y1, z, facing):
    for y in range(y0, y1 + 1): put(x, y, z, "ladder", facing_direction=facing)

def curtain(x0, x1, z0, z1, h, ax, out):
    fill(x0, x1, 0, h - 1, z0, z1, wall)
    for x in range(x0, x1 + 1):
        for z in range(z0, z1 + 1):
            if (z if ax == "x" else x) != out: continue
            i = x if ax == "x" else z
            put(x, h, z, wall(x, h, z))
            if i % 3: put(x, h + 1, z, wall(x, h + 1, z))
    for i in range(x0 if ax == "x" else z0, (x1 if ax == "x" else z1) + 1):
        if i % 8 == 4:                                  # contrafuertes
            o = out + (1 if out > 0 or h == H2 and ax == "x" else -1)
            for y in range(h - 2): put(*((i, y, o) if ax == "x" else (o, y, i)), "cobblestone")

curtain(-W, W, D - 3, D, H, "x", D); curtain(-W, W, -D, -D + 3, H, "x", -D)
curtain(W - 3, W, -D, D, H, "z", W); curtain(-W, -W + 3, -D, D, H, "z", -W)
for sx in (-1, 1):
    for z in (-D + 1, 0, D - 1):
        cx = sx * (W - 1); tower(cx, z, 5, 15, [H - 1])
        for s in (-1, 1):                               # el adarve atraviesa las torres
            if abs(z + s * 5) < D - 5: clear(min(cx, cx - sx * 2), max(cx, cx - sx * 2), H, H + 2, z + s * 5, z + s * 5)
        if z: clear(cx - sx * 5, cx - sx * 5, H, H + 2, *sorted((z, z - (2 if z > 0 else -2))))
        ladder(cx + sx * 2, H, 15, z + 4, 2); lantern(cx - sx * 3, H, z)
# Puerta: dos torres, el cuerpo del centro y el rastrillo a medio subir
for x in (-8, 8):
    tower(x, D - 1, 4, 17, [H - 1, 13]); s = 1 if x > 0 else -1
    clear(x + s * 4, x + s * 4, H, H + 2, D - 3, D - 1)
    ladder(x + s * 2, H, 17, D - 1 + 3, 2); lantern(x - s * 2, H, D - 3)
fill(-4, 4, 0, 13, D - 4, D, wall); clear(-2, 2, 0, 6, D - 4, D); clear(-3, 3, 0, 5, D - 4, D)
for x in range(-3, 4):
    for y in range(4, 6): put(x, y, D - 1, "iron_bars")
for x in range(-3, 4):
    put(x, 14, D + 1, wall(x, 14, D)); put(x, 13, D + 1, wall(x, 13, D))
    if x % 2: put(x, 15, D + 1, wall(x, 15, D))
    for z in range(D - 4, D + 1): clear(x, x, 14, 16, z, z)
for x in (-4, 4): clear(x, x, 14, 15, D - 3, D - 1)
for x in (-2, 0, 2): banner(x, 11, D + 1)
for x in (-8, 8): banner(x, 9, D + 4)
def steps(x0, z0, dx, dz, n, up, width):                # escalera pegada al muro, maciza por debajo
    for i in range(n):
        for w in range(width):
            x, z = x0 + dx * i + (0 if dx else w), z0 + dz * i + (0 if dz else w)
            clear(x, x, 0, i + 3, z, z)
            for y in range(i): put(x, y, z, "cobblestone")
            stair(x, i, z, up, "stone_brick_stairs")
for s in (-1, 1): steps(s * 16, D - 5, s, 0, H, "e" if s > 0 else "w", 2)
for i in range(-52, 53, 2):                             # estacas
    if abs(i) > 6:
        for y in range(2 + (r() < .5)): put(i, y, D + 7, "stripped_dark_oak_log", pillar_axis="y")
for z in range(-D, D + 6, 2):
    for s in (-1, 1):
        for y in range(2 + (r() < .5)): put(s * (W + 8), y, z, "stripped_dark_oak_log", pillar_axis="y")

# ───────── Campamentos ─────────
def tent(cx, cz, wool, inside):
    for i in range(4):
        for s in (-1, 1):
            for j in range(-3, 4): put(cx + j, i, cz + s * (3 - i), f"{wool}_wool" if j % 4 else "gray_wool")
    for j in (-4, 4):
        for y in range(5): put(cx + j, y, cz, "dark_oak_fence")
    for j in (-2, 0, 2): put(cx + j, 0, cz + 1, "brown_carpet")
    lantern(cx, 2, cz, True)
    if inside == "chest": chest(cx + 2, 0, cz - 1, "w", "fortress_camp")
    elif inside == "bed": bed(cx - 2, 0, cz - 1)
    else: barrel(cx + 2, 0, cz - 1); barrel(cx + 1, 0, cz - 1)
C, n = ["white", "white", "red", "gray"], 0
TAKEN = {(34, 12), (24, 12), (34, 21), (24, 21), (-34, 12), (-34, 21), (-24, 12), (-24, 21)}
for z in (12, 21, 30, 39):
    for x in (-34, -24, -14, 14, 24, 34):
        if (x, z) in TAKEN: continue
        tent(x, z, C[n % 4], ("chest", "bed", "barrel")[n % 3]); n += 1
FIRES = [(-19, 34), (19, 34), (19, 25), (-9, 25), (9, 39)]
for x, z in FIRES:
    fill(x - 1, x + 1, -1, -1, z - 1, z + 1, "gravel")
    put(x, 0, z, "campfire", extinguished=False, **{"minecraft:cardinal_direction": "south"})
    for a, b in ((3, 0), (-3, 0)):
        if get(x + a, 0, z + b) == AIR: put(x + a, 0, z + b, "stripped_dark_oak_log", pillar_axis="z")
# Cuadras de los devastadores, con la entrada abierta
for px in (-36, -23):
    for x in range(px - 6, px + 7):
        for z in range(8, 25):
            if r() < .3: hay(x, -1, z)
            else: put(x, -1, z, "coarse_dirt")
    for x in range(px - 6, px + 7):
        for z in (8, 24):
            for y in (0, 1):
                if z == 24 and abs(x - px) <= 2: continue
                if (x - px) % 6 == 0 or z == 24 and abs(x - px) == 3: log(x, y, z)
                else: put(x, y, z, "dark_oak_fence")
    for z in range(8, 25):
        for x in (px - 6, px + 6):
            for y in (0, 1):
                if z % 8 == 0: log(x, y, z)
                else: put(x, y, z, "dark_oak_fence")
    fill(px - 6, px + 6, 4, 4, 8, 14, "dark_oak_planks")
    for x in (px - 6, px + 6):
        for y in range(4): log(x, y, 14); log(x, y, 8)
    for x in (px - 3, px + 3): hay(x, 0, 10); hay(x, 0, 11); hay(x, 1, 10)
    lantern(px, 3, 11, True)
# Patio de armas
for x in range(17, 41):
    for z in range(8, 27): put(x, -1, z, "gravel" if r() < .7 else "coarse_dirt")
for x in range(24, 40, 5): put(x, 0, 24, "dark_oak_fence"); hay(x, 1, 24); put(x, 2, 24, "target")
for z in (11, 15, 19):
    for x in (18, 19): barrel(x, 0, z)
for x in (30, 36): chest(x, 0, 9, "s", "fortress_armory"); barrel(x + 1, 0, 9); barrel(x + 1, 1, 9)
put(33, 0, 9, "anvil", **{"minecraft:cardinal_direction": "north"}); put(34, 0, 9, "grindstone", attachment="standing", direction=0)
for x, z in ((-6, 5), (6, 5), (-6, 45), (6, 45), (-6, 18), (6, 18), (-6, 32), (6, 32), (38, 30), (-41, 30), (41, 3), (-41, 3), (41, 45), (-41, 45), (28, 3), (-28, 3), (-28, 45), (28, 45),
             (36, -14), (-36, -14), (36, -30), (-36, -30), (36, -46), (-36, -46)):
    if get(x, 0, z) != AIR: continue
    put(x, 0, z, "dark_oak_fence"); put(x, 1, z, "dark_oak_fence"); lantern(x, 2, z)

# ───────── Segunda muralla ─────────
curtain(-28, 28, -7, -4, H2, "x", -4); curtain(-28, -25, -D + 4, -4, H2, "z", -28); curtain(25, 28, -D + 4, -4, H2, "z", 28)
for s in (-1, 1):
    tower(s * 27, -5, 5, 19, [H2 - 1]); clear(s * 22, s * 22, H2, H2 + 2, -7, -5)
    clear(min(s * 25, s * 27), max(s * 25, s * 27), H2, H2 + 2, -10, -10); ladder(s * 29, H2, 19, -1, 2); lantern(s * 24, H2, -3)
    tower(s * 7, -5, 3, 20, [H2 - 1], roof=False); clear(s * 4, s * 4, H2, H2 + 2, -7, -5); clear(s * 10, s * 10, H2, H2 + 2, -7, -5)
    ladder(s * 7, H2, 20, -3, 2); lantern(s * 8, 21, -6)
    steps(s * 24, -14, 0, -1, H2, "n", 1)               # al adarve se sube por detras
for x in range(-3, 4):
    for z in range(-7, -2): clear(x, x, 0, 6 if abs(x) < 3 else 5, z, z)
    for y in (5, 6):
        if abs(x) < 3 or y == 5: put(x, y, -5, "iron_bars")
for x in (-2, 0, 2): banner(x, 12, -3)

# ───────── Castillo ─────────
TOP = FLOORS[-1]
for x in range(-KX, KX + 1):
    for z in range(KZ0, KZ1 + 1):
        edge = abs(x) == KX or z in (KZ0, KZ1)
        for y in range(TOP):
            if edge: put(x, y, z, keep(x, y, z))
            else: rm(x, y, z)
        for y in FLOORS[:-1]:
            if not edge: put(x, y, z, "polished_deepslate" if y < 0 and (x + z) % 2 else "deepslate_tiles" if y < 0 else "dark_oak_planks" if y < 27 else "polished_blackstone_bricks")
        put(x, TOP, z, "polished_blackstone_bricks" if x * x + (z - VZ) ** 2 <= 40 else keep(x, TOP, z))
WINDOWS = [*range(12, 16), *range(21, 25), *range(30, 34)]
for z, s in ((KZ1, 1), (KZ0, -1)):
    for x in range(-KX, KX + 1):
        for y in (9, 18, 27, TOP - 1): put(x, y, z + s, "polished_deepslate" if y < 28 else "chiseled_polished_blackstone")
        if x % 8 == 0:
            for y in range(TOP): put(x, y, z + s, keep(x, y, z))
        if x % 8 == 4:
            for y in WINDOWS: put(x, y, z, "glass_pane" if r() < .8 else "iron_bars")
for z in range(KZ0, KZ1 + 1):
    for s in (-1, 1):
        for y in (9, 18, 27, TOP - 1): put(s * (KX + 1), y, z, "polished_deepslate" if y < 28 else "chiseled_polished_blackstone")
        if (z - KZ0) % 8 == 0:
            for y in range(TOP): put(s * (KX + 1), y, z, keep(0, y, z))
        if (z - KZ0) % 8 == 4:
            for y in WINDOWS: put(s * KX, y, z, "glass_pane")
clear(-2, 2, 0, 5, KZ1, KZ1 + 1)
for x in (-4, 4):
    for y in range(7): put(x, y, KZ1 + 2, "polished_deepslate")
    lantern(x, 7, KZ1 + 2)
for x in (-6, 6):
    for y in range(12, 18): put(x, y, KZ1 + 2, "red_wool")
for x in range(-KX - 1, KX + 2):
    for z in range(KZ0 - 1, KZ1 + 2):
        if abs(x) == KX + 1 or z in (KZ0 - 1, KZ1 + 1):
            put(x, TOP, z, keep(x, 38, z)); put(x, TOP + 1, z, keep(x, 39, z))
            if (x + z) % 4 < 2 and r() < .8: put(x, TOP + 2, z, keep(x, 40, z))
# Torres del castillo, con la punta rota
def keep_tower(sx, back, h):
    cx, cz = sx * (KX + 1), KZ0 if back else KZ1
    for x in range(cx - 4, cx + 5):
        for z in range(cz - 4, cz + 5):
            dx, dz = abs(x - cx), abs(z - cz)
            if dx == dz == 4: continue
            if dx == 4 or dz == 4 or dx == dz == 3:
                top = h - int(4 * r() * (.3 + .7 * (math.sin(x * 1.3 + z * .9) > 0)))
                clear(x, x, 0, 56, z, z)
                for y in range(top): put(x, y, z, keep(x, y, z))
            else:
                clear(x, x, 0, 56, z, z); put(x, -1, z, "polished_deepslate"); put(x, h - 6, z, "polished_blackstone_bricks")
                for y in FLOORS[1:]: put(x, y, z, "polished_deepslate")
    for y in range(12, 40, 9):
        for w in (y, y + 1): put(cx + sx * 4, w, cz, "glass_pane")
    return cx, cz
TOWERS = {(sx, back): keep_tower(sx, back, (49 if back else 45) + (3 if sx > 0 else -2)) for sx in (-1, 1) for back in (False, True)}

def spiral(cx, cz, start, levels):
    """Escalera de dos bloques de ancho; en cada piso sale por la esquina `start`."""
    ring = [(1, -1), (1, 1), (-1, 1), (-1, -1)]         # esquinas, en el sentido de la marcha
    heading = [("s", 0, 1), ("w", -1, 0), ("n", 0, -1), ("e", 1, 0)]
    k0 = ring.index(start)
    for x in range(cx - 2, cx + 3):
        for z in range(cz - 2, cz + 3):
            pass
    for x in range(cx - 3, cx + 4):
        for z in range(cz - 3, cz + 4):
            if abs(x - cx) == 3 == abs(z - cz): continue
            clear(x, x, levels[0] + 1, levels[-1] + 3, z, z)
            if max(abs(x - cx), abs(z - cz)) <= 1:
                for y in range(levels[0] + 1, levels[-1]): put(x, y, z, "glowstone" if (x, z) != (cx, cz) and (y * 3 + x + z) % 11 == 0 else "deepslate_bricks")
    corner = lambda k: [(cx + ring[k % 4][0] * a, cz + ring[k % 4][1] * b) for a in (2, 3) for b in (2, 3) if not a == b == 3]
    for low, high in zip(levels, levels[1:]):
        rise, feet = high - low, low + 1
        per = [2 + (i < rise - 8) for i in range(4)]
        for i in range(4):
            k = k0 + i
            if i or low == levels[0]:
                for x, z in corner(k): put(x, feet - 1, z, "polished_deepslate")
            up, dx, dz = heading[k % 4]; c = ring[k % 4]
            for j in range(3):
                for a in (2, 3):
                    x = cx + (c[0] * a if dz else -dx * 1 + dx * j)
                    z = cz + (-dz * 1 + dz * j if dz else c[1] * a)
                    if j < per[i]: stair(x, feet, z, up, "polished_deepslate_stairs")
                    else: put(x, feet - 1, z, "polished_deepslate")
                if j < per[i]: feet += 1
        assert feet == high + 1, (feet, high)
        for x, z in corner(k0 + 4): put(x, feet - 1, z, "polished_deepslate")

def tower_door(cx, cz, start, level):                   # al interior del castillo
    z = cz + start[1] * 4
    for x in (cx + start[0] * 2, cx + start[0] * 3): clear(x, x, level + 1, level + 3, z, z)
A, B = TOWERS[-1, False], TOWERS[1, True]
spiral(*A, (1, -1), FLOORS[:3]); spiral(*B, (-1, 1), FLOORS[2:])
for lv in FLOORS[:3]: tower_door(*A, (1, -1), lv)
for lv in FLOORS[2:]: tower_door(*B, (-1, 1), lv)
for x in range(A[0] - 3, A[0] + 4):                     # techo de la primera escalera y suelo de la segunda
    for z in range(A[1] - 3, A[1] + 4):
        if not abs(x - A[0]) == 3 == abs(z - A[1]): put(x, 27, z, "polished_deepslate")

# Planta baja: el salon
for x in (-9, 9):
    for z in (-41, -35, -29, -23):
        for y in range(0, 9): put(x, y, z, "polished_deepslate")
        lantern(x + (1 if x < 0 else -1), 4, z); put(x + (1 if x < 0 else -1), 3, z, "dark_oak_fence")
for z in range(-41, -15): put(0, 0, z, "red_carpet"); put(-1, 0, z, "red_carpet"); put(1, 0, z, "red_carpet")
for x in range(-4, 5):
    for z in range(-45, -41): put(x, 0, z, "polished_deepslate")
stair(0, 1, -44, "n", "dark_oak_stairs"); put(-1, 1, -44, "dark_oak_fence"); put(1, 1, -44, "dark_oak_fence")
for x in (-3, 0, 3): banner(x, 6, KZ0 + 1)
for s in (-1, 1):
    for z in range(-39, -23): slab(s * 5, 0, z, "dark_oak_slab", True)
    for z in range(-38, -24, 2): stair(s * 4, 0, z, "w" if s > 0 else "e"); stair(s * 6, 0, z, "e" if s > 0 else "w")
    for z in (-36, -31, -26): lantern(s * 5, 1, z)
chest(3, 1, -44, "s", "fortress_hall"); chest(-3, 1, -44, "s", "fortress_hall")
for x in (13, 14, 15):
    for z in (-40, -39, -17, -18): barrel(x, 0, z)
fill(15, 16, 0, 8, -31, -27, "deepslate_bricks"); clear(15, 15, 0, 2, -30, -28)
for z in (-30, -29, -28): put(16, 0, z, "deepslate_bricks"); put(15, 0, z, "campfire", extinguished=False, **{"minecraft:cardinal_direction": "west"})
# Primera planta: los dormitorios
for x in (-13, -10, -7, 7, 10, 13):
    for z in (-45, -38, -31): bed(x, 10, z); barrel(x + 1, 10, z)
for x, z, d in ((-15, -40, "e"), (4, -45, "s"), (15, -24, "w")): chest(x, 10, z, d, "fortress_barracks")
for x in (-9, 0, 9):
    for z in (-41, -34, -27, -20): lantern(x, 17, z, True)
for x in range(-3, 4):
    for z in range(-26, -18): put(x, 10, z, "brown_carpet")
for z in range(-24, -20): slab(0, 10, z, "dark_oak_slab", True)
for z in (-24, -21): stair(-1, 10, z, "w"); stair(1, 10, z, "e")
# Segunda planta: la sala de mapas y la biblioteca
for x in (-16, -15, 15, 16):
    for z in range(-38, -23):
        if z % 5 == 0: continue
        for y in range(19, 23): put(x, y, z, "bookshelf")
for x in range(-4, 5):
    for z in range(-33, -28): slab(x, 19, z, "dark_oak_slab", True)
for x in range(-3, 4):
    for z in range(-32, -29): put(x, 20, z, ("green_carpet", "brown_carpet", "blue_carpet", "green_carpet")[int(abs(math.sin(x * 1.7 + z * 2.3)) * 3.99)])
lantern(-4, 20, -29); lantern(4, 20, -33)
for x in (-3, 0, 3): stair(x, 19, -34, "n"); stair(x, 19, -27, "s")
put(8, 19, -45, "anvil", **{"minecraft:cardinal_direction": "north"}); chest(6, 19, -45, "s", "fortress_armory"); chest(-12, 19, -45, "s", "fortress_armory")
for x in (-8, 0, 8):
    for z in (-41, -36, -26, -20): lantern(x, 26, z, True)
for x in (-7, 7): banner(x, 23, KZ1 - 1, 2)
# Tercera planta: donde se les fue de las manos
for a in range(240):
    t = a / 240 * math.tau
    for R, m in ((7, "crying_obsidian"), (4, "gold_block")): put(round(VX + math.cos(t) * R), 27, round(VZ + math.sin(t) * R), m)
for i in range(5):
    t = i / 5 * math.tau - math.pi / 2; put(round(VX + math.cos(t) * 7), 28, round(VZ + math.sin(t) * 7), "chiseled_polished_blackstone"); lantern(round(VX + math.cos(t) * 7), 29, round(VZ + math.sin(t) * 7))
for z0 in (-41, -35, -29, -23):                         # celdas vacias, con los barrotes abiertos
    for z in range(z0, z0 + 6):
        for y in range(28, 32): put(-12, y, z, "iron_bars")
    for x in range(-16, -11):
        for y in range(28, 32): put(x, y, z0, "deepslate_bricks")
    clear(-12, -12, 28, 30, z0 + 2, z0 + 3); put(-15, 28, z0 + 3, "web"); hay(-16, 28, z0 + 1)
fill(-16, -12, 32, 32, -41, -18, "deepslate_bricks")
for x in range(8, 14): put(x, 28, -17, "bookshelf"); put(x, 29, -17, "bookshelf")
chest(12, 28, -31, "w", "fortress_treasure"); lantern(12, 28, -30); lantern(12, 28, -32)
for x, z in ((-8, -20), (8, -20), (8, -41), (-8, -43), (13, -25)): lantern(x, 36, z, True)
# Azotea
for a in range(6):                                      # seis pilares doblados hacia el vortice
    t = a * math.pi / 3 + .5
    for y in range(9):
        rr = 11 - y * y * .055; x, z = round(VX + math.cos(t) * rr), round(VZ + math.sin(t) * rr)
        for dx in (0, 1):
            for dz in (0, 1):
                if y < 8 or dx == dz == 0: put(x + dx, TOP + 1 + y, z + dz, "crying_obsidian" if r() < .3 else "polished_blackstone_bricks")
for a in range(240):
    t = a / 240 * math.tau; put(round(VX + math.cos(t) * 7), TOP, round(VZ + math.sin(t) * 7), "crying_obsidian")

for x, z in ((0, -31), (-9, -24), (9, -24), (-9, -38), (9, -38)): put(x, TOP + 4, z, "light_block_12")   # la luz del vortice

# ───────── Guarnicion ─────────
# [tipo, x, y, z]. El orden no se puede cambiar: el numero de cada uno se guarda en el mundo.
SENTRY, SOLDIER, OFFICER, PILLAGER, VINDICATOR, CANNON, RAVAGER, EVOKER = range(8)
WALLS = [*[(SENTRY, x, H, D - 1) for x in (-33, -24, -15, 15, 24, 33)], (SENTRY, -2, 14, D), (OFFICER, 0, 14, D - 2), (SENTRY, 2, 14, D),
         *[(SENTRY, s * (W - 1), H, z) for s in (-1, 1) for z in (33, 18, -18, -33)], *[(SENTRY, x, H, -D + 1) for x in (-24, 0, 24)],
         *[(SENTRY, s * (W - 1), 16, s2 * (D - 1)) for s in (-1, 1) for s2 in (1,)], *[(SENTRY, x, H2, -5) for x in (-18, -12, 12, 18)]]
YARD = [(SOLDIER, -15, 0, 16), (PILLAGER, -12, 0, 16), (PILLAGER, -18, 0, 36), (VINDICATOR, -20, 0, 32), (SOLDIER, 18, 0, 36), (VINDICATOR, 20, 0, 36),
        (SOLDIER, 18, 0, 27), (PILLAGER, 15, 0, 26), (OFFICER, -9, 0, 28), (PILLAGER, 9, 0, 36), (PILLAGER, -8, 0, 23), (CANNON, 28, 0, 16), (SOLDIER, 32, 0, 18),
        (RAVAGER, -36, 0, 18), (RAVAGER, -23, 0, 18), (VINDICATOR, -2, 0, 2), (VINDICATOR, 2, 0, 2)]
KEEP = [(VINDICATOR, -5, 0, -18), (VINDICATOR, 5, 0, -18), (SOLDIER, -7, 0, -40), (SOLDIER, 7, 0, -40), (OFFICER, 0, 1, -42),
        (VINDICATOR, -5, 10, -30), (PILLAGER, 5, 10, -36), (SOLDIER, 5, 10, -28), (VINDICATOR, 11, 10, -20),
        (OFFICER, 0, 19, -36), (CANNON, 0, 19, -24), (SOLDIER, -8, 19, -31), (VINDICATOR, 9, 19, -40),
        (EVOKER, 0, 28, -31), (VINDICATOR, 4, 28, -24), (VINDICATOR, 4, 28, -38)]
SOFT = {AIR, "light_block_12", "red_carpet", "brown_carpet", "web"}
def check():
    bad = []
    for kind, x, y, z in WALLS + YARD + KEEP:
        wide = [(a, b) for a in (-1, 0, 1) for b in (-1, 0, 1)] if kind == RAVAGER else [(0, 0)]
        for a, b in wide:
            if get(x + a, y - 1, z + b) in SOFT or any(get(x + a, y + h, z + b) not in SOFT for h in (0, 1)): bad.append((kind, x, y, z, get(x + a, y - 1, z + b), get(x + a, y, z + b), get(x + a, y + 1, z + b)))
    return bad

def walkable():
    """Desde fuera de la puerta se llega andando a todos los puestos y a la azotea."""
    passable = SOFT | {"ladder"}
    ok = lambda x, y, z: get(x, y, z) in passable and get(x, y + 1, z) in passable
    low = {"stairs", "slab"}
    seen, todo = {(0, 0, 62)}, [(0, 0, 62)]
    while todo:
        x, y, z = todo.pop()
        near = [(x + a, y + h, z + b) for a, b in ((1, 0), (-1, 0), (0, 1), (0, -1)) for h in (0, 1, -1, -2, -3)]
        if get(x, y, z) == "ladder" or get(x, y - 1, z) == "ladder": near += [(x, y + 1, z), (x, y - 1, z)]
        for c in near:
            if c in seen or abs(c[0]) > 60 or not -62 < c[2] < 64 or c[1] < 0: continue
            a, b, d = c
            under = get(a, b - 1, d) if b else "dirt"
            stand = under not in SOFT or get(a, b, d) == "ladder"
            if not stand or "fence" in under: continue
            if b > y and get(x, y + 2, z) not in passable: continue
            if not ok(a, b, d): continue
            seen.add(c); todo.append(c)
    return seen

if __name__ == "__main__":
    bad = check(); assert not bad, bad
    seen = walkable()
    lost = [p for p in [q[1:] for q in WALLS + YARD + KEEP] + [(VX, TOP + 1, VZ)] if p not in seen]
    print("puestos a los que no se llega andando:", lost)
    here = os.path.join(ROOT, "structures", "udaw")
    CUT_X, CUT_Z = [-56, -18, 19, 57], [-61, -19, 23, 64]
    pieces, total = [], 0
    for i in range(3):
        for k in range(3):
            x0, x1, z0, z1 = CUT_X[i], CUT_X[i + 1] - 1, CUT_Z[k], CUT_Z[k + 1] - 1
            cells = {c: v for c, v in f.cells.items() if x0 <= c[0] <= x1 and z0 <= c[2] <= z1}
            lo = [min(c[a] for c in cells) for a in range(3)]; hi = [max(c[a] for c in cells) for a in range(3)]
            q = manor.Piece(lo, hi); q.cells = cells; q.tiles = {c: t for c, t in f.tiles.items() if c in cells}
            name = f"fortress_{i}{k}"; q.save(os.path.join(here, name + ".mcstructure")); total += os.path.getsize(os.path.join(here, name + ".mcstructure"))
            pieces.append([f"udaw:{name}", *lo])
    joined = sorted(c for c, v in f.cells.items() if v[0] in manor.CONNECTED)
    data = {"pieces": pieces, "top": TOP + 1, "vortex": [VX, TOP + 7, VZ], "walls": WALLS, "yard": YARD, "keep": KEEP, "connected": [v for c in joined for v in c]}
    with open(os.path.join(ROOT, "scripts", "entities", "fortress_data.js"), "w") as out:
        out.write("// Lo escribe tools/build-fortress.py. Posiciones respecto al centro, con la puerta hacia +z.\nexport const FORTRESS = " + json.dumps(data, separators=(",", ":")) + ";\n")
    print(len(f.cells), "bloques,", total // 1024, "KB,", len(joined), "para unir,", len(WALLS), len(YARD), len(KEEP), "guardias")
    if len(sys.argv) > 1: json.dump([[*c, v[0], dict(v[1])] for c, v in f.cells.items()], open(sys.argv[1], "w"))
