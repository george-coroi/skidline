# Builds Skidline's trees, grass, bushes and rocks in Blender and exports them to models/scenery.glb.
# Run in a Blender window (Scripting tab > Run) or headless:
#   blender --background --python tools/build_scenery.py
# Each object is one part the game instances many times: leaves and trunks are separate, because the game tints each
# tree's leaves its own shade. Vertex colours (grey, 0..1) carry the baked shading: dark inside and underneath, light tips,
# with a little random speckle so the foliage reads as clumps of needles or leaves rather than flat paint.
# Game axes: x across, y up, z forward. Blender is z-up, so a game point (x, y, z) is Blender (x, -z, y).
import bpy, bmesh, math, os, random
from mathutils import Vector

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'models', 'scenery.glb') if '__file__' in dir() else None
G = lambda x, y, z: (x, -z, y)

bpy.ops.object.select_all(action='SELECT'); bpy.ops.object.delete()
col = bpy.data.collections.get('Skidline scenery') or bpy.data.collections.new('Skidline scenery')
if col.name not in bpy.context.scene.collection.children: bpy.context.scene.collection.children.link(col)
plain = bpy.data.materials.get('Scenery') or bpy.data.materials.new('Scenery')

def make(name, verts, faces, shade):
    """verts in game coordinates, shade = one grey value per vertex"""
    me = bpy.data.meshes.new(name); me.from_pydata([G(*v) for v in verts], [], faces); me.validate()
    ca = me.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
    for i, k in enumerate(shade): k = max(0.0, min(1.0, k)); ca.data[i].color = (k, k, k * 0.97, 1)
    me.color_attributes.active_color = ca; me.materials.append(plain)
    for p in me.polygons: p.use_smooth = True
    o = bpy.data.objects.new(name, me); col.objects.link(o); return o

class Mesh:   # collects parts, then becomes one object
    def __init__(s): s.v, s.f, s.k = [], [], []
    def add(s, v, k): s.v.append(v); s.k.append(k); return len(s.v) - 1

# ---------- conifers ----------
def tier(m, r, h, base, n, rnd, droop=0.2, spin=0.0):
    """one skirt of branches. Going round, each branch has a long tip, two shorter side shoots and a notch between branches,
    so the outline is ragged. Four rings: peak, inner ring, a raised ridge along each branch, then the drooping tips."""
    S = 4 * n; pattern = [(1.0, 1.0), (0.8, 0.55), (0.6, -0.5), (0.8, 0.55)]   # (reach, droop share) for tip, side shoot, notch, side shoot
    top = m.add((0, base + h, 0), 1.0)
    inner, ridge, tips = [], [], []
    for i in range(S):
        a = spin + i / S * math.tau + (rnd.random() - 0.5) * 0.06
        reach, dr = pattern[i % 4]; jit = 0.88 + rnd.random() * 0.24
        ca, sa = math.cos(a), math.sin(a)
        ri = r * 0.4 * (0.92 + rnd.random() * 0.16)
        inner.append(m.add((ca * ri, base + h * 0.58, sa * ri), 0.9 + rnd.random() * 0.1))
        rr = r * 0.72 * (reach * 0.4 + 0.6) * jit
        ridge.append(m.add((ca * rr, base + h * (0.3 if reach == 1 else 0.24), sa * rr), 0.8 + rnd.random() * 0.15))
        rt = r * reach * jit
        tips.append(m.add((ca * rt, base - h * droop * dr + (rnd.random() - 0.5) * 0.1, sa * rt), (0.95 if reach == 1 else 0.7) * (0.9 + rnd.random() * 0.1)))
    under = m.add((0, base + h * 0.2, 0), 0.28)
    for i in range(S):
        j = (i + 1) % S
        m.f += [(top, inner[j], inner[i]), (inner[i], inner[j], ridge[j], ridge[i]), (ridge[i], ridge[j], tips[j], tips[i]), (tips[i], tips[j], under)]
    return inner, tips

def conifer(name, tiers, n, seed, trunk_h, trunk_r, snow=False):
    rnd = random.Random(seed); m = Mesh(); s = Mesh()
    for (r, h, base) in tiers:
        inner, tips = tier(m, r, h, base, n, rnd, spin=rnd.random() * math.tau)
        if snow:   # snow lying on the outer skirt of each tier (the part the tier above doesn't cover), stopping short of the tips
            a = [s.add((m.v[v][0] * 1.06, m.v[v][1] + 0.08, m.v[v][2] * 1.06), 1.0) for v in inner]
            b = [s.add((m.v[v][0] * 0.86, m.v[v][1] + 0.12 + 0.15 * (m.v[inner[i]][1] - m.v[v][1]), m.v[v][2] * 0.86), 0.85) for i, v in enumerate(tips)]
            for i in range(len(a)):
                j = (i + 1) % len(a); s.f.append((a[i], a[j], b[j], b[i]))
    top_y = max(v[1] for v in m.v)   # lower tiers sit in shade
    m.k = [k * (0.55 + 0.45 * min(1, max(0, v[1] / top_y))) for v, k in zip(m.v, m.k)]
    make(name + 'Leaves', m.v, m.f, m.k)
    if snow: make(name + 'Snow', s.v, s.f, s.k)
    trunk(name + 'Trunk', trunk_h, trunk_r, seed)

# ---------- trunks: a root flare at the base, bark ridges, optional branches ----------
def tube(m, rnd, p0, p1, r0, r1, rings, flare=0.0, seed=0, sides=9):
    start = len(m.v)
    for j in range(rings + 1):
        t = j / rings; c = [p0[q] + (p1[q] - p0[q]) * t for q in range(3)]; rr = r0 + (r1 - r0) * t
        fl = flare * max(0, 1 - t * 4) ** 2   # roots spread only in the bottom quarter
        for i in range(sides):
            a = i / sides * math.tau
            w = rr * (1 + fl * (0.6 + 0.4 * math.cos(a * 4 + seed))) * (0.93 + rnd.random() * 0.14)
            m.add((c[0] + math.cos(a) * w, c[1], c[2] + math.sin(a) * w), (0.45 + 0.55 * t) * (0.85 + 0.15 * (i % 2)))
    for j in range(rings):
        for i in range(sides):
            a0 = start + j * sides + i; a1 = start + j * sides + (i + 1) % sides
            m.f.append((a0, a1, a1 + sides, a0 + sides))

def trunk(name, h, r, seed, branches=()):
    rnd = random.Random(seed); m = Mesh()
    tube(m, rnd, (0, -0.35, 0), (0, h, 0), r * 1.2, r * 0.3, 6, 1.1, seed)
    for (x, y, z) in branches:
        mid = (x * 0.55, y * 0.82, z * 0.55)
        tube(m, rnd, (x * 0.1, y * 0.5, z * 0.1), mid, r * 0.6, r * 0.38, 2)
        tube(m, rnd, mid, (x, y, z), r * 0.38, r * 0.16, 2)
    make(name, m.v, m.f, m.k)

# ---------- leafy crowns ----------
def blob(m, cx, cy, cz, rx, ry, rz, rnd, seg=10, rings=6):
    """a lumpy, slightly flattened ball of leaves: underneath dark, top light, speckled"""
    start = len(m.v); ph = rnd.random() * 9
    for j in range(1, rings):
        b = j / rings * math.pi
        for i in range(seg):
            a = i / seg * math.tau + (j % 2) * math.pi / seg
            n = 1 + 0.14 * math.sin(a * 3 + ph) * math.sin(b * 2 + ph) + (rnd.random() - 0.5) * 0.16
            x, y, z = math.sin(b) * math.cos(a) * rx * n, math.cos(b) * ry * n, math.sin(b) * math.sin(a) * rz * n
            m.add((cx + x, cy + y, cz + z), (0.4 + 0.6 * (0.5 + 0.5 * math.cos(b))) * (0.85 + rnd.random() * 0.15))
    top = m.add((cx, cy + ry, cz), 1.0); bot = m.add((cx, cy - ry * 0.8, cz), 0.3)
    for j in range(rings - 2):
        for i in range(seg):
            a0 = start + j * seg + i; a1 = start + j * seg + (i + 1) % seg
            m.f.append((a0, a0 + seg, a1 + seg, a1))
    last = start + (rings - 2) * seg
    for i in range(seg):
        m.f.append((top, start + i, start + (i + 1) % seg))
        m.f.append((bot, last + (i + 1) % seg, last + i))

def crown_clumps(rnd, cx, cy, cz, R, Ry, count, size, flat=1.0):
    """leaf clumps scattered over the outside of an ellipsoid, plus one in the middle to fill it"""
    out = [(cx, cy, cz, R * 0.8, Ry * 0.8, R * 0.8)]
    for k in range(count):
        u = rnd.random() * 2 - 1; a = rnd.random() * math.tau; u = u * 0.7 + 0.25   # favour the upper half
        s = math.sqrt(max(0, 1 - u * u))
        x, y, z = cx + math.cos(a) * s * R, cy + u * Ry, cz + math.sin(a) * s * R
        sz = size * (0.75 + rnd.random() * 0.5)
        out.append((x, y, z, sz, sz * 0.8 * flat, sz))
    return out

def broadleaf(name, clumps, seed, trunk_h, trunk_r, branches):
    rnd = random.Random(seed); m = Mesh()
    for c in clumps: blob(m, *c, rnd)
    make(name + 'Leaves', m.v, m.f, m.k)
    trunk(name + 'Trunk', trunk_h, trunk_r, seed, branches)

# ---------- grass, bushes, rocks ----------
def grass(name, blades, seed, height, spread, lean):
    """a clump of tapered, curving blades: dark at the root, light at the tip"""
    rnd = random.Random(seed); m = Mesh(); segs = 4
    for b in range(blades):
        a = rnd.random() * math.tau; d = rnd.random() ** 0.5 * spread
        h = height * (0.5 + rnd.random() * 0.7); w = 0.045 + rnd.random() * 0.035
        bend = lean * (0.4 + rnd.random() * 1.1); face = a + math.pi / 2 + (rnd.random() - 0.5) * 0.8
        bx, bz = math.cos(a) * d, math.sin(a) * d; dx, dz = math.cos(a), math.sin(a); fx, fz = math.cos(face), math.sin(face)
        ids = []
        for j in range(segs + 1):
            t = j / segs; out = bend * t * t; ww = w * (1 - t * 0.85)
            cy = h * t * (1 - 0.18 * t * bend / lean)
            ids.append((m.add((bx + dx * out - fx * ww, cy, bz + dz * out - fz * ww), 0.55 + 0.45 * t), m.add((bx + dx * out + fx * ww, cy, bz + dz * out + fz * ww), 0.55 + 0.45 * t)))
        tip = m.add((bx + dx * bend * 1.3, h * (1.02 - 0.15 * bend / lean), bz + dz * bend * 1.3), 1.0)
        for j in range(segs):
            (l0, r0), (l1, r1) = ids[j], ids[j + 1]; m.f.append((l0, r0, r1, l1))
        m.f.append((ids[-1][0], ids[-1][1], tip))
    make(name, m.v, m.f, m.k)

def bush(name, seed):
    rnd = random.Random(seed); m = Mesh()
    for c in crown_clumps(rnd, 0, 0.3, 0, 1.1, 0.55, 8, 0.75): blob(m, *c, rnd, 8, 5)
    make(name, m.v, m.f, m.k)

def rock(name, seed):
    """a stone chipped from a sphere by random flat cuts, squashed, with its base flattened to sit on the ground"""
    rnd = random.Random(seed); bm = bmesh.new(); bmesh.ops.create_icosphere(bm, subdivisions=3, radius=1.0)
    for k in range(11):
        nrm = Vector((rnd.random() - 0.5, rnd.random() - 0.5, rnd.random() * 0.9 - 0.2)).normalized()
        cut = bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=nrm * (0.72 + rnd.random() * 0.2), plane_no=nrm, clear_outer=True)
        edges = [e for e in bm.edges if e.is_boundary]
        if edges: bmesh.ops.holes_fill(bm, edges=edges, sides=0)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    vs = [(v.co.x * 1.1, v.co.z * 0.85, -v.co.y) for v in bm.verts]
    bm.verts.index_update()
    fs = [tuple(v.index for v in f.verts) for f in bm.faces]; bm.free()
    lo = min(v[1] for v in vs); hi = max(v[1] for v in vs)
    make(name, vs, fs, [(0.5 + 0.5 * (v[1] - lo) / (hi - lo)) * (0.85 + rnd.random() * 0.15) for v in vs])

# ---------- the models ----------
# pine: six wide, drooping skirts with ragged branch tips; about 9.8 m tall at scale 1
conifer('Pine', [(2.9, 2.5, 2.0), (2.45, 2.3, 3.4), (2.0, 2.1, 4.7), (1.55, 1.9, 5.9), (1.1, 1.7, 7.0), (0.6, 1.6, 8.1)], 7, 1, 8.5, 0.3, snow=True)
# spruce: slimmer, with more and tighter skirts
conifer('Spruce', [(2.0, 2.2, 1.6), (1.8, 2.0, 2.7), (1.55, 1.9, 3.8), (1.35, 1.8, 4.8), (1.15, 1.7, 5.8), (0.9, 1.6, 6.8), (0.65, 1.5, 7.8), (0.38, 1.5, 8.7)], 6, 2, 8.8, 0.22)
# broadleaf: a forked trunk under a crown made of many overlapping leaf clumps
rb = random.Random(3)
broadleaf('Broadleaf', crown_clumps(rb, 0, 4.6, 0, 2.1, 1.5, 13, 1.05), 3, 3.6, 0.3, [(1.2, 4.0, 0.4), (-1.1, 3.9, -0.5), (0.1, 4.4, 1.0), (-0.3, 4.2, -1.1)])
# acacia: the dry-country tree for Canyon. A short trunk splits low into three leaning limbs, each forking again, holding up a
# wide, flat umbrella of thin ragged leaf pads with gaps between them
def pad(m, cx, cy, cz, r, rnd, n=14):
    """a thin, ragged-edged pad of leaves: domed light top, flat dark underside"""
    top = m.add((cx, cy + r * 0.22, cz), 1.0); bot = m.add((cx, cy - r * 0.08, cz), 0.25); mid, rim = [], []
    for i in range(n):
        a = i / n * math.tau + rnd.random() * 0.2; e = r * (0.6 + rnd.random() ** 0.6 * 0.55)   # uneven reach: a ragged rim of leaf sprays
        mid.append(m.add((cx + math.cos(a) * e * 0.55, cy + r * 0.16, cz + math.sin(a) * e * 0.55), 0.85 + rnd.random() * 0.15))
        rim.append(m.add((cx + math.cos(a) * e, cy + (rnd.random() - 0.5) * 0.12, cz + math.sin(a) * e), 0.55 + rnd.random() * 0.15))
    for i in range(n):
        j = (i + 1) % n; m.f += [(top, mid[j], mid[i]), (mid[i], mid[j], rim[j], rim[i]), (rim[i], rim[j], bot)]

def acacia(name, seed):
    rnd = random.Random(seed); lv = Mesh(); tr = Mesh(); fork = (0.1, 1.5, 0)
    tube(tr, rnd, (0, -0.35, 0), fork, 0.34, 0.24, 4, 1.1, seed)
    ends = []
    for k in range(3):
        a = k / 3 * math.tau + rnd.random() * 0.5; d = 1.1 + rnd.random() * 0.4
        knee = (math.cos(a) * d, 3.0 + rnd.random() * 0.4, math.sin(a) * d)
        tube(tr, rnd, fork, knee, 0.22, 0.15, 2)
        for s in (-0.45, 0.45):
            b = a + s + (rnd.random() - 0.5) * 0.3; R = 2.0 + rnd.random() * 1.1
            end = (math.cos(b) * R, 4.45 + rnd.random() * 0.3, math.sin(b) * R)
            tube(tr, rnd, knee, end, 0.13, 0.06, 2); ends.append(end)
    # the umbrella: a thin, bumpy layer of small flattened leaf clumps, packed round each branch end and filling the disc
    spots = [(e[0] + math.cos(a) * d, e[2] + math.sin(a) * d) for e in ends for a, d in [(rnd.random() * math.tau, rnd.random() * 1.1) for _ in range(5)]]
    spots += [(math.cos(a) * d, math.sin(a) * d) for a, d in [(rnd.random() * math.tau, rnd.random() ** 0.6 * 3.3) for _ in range(26)]]
    for (x, z) in spots:
        d = math.hypot(x, z); w = 0.55 + rnd.random() * 0.35
        blob(lv, x, 4.85 - d * 0.09 + rnd.random() * 0.22, z, w, 0.26 + rnd.random() * 0.1, w * (0.8 + rnd.random() * 0.4), rnd, 7, 4)
    make(name + 'Leaves', lv.v, lv.f, lv.k); make(name + 'Trunk', tr.v, tr.f, tr.k)
# sculpted acacia: Blender's own modelling tools instead of stacked shapes. The trunk is a branching skeleton given thickness by
# the Skin modifier and smoothed by Subdivision, then grooved with stretched noise for bark. The canopy is a fused metaball
# volume (flattened ellipsoids round each branch end), roughened with layered noise so it reads as sculpted leaf mass.
# Both are decimated to a game-friendly size; vertex colours carry top light, dark underside and clump speckle.
from mathutils import noise
def baked(o, mods):
    for typ, props in mods:
        md = o.modifiers.new(typ, typ)
        for k, v in props.items(): setattr(md, k, v)
    dg = bpy.context.evaluated_depsgraph_get(); me = bpy.data.meshes.new_from_object(o.evaluated_get(dg))
    data = o.data; bpy.data.objects.remove(o)
    if isinstance(data, bpy.types.Mesh): bpy.data.meshes.remove(data)
    return me

def finish(name, me, shade):
    for v in me.vertices: v.co += shade(v, 'move')
    me.update()
    ca = me.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
    for v in me.vertices: k = max(0.0, min(1.0, shade(v, 'col'))); ca.data[v.index].color = (k, k, k * 0.97, 1)
    me.color_attributes.active_color = ca; me.materials.clear(); me.materials.append(plain)
    for p in me.polygons: p.use_smooth = True
    o = bpy.data.objects.new(name, me); col.objects.link(o); return o

def acacia_sculpt(name, seed, leaf_tris=3000, bark_tris=900):
    rnd = random.Random(seed)
    # skeleton in Blender axes (z up): root, fork, three leaning limbs, each splitting into two boughs with a short twig each
    V = [(0, 0, -0.35)]; E = []; R = [0.32]; ends = []
    def grow(parent, p, r, kink=0.3):   # a crooked limb: a jittered midpoint, then the end; returns the end's index
        q = V[parent]; m = tuple((q[i] + p[i]) / 2 + (rnd.random() - 0.5) * kink * (0.4 if i == 2 else 1) for i in range(3))
        V.append(m); E.append((parent, len(V) - 1)); R.append((R[parent] + r) / 2)
        V.append(p); E.append((len(V) - 2, len(V) - 1)); R.append(r); return len(V) - 1
    fork = grow(0, (0.08, 0, 1.4), 0.2, 0.15)
    for k in range(3):
        a = k / 3 * math.tau + rnd.random() * 0.5; d = 1.0 + rnd.random() * 0.4
        knee = grow(fork, (math.cos(a) * d, math.sin(a) * d, 2.9 + rnd.random() * 0.4), 0.1)
        for s in (-0.45, 0.45):
            b = a + s + (rnd.random() - 0.5) * 0.3; L = 2.1 + rnd.random() * 1.0
            end = grow(knee, (math.cos(b) * L, math.sin(b) * L, 4.35 + rnd.random() * 0.3), 0.04, 0.5); ends.append(V[end])
            c = b + (rnd.random() - 0.5) * 1.2
            V.append((V[end][0] + math.cos(c) * 0.8, V[end][1] + math.sin(c) * 0.8, V[end][2] + 0.25)); E.append((end, len(V) - 1)); R.append(0.022)
    me = bpy.data.meshes.new(name + 'Skel'); me.from_pydata(V, E, []); o = bpy.data.objects.new(name + 'Skel', me); col.objects.link(o)
    sk = o.modifiers.new('Skin', 'SKIN'); sv = me.skin_vertices[0].data
    for i, r in enumerate(R): sv[i].radius = (r, r)
    sv[0].use_root = True; sk.branch_smoothing = 0.6
    bark = baked(o, [('SUBSURF', {'levels': 2, 'render_levels': 2}), ('DECIMATE', {'ratio': 1.0})])
    ratio = min(1.0, bark_tris / max(1, sum(len(p.vertices) - 2 for p in bark.polygons)))
    t = bpy.data.objects.new('tmp', bark); col.objects.link(t); bark = baked(t, [('DECIMATE', {'ratio': ratio})])
    def bark_shade(v, what):
        p = v.co
        if what == 'move': return v.normal * noise.noise((p.x * 9, p.y * 9, p.z * 1.3)) * 0.035   # vertical bark ridges
        return (0.5 + 0.5 * min(1, max(0, p.z / 4.5))) * (0.82 + 0.18 * noise.noise((p.x * 9, p.y * 9, p.z * 1.3)))
    finish(name + 'Trunk', bark, bark_shade)
    # canopy: flattened metaball ellipsoids round each bough end and scattered over the umbrella, fused into one mass
    mb = bpy.data.metaballs.new(name + 'MB'); mb.resolution = 0.12; mb.threshold = 0.6
    spots = [(e[0] + math.cos(a) * d, e[1] + math.sin(a) * d) for e in ends for a, d in [(rnd.random() * math.tau, rnd.random() * 1.0) for _ in range(4)]]
    spots += [(math.cos(a) * d, math.sin(a) * d) for a, d in [(rnd.random() * math.tau, rnd.random() ** 0.6 * 3.2) for _ in range(30)]]
    for (x, y) in spots:
        el = mb.elements.new(type='ELLIPSOID'); d = math.hypot(x, y)
        el.co = (x, y, 4.85 - d * 0.09 + rnd.random() * 0.2); el.radius = 0.75 + rnd.random() * 0.3
        el.size_x = el.size_y = 0.95 + rnd.random() * 0.3; el.size_z = 0.38 + rnd.random() * 0.1
    mo = bpy.data.objects.new(name + 'MB', mb); col.objects.link(mo)
    leaves = baked(mo, [])
    bpy.data.metaballs.remove(mb)
    n0 = sum(len(p.vertices) - 2 for p in leaves.polygons)
    t = bpy.data.objects.new('tmp', leaves); col.objects.link(t); leaves = baked(t, [('DECIMATE', {'ratio': min(1.0, leaf_tris / max(1, n0))})])
    zs = [v.co.z for v in leaves.vertices]; lo, hi = min(zs), max(zs)
    def leaf_shade(v, what):
        p = v.co; f = noise.fractal((p.x * 0.9, p.y * 0.9, p.z * 0.9), 0.6, 2.0, 3); g = noise.noise((p.x * 3.2, p.y * 3.2, p.z * 3.2)); h5 = noise.noise((p.x * 7, p.y * 7, p.z * 7))
        if what == 'move': return v.normal * (f * 0.22 + g * 0.08 + h5 * 0.04) * (1 if v.normal.z > -0.3 else 0.4)   # lumpy top, calmer flat underside
        up = 0.5 + 0.5 * v.normal.z; h = (p.z - lo) / max(1e-6, hi - lo)
        return (0.28 + 0.72 * up * (0.55 + 0.45 * h)) * (0.85 + 0.15 * g) * (0.9 + 0.1 * f)
    finish(name + 'Leaves', leaves, leaf_shade)
acacia_sculpt('Acacia', 4)
grass('Grass', 18, 5, 0.9, 0.26, 0.26)
bush('Bush', 6)
rock('Rock', 7)

# ---------- canyon ----------
def layered_rock(name, seed, layers, sides=28):
    """a butte or spire: one rough outline shared by every layer, cut by deep vertical gullies, so the walls read as straight
    eroded cliffs; each sandstone layer is a few per cent wider or narrower than the one below (small ledges), built from
    several slightly wobbling rings, the layers alternate light and dark like strata, and a skirt of scree sits round the foot.
    Flat top"""
    rnd = random.Random(seed); m = Mesh()
    gully = [0.0] * sides
    for g in range(sides // 4):   # a few grooves, each one to two sides wide, running the full height
        c = rnd.randrange(sides); d = 0.15 + rnd.random() * 0.15
        for o in (-1, 0, 1): gully[(c + o) % sides] = max(gully[(c + o) % sides], d * (1 if o == 0 else 0.4 * rnd.random()))
    outline = [1 + 0.09 * math.sin(i / sides * math.tau * 3 + seed) + 0.05 * math.sin(i / sides * math.tau * 7 + seed * 2) + (rnd.random() - 0.5) * 0.08 - gully[i] for i in range(sides)]
    dark = [1 - gully[i] * 2.2 for i in range(sides)]   # grooves sit in shade
    ring = lambda r, y, k, lean=0.0: [m.add((math.cos(i / sides * math.tau) * r * outline[i] * (1 + (rnd.random() - 0.5) * lean), y, math.sin(i / sides * math.tau) * r * outline[i] * (1 + (rnd.random() - 0.5) * lean)), k * dark[i]) for i in range(sides)]
    def join(lo, hi):
        for i in range(sides):
            j = (i + 1) % sides; m.f.append((lo[i], lo[j], hi[j], hi[i]))
    foot = ring(layers[0][0] * 1.35, -0.05, 0.55, 0.2)   # scree skirt
    prev = ring(layers[0][0] * 1.02, layers[0][1] * 0.35, 0.7, 0.06); join(foot, prev); y = layers[0][1] * 0.35
    for li, (r, h) in enumerate(layers):
        shade = (0.8 if li % 2 else 1.0) * (0.8 + 0.2 * li / len(layers))
        lo = ring(r, y, shade * 0.9, 0.04); join(prev, lo); prev = lo
        for q in (1, 2, 3):   # wobbling rings up the layer, narrowing slightly
            hi = ring(r * (1 - 0.005 * q) * (0.97 + rnd.random() * 0.06), y + h * q / 3, shade * (0.92 + 0.03 * q), 0.07); join(prev, hi); prev = hi
        y += h
    c = m.add((0, y + 0.01, 0), 1.0)
    for i in range(sides): m.f.append((c, prev[(i + 1) % sides], prev[i]))
    make(name, m.v, m.f, m.k)

def sweep(m, path, radius, ribs=12, rib=0.13, cap=True, shade=1.0):
    """a ribbed tube along a path (list of points), radius per point; rounded cap at the end"""
    def frame(i):
        a = path[max(0, i - 1)]; b = path[min(len(path) - 1, i + 1)]
        t = Vector((b[0] - a[0], b[1] - a[1], b[2] - a[2])).normalized()
        u = Vector((0, 0, 1)) if abs(t.z) < 0.9 else Vector((1, 0, 0))
        n = t.cross(u).normalized(); return n, t.cross(n).normalized()
    rings = []
    for i, p in enumerate(path):
        n, b = frame(i); ring = []
        for k in range(ribs * 2):
            a = k / (ribs * 2) * math.tau; rr = radius[i] * (1 if k % 2 == 0 else 1 - rib)
            v = Vector(p) + (n * math.cos(a) + b * math.sin(a)) * rr
            ring.append(m.add(tuple(v), (1.0 if k % 2 == 0 or not rib else 0.72) * shade))
        rings.append(ring)
    N = ribs * 2
    for r0, r1 in zip(rings, rings[1:]):
        for k in range(N): m.f.append((r0[k], r0[(k + 1) % N], r1[(k + 1) % N], r1[k]))
    if cap:
        p = path[-1]; q = path[-2]; d = Vector((p[0] - q[0], p[1] - q[1], p[2] - q[2])).normalized()
        tip = m.add(tuple(Vector(p) + d * radius[-1] * 0.9), shade)
        for k in range(N): m.f.append((rings[-1][k], rings[-1][(k + 1) % N], tip))

def saguaro(name):
    m = Mesh()
    sweep(m, [(0, -0.3, 0), (0, 1.5, 0), (0, 3.5, 0), (0, 5.2, 0)], [0.46, 0.45, 0.43, 0.38])
    for (sx, y0, up, out) in ((1, 2.2, 1.8, 0.95), (-1, 2.9, 1.3, 0.85)):
        path = [(0, y0, 0), (sx * out * 0.5, y0 + 0.05, 0), (sx * out, y0 + 0.4, 0), (sx * out, y0 + 0.4 + up * 0.5, 0), (sx * out, y0 + 0.4 + up, 0)]
        sweep(m, path, [0.27, 0.27, 0.26, 0.25, 0.23])
    make(name, m.v, m.f, m.k)

layered_rock('Butte', 8, [(1.0, 0.3), (0.97, 0.22), (0.95, 0.34), (0.96, 0.18), (0.92, 0.3), (0.9, 0.16)])
layered_rock('Spire', 9, [(1.0, 0.3), (0.95, 0.3), (0.88, 0.35), (0.82, 0.3), (0.76, 0.35), (0.7, 0.3), (0.64, 0.35), (0.6, 0.25), (0.74, 0.14)], 20)
saguaro('Saguaro')

# ---------- forest floor ----------
def fern(name, seed, fronds=8):
    """arching fronds with ragged leaflet edges, dark at the heart and light at the tips"""
    rnd = random.Random(seed); m = Mesh(); segs = 8
    for k in range(fronds):
        a = k / fronds * math.tau + rnd.random() * 0.4; L = 0.8 + rnd.random() * 0.45; rise = 0.45 + rnd.random() * 0.2
        dx, dz = math.cos(a), math.sin(a); px_, pz_ = -dz, dx; prev = None
        for j in range(segs + 1):
            t = j / segs; r = L * t; y = rise * math.sin(t * math.pi * 0.85) - 0.15 * t * t
            w = 0.2 * math.sin(t * math.pi) ** 0.7 * (0.55 if j % 2 else 1.0)
            c = (dx * r, y, dz * r); k_ = 0.45 + 0.55 * t
            row = (m.add((c[0] - px_ * w, c[1] - 0.03 * (j % 2), c[2] - pz_ * w), k_), m.add(c, k_ + 0.05), m.add((c[0] + px_ * w, c[1] - 0.03 * (j % 2), c[2] + pz_ * w), k_))
            if prev:
                m.f += [(prev[0], prev[1], row[1], row[0]), (prev[1], prev[2], row[2], row[1])]
            prev = row
    make(name, m.v, m.f, m.k)

def log(name, seed):
    """a fallen trunk lying along x, bark dark, the sawn ends pale"""
    rnd = random.Random(seed); m = Mesh(); sides = 9; L = 2.6
    rings = []
    for j in range(7):
        x = -L + j / 6 * 2 * L; rr = 0.36 * (1 - 0.12 * j / 6)
        ring = [m.add((x, rr + math.sin(i / sides * math.tau) * rr * (0.93 + rnd.random() * 0.12), math.cos(i / sides * math.tau) * rr * (0.93 + rnd.random() * 0.12)), 0.45 + 0.15 * (i % 2)) for i in range(sides)]
        rings.append(ring)
    for r0, r1 in zip(rings, rings[1:]):
        for i in range(sides): m.f.append((r0[i], r0[(i + 1) % sides], r1[(i + 1) % sides], r1[i]))
    for ring, sgn in ((rings[0], -1), (rings[-1], 1)):
        x = m.v[ring[0]][0]; cy = sum(m.v[v][1] for v in ring) / sides
        c = m.add((x + sgn * 0.01, cy, 0), 1.0); cut = [m.add((x + sgn * 0.01, m.v[v][1], m.v[v][2]), 0.9) for v in ring]
        for i in range(sides):
            a, b = cut[i], cut[(i + 1) % sides]; m.f.append((c, a, b) if sgn < 0 else (c, b, a))
    make(name, m.v, m.f, m.k)

def stump(name, seed):
    rnd = random.Random(seed); m = Mesh(); sides = 10
    rings = []
    for j, (y, r) in enumerate([(-0.1, 0.62), (0.08, 0.48), (0.35, 0.4), (0.55, 0.38)]):
        rings.append([m.add((math.cos(i / sides * math.tau) * r * (1 + (0.25 if j == 0 and i % 3 == 0 else 0) + rnd.random() * 0.08), y + (rnd.random() * 0.06 if j == 3 else 0), math.sin(i / sides * math.tau) * r), 0.45 + 0.1 * j) for i in range(sides)])
    for r0, r1 in zip(rings, rings[1:]):
        for i in range(sides): m.f.append((r0[i], r0[(i + 1) % sides], r1[(i + 1) % sides], r1[i]))
    c = m.add((0, 0.57, 0), 1.0)
    top = [m.add(m.v[v], 0.92) for v in rings[-1]]
    for i in range(sides): m.f.append((c, top[(i + 1) % sides], top[i]))
    make(name, m.v, m.f, m.k)

def flowers(name, seed, n=7):
    """a clump of thin stems (one object) and five-petal heads (another), so the game can tint heads and stems apart"""
    rnd = random.Random(seed); st = Mesh(); hd = Mesh()
    for k in range(n):
        a = rnd.random() * math.tau; d = rnd.random() ** 0.5 * 0.25; x, z = math.cos(a) * d, math.sin(a) * d; h = 0.3 + rnd.random() * 0.25
        lean = (rnd.random() - 0.5) * 0.12; tx, tz = x + lean, z + lean * 0.5
        b0, b1 = st.add((x - 0.012, 0, z), 0.5), st.add((x + 0.012, 0, z), 0.5); t0, t1 = st.add((tx - 0.008, h, tz), 0.9), st.add((tx + 0.008, h, tz), 0.9)
        st.f.append((b0, b1, t1, t0))
        c = hd.add((tx, h + 0.03, tz), 0.75); r = 0.06 + rnd.random() * 0.03; ring = []
        for p in range(10):
            ang = p / 10 * math.tau; rr = r if p % 2 == 0 else r * 0.45
            ring.append(hd.add((tx + math.cos(ang) * rr, h + 0.01, tz + math.sin(ang) * rr), 1.0))
        for p in range(10): hd.f.append((c, ring[(p + 1) % 10], ring[p]))
    make(name + 'Stems', st.v, st.f, st.k); make(name + 'Heads', hd.v, hd.f, hd.k)

# ---------- spectators ----------
def person(name):
    """a standing spectator, feet at 0, shoulders at 1.4 (the game adds the head). Shade 1 = jacket, which the game tints
    per person; dark trousers, boots and gloves stay dark whatever the jacket colour"""
    m = Mesh()
    for sx in (-1, 1):
        sweep(m, [(sx * 0.1, 0.06, 0.0), (sx * 0.1, 0.45, 0.0), (sx * 0.11, 0.86, 0.0)], [0.075, 0.085, 0.1], ribs=4, rib=0, cap=False, shade=0.17)   # legs
        sweep(m, [(sx * 0.1, 0.06, -0.06), (sx * 0.1, 0.06, 0.1)], [0.065, 0.06], ribs=4, rib=0, shade=0.09)                                        # boots
        sweep(m, [(sx * 0.25, 1.34, 0.0), (sx * 0.31, 1.1, 0.02), (sx * 0.31, 0.86, 0.07)], [0.075, 0.07, 0.065], ribs=4, rib=0, cap=False)              # sleeves
        sweep(m, [(sx * 0.31, 0.86, 0.07), (sx * 0.31, 0.8, 0.08)], [0.055, 0.05], ribs=4, rib=0, shade=0.2)                                            # gloves
    t0 = len(m.v)
    sweep(m, [(0, 0.78, 0), (0, 0.95, 0), (0, 1.2, 0), (0, 1.36, 0), (0, 1.43, 0)], [0.21, 0.22, 0.25, 0.22, 0.09], ribs=5, rib=0, cap=False)              # jacket
    for i in range(t0, len(m.v)): x, y, z = m.v[i]; m.v[i] = (x, y, z * 0.7)                                                                         # flatter front to back
    sweep(m, [(0, 1.38, 0), (0, 1.47, 0)], [0.1, 0.085], ribs=5, rib=0, cap=False, shade=0.75)                                                      # collar
    sweep(m, [(0, 1.535, 0), (0, 1.585, 0)], [0.163, 0.163], ribs=6, rib=0, cap=False, shade=0.45)                                                # beanie: turned-up band
    sweep(m, [(0, 1.58, 0), (0, 1.66, 0), (0, 1.7, 0)], [0.162, 0.148, 0.1], ribs=6, rib=0, shade=0.55)                                                                 # and crown
    make(name, m.v, m.f, m.k)

person('Person')
fern('Fern', 10)
log('Log', 11)
stump('Stump', 12)
flowers('Flower', 13)

if OUT:
    bpy.ops.object.select_all(action='DESELECT')
    for o in col.objects: o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=os.path.abspath(OUT), export_format='GLB', use_selection=True, export_apply=True,
                              export_materials='NONE', export_vertex_color='ACTIVE', export_normals=False, export_yup=True)
    print('EXPORTED', os.path.abspath(OUT))
