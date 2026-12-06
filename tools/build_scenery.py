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

# ---------- the models ----------
# pine: six wide, drooping skirts with ragged branch tips; about 9.8 m tall at scale 1

# spruce: slimmer, with more and tighter skirts

# sculpted trees: Blender's own modelling tools instead of stacked shapes. The trunk is a branching skeleton given thickness by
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

class Skeleton:   # branching lines with a thickness at every point, for the Skin modifier
    def __init__(s, rnd, root_r): s.rnd = rnd; s.V = [(0, 0, -0.35)]; s.E = []; s.R = [root_r]
    def grow(s, parent, p, r, kink=0.3):   # a crooked limb: a jittered midpoint, then the end; returns the end's index
        q = s.V[parent]; m = tuple((q[i] + p[i]) / 2 + (s.rnd.random() - 0.5) * kink * (0.4 if i == 2 else 1) for i in range(3))
        s.V.append(m); s.E.append((parent, len(s.V) - 1)); s.R.append((s.R[parent] + r) / 2)
        s.V.append(p); s.E.append((len(s.V) - 2, len(s.V) - 1)); s.R.append(r); return len(s.V) - 1

def decimated(me, tris):
    n0 = sum(len(p.vertices) - 2 for p in me.polygons)
    t = bpy.data.objects.new('tmp', me); col.objects.link(t); return baked(t, [('DECIMATE', {'ratio': min(1.0, tris / max(1, n0))})])

def lo_copy(o, frac, tag='Lo'):   # a lighter copy for far-away trees (decimation keeps the vertex colours); Far = the woods on distant hills
    me = decimated(o.data.copy(), max(60, int(sum(len(p.vertices) - 2 for p in o.data.polygons) * frac)))
    lo = bpy.data.objects.new(o.name + tag, me); col.objects.link(lo); return lo

def skin_trunk(name, sk, tris, top):
    me = bpy.data.meshes.new(name + 'Skel'); me.from_pydata(sk.V, sk.E, []); o = bpy.data.objects.new(name + 'Skel', me); col.objects.link(o)
    md = o.modifiers.new('Skin', 'SKIN'); sv = me.skin_vertices[0].data   # radii must be set on this same modifier: adding another resets them
    for i, r in enumerate(sk.R): sv[i].radius = (r, r)
    sv[0].use_root = True; md.branch_smoothing = 0.6
    bark = decimated(baked(o, [('SUBSURF', {'levels': 2, 'render_levels': 2})]), tris)
    def bark_shade(v, what):
        p = v.co; ridge = noise.noise((p.x * 9, p.y * 9, p.z * 1.3))
        if what == 'move': return v.normal * ridge * 0.035   # vertical bark ridges
        return (0.5 + 0.5 * min(1, max(0, p.z / top))) * (0.82 + 0.18 * ridge)
    lo_copy(finish(name, bark, bark_shade), 0.3)

def blob_canopy(name, balls, tris, res=0.12, rough=1.0, sprig=None):
    """balls: (x, y, z, radius, flatten) or (x, y, z, radius, (sx, sy, sz), Euler) in Blender axes. Fused as one metaball mass,
    roughened with layered noise"""
    mb = bpy.data.metaballs.new(name + 'MB'); mb.resolution = res; mb.threshold = 0.6
    for b in balls:
        el = mb.elements.new(type='ELLIPSOID'); el.co = b[:3]; el.radius = b[3]
        if isinstance(b[4], tuple): el.size_x, el.size_y, el.size_z = b[4]; el.rotation = b[5].to_quaternion()
        else: el.size_x = el.size_y = 1.0; el.size_z = b[4]
    mo = bpy.data.objects.new(name + 'MB', mb); col.objects.link(mo)
    me = baked(mo, []); bpy.data.metaballs.remove(mb)
    bm = bmesh.new(); bm.from_mesh(me); seen = set(); parts = []   # drop tiny loose blobs (small balls that didn't fuse)
    for v in bm.verts:
        if v in seen: continue
        part = [v]; seen.add(v); k = 0
        while k < len(part):
            for e in part[k].link_edges:
                w = e.other_vert(part[k])
                if w not in seen: seen.add(w); part.append(w)
            k += 1
        parts.append(part)
    big = max(len(p) for p in parts); bmesh.ops.delete(bm, geom=[v for p in parts if len(p) < big * 0.03 for v in p], context='VERTS')
    bm.to_mesh(me); bm.free(); leaves = decimated(me, tris)
    zs = [v.co.z for v in leaves.vertices]; lo, hi = min(zs), max(zs)
    def leaf_shade(v, what):
        p = v.co; f = noise.fractal((p.x * 0.9, p.y * 0.9, p.z * 0.9), 0.6, 2.0, 3); g = noise.noise((p.x * 3.2, p.y * 3.2, p.z * 3.2)); h5 = noise.noise((p.x * 7, p.y * 7, p.z * 7))
        if what == 'move': return v.normal * (f * 0.22 + g * 0.08 + h5 * 0.04) * rough * (1 if v.normal.z > -0.3 else 0.4)   # lumpy top, calmer underside
        up = 0.5 + 0.5 * v.normal.z; h = (p.z - lo) / max(1e-6, hi - lo)
        return (0.28 + 0.72 * up * (0.55 + 0.45 * h)) * (0.85 + 0.15 * g) * (0.9 + 0.1 * f)
    o = finish(name, leaves, leaf_shade); lo = lo_copy(o, 0.25); lo_copy(o, 0.07, 'Far')   # the far copy keeps the plain mass
    if sprig:   # near trees get the full foliage, the middle distance about a third of it, a little larger
        add_sprigs(o, *sprig); add_sprigs(lo, sprig[0], int(sprig[1] * 0.35), sprig[2] * 1.2, sprig[3] + 1)
    return o

import bisect, itertools
def add_sprigs(o, kind, count, size, seed):
    """cover a canopy with small foliage pieces so its outline breaks up like real leaves: 'leaf' = three folded leaves fanned out
    from the surface; 'needle' = a flat, drooping spray with saw-toothed edges, like a fir twig. Each takes the canopy's shading
    where it grows, a little lighter at the tip"""
    rnd = random.Random(seed); bm = bmesh.new(); bm.from_mesh(o.data); ca = bm.verts.layers.float_color.get('Col')
    faces = list(bm.faces); cum = list(itertools.accumulate(f.calc_area() for f in faces)); up = Vector((0, 0, 1))
    def tri(a, b, c, nrm, ks):
        vs = [bm.verts.new(p) for p in (a, b, c)]
        if (b - a).cross(c - a).dot(nrm) < 0: vs[1], vs[2] = vs[2], vs[1]; ks = (ks[0], ks[2], ks[1])
        for v, k in zip(vs, ks): v[ca] = (k, k, k * 0.97, 1)
        bm.faces.new(vs)
    made = 0
    while made < count:
        f = faces[min(len(faces) - 1, bisect.bisect_left(cum, rnd.random() * cum[-1]))]; n = f.normal.copy()
        if n.z < (-0.3 if kind == 'needle' else -0.5) and rnd.random() < 0.8: continue   # few underneath
        w = [rnd.random() for _ in f.verts]; sw = sum(w); p = sum((v.co * (x / sw) for v, x in zip(f.verts, w)), Vector())
        k = sum(v[ca][0] for v in f.verts) / len(f.verts); made += 1
        if kind == 'leaf':
            t0 = n.orthogonal().normalized()
            for i in range(3):
                a = i / 3 * math.tau + rnd.random(); tang = t0 * math.cos(a) + n.cross(t0) * math.sin(a)
                d = (n * 0.55 + tang * 0.85 - up * 0.15).normalized(); L = size * (0.7 + rnd.random() * 0.5); wv = d.cross(n).normalized()
                b = p - n * 0.06; tip = b + d * L; mid = b + d * (L * 0.45) + n * (L * 0.08)
                kk = k * (0.92 + rnd.random() * 0.16)
                tri(b, mid + wv * (L * 0.28), tip, n, (kk * 0.85, kk, kk * 1.08)); tri(b, tip, mid - wv * (L * 0.28), n, (kk * 0.85, kk * 1.08, kk))
        else:
            h = Vector((n.x, n.y, 0)); h = h.normalized() if h.length > 0.15 else n.orthogonal().normalized()
            d = (h - up * (0.25 + rnd.random() * 0.25)).normalized(); L = size * (0.75 + rnd.random() * 0.5); wv = d.cross(up).normalized()
            nn = wv.cross(d) if wv.cross(d).z > 0 else d.cross(wv); kk = k * (0.92 + rnd.random() * 0.16)
            b = p - d * (L * 0.15); C = [b + d * (L * t) - up * (L * 0.12 * t * t) for t in (0, 0.35, 0.7, 1.0)]
            for j, (t, wd) in enumerate(((0.25, 0.32), (0.6, 0.26), (0.88, 0.15))):   # saw-toothed sides: each pair sits behind the next centre point
                e = b + d * (L * t) - up * (L * 0.12 * t * t)
                tri(C[j], e + wv * (L * wd), C[j + 1], nn, (kk * 0.85, kk, kk)); tri(C[j], C[j + 1], e - wv * (L * wd), nn, (kk * 0.85, kk, kk))
    bm.to_mesh(o.data); bm.free(); o.data.update()

def acacia_sculpt(name, seed):
    rnd = random.Random(seed); sk = Skeleton(rnd, 0.32); ends = []
    fork = sk.grow(0, (0.08, 0, 1.4), 0.2, 0.15)
    for k in range(3):   # three leaning limbs, each splitting into two boughs with a short twig each
        a = k / 3 * math.tau + rnd.random() * 0.5; d = 1.0 + rnd.random() * 0.4
        knee = sk.grow(fork, (math.cos(a) * d, math.sin(a) * d, 2.9 + rnd.random() * 0.4), 0.1)
        for s in (-0.45, 0.45):
            b = a + s + (rnd.random() - 0.5) * 0.3; L = 2.1 + rnd.random() * 1.0
            end = sk.grow(knee, (math.cos(b) * L, math.sin(b) * L, 4.35 + rnd.random() * 0.3), 0.04, 0.5); ends.append(sk.V[end])
            c = b + (rnd.random() - 0.5) * 1.2; e = sk.V[end]
            sk.V.append((e[0] + math.cos(c) * 0.8, e[1] + math.sin(c) * 0.8, e[2] + 0.25)); sk.E.append((end, len(sk.V) - 1)); sk.R.append(0.022)
    skin_trunk(name + 'Trunk', sk, 900, 4.5)
    spots = [(e[0] + math.cos(a) * d, e[1] + math.sin(a) * d) for e in ends for a, d in [(rnd.random() * math.tau, rnd.random() * 1.0) for _ in range(4)]]
    spots += [(math.cos(a) * d, math.sin(a) * d) for a, d in [(rnd.random() * math.tau, rnd.random() ** 0.6 * 3.2) for _ in range(30)]]
    # flattened ellipsoids: a thin umbrella. Metaball size_z is relative to the radius, so ~0.4 flattens it
    blob_canopy(name + 'Leaves', [(x, y, 4.85 - math.hypot(x, y) * 0.09 + rnd.random() * 0.2, 0.75 + rnd.random() * 0.3, 0.38 + rnd.random() * 0.1) for x, y in spots], 3000, sprig=('leaf', 950, 0.3, seed))
acacia_sculpt('Acacia', 4)

def broadleaf_sculpt(name, seed):
    """a rounded deciduous tree: a straight-ish trunk that splits into five rising limbs under a domed crown of fused clumps"""
    rnd = random.Random(seed); sk = Skeleton(rnd, 0.36); ends = []
    fork = sk.grow(0, (0.05, 0.05, 2.0), 0.24, 0.12)
    for k in range(5):
        a = k / 5 * math.tau + rnd.random() * 0.6; d = 0.9 + rnd.random() * 0.8
        knee = sk.grow(fork, (math.cos(a) * d * 0.55, math.sin(a) * d * 0.55, 3.5 + rnd.random() * 0.5), 0.12, 0.3)
        end = sk.grow(knee, (math.cos(a) * d * 1.3, math.sin(a) * d * 1.3, 4.6 + rnd.random() * 0.9), 0.05, 0.4); ends.append(sk.V[end])
    skin_trunk(name + 'Trunk', sk, 900, 5.0)
    balls = [(e[0], e[1], e[2] + 0.2, 0.8, 0.9) for e in ends] + [(0, 0, 4.9, 1.4, 0.9), (0, 0, 5.8, 1.3, 0.9)]   # a core to hide the limbs
    for _ in range(34):   # smaller clumps over a dome shell, so the outline is lumpy rather than one smooth slab
        a = rnd.random() * math.tau; u = rnd.random() * 1.15 - 0.25; s = math.sqrt(max(0, 1 - u * u))
        balls.append((math.cos(a) * s * 2.4, math.sin(a) * s * 2.4, 5.0 + u * 1.5, 0.55 + rnd.random() * 0.3, 0.9))
    blob_canopy(name + 'Leaves', balls, 3400, 0.1, 1.2, ('leaf', 750, 0.45, seed))

def bush_sculpt(name, seed):
    rnd = random.Random(seed); balls = [(0, 0, 0.35, 0.8, 0.75)]
    for _ in range(9):
        a = rnd.random() * math.tau; d = 0.5 + rnd.random() * 0.6
        balls.append((math.cos(a) * d, math.sin(a) * d, 0.2 + rnd.random() * 0.35, 0.5 + rnd.random() * 0.25, 0.8))
    blob_canopy(name, balls, 900, 0.09, 0.6, ('leaf', 160, 0.3, seed))
broadleaf_sculpt('Broadleaf', 3)

from mathutils import Euler
def fir_fronds(o, boughs, pairs, seed):
    """each branch is a drooping frond, like a fern's: a stem from the trunk with paired, narrow needle leaflets that sweep forward
    and hang down, longest near the trunk. Layered round a dark core they read as a real fir. Inner and lower parts are darker"""
    rnd = random.Random(seed); bm = bmesh.new(); bm.from_mesh(o.data); ca = bm.verts.layers.float_color.get('Col'); up = Vector((0, 0, 1))
    for v in bm.verts: c = v[ca]; v[ca] = (c[0] * 0.8, c[1] * 0.8, c[2] * 0.8, 1)   # the core sits in shade
    top = max(b[2] + b[3] for b in boughs)
    def tri(a, b, c, nn, ks):
        vs = [bm.verts.new(q) for q in (a, b, c)]
        if (b - a).cross(c - a).dot(nn) < 0: vs[1], vs[2] = vs[2], vs[1]; ks = (ks[0], ks[2], ks[1])
        for v, kk in zip(vs, ks): v[ca] = (kk, kk, kk * 0.97, 1)
        bm.faces.new(vs)
    bez = lambda a, b, c, t: a * (1 - t) ** 2 + b * (2 * (1 - t) * t) + c * (t * t)
    for (a, L, base, h, r) in boughs:
        d = Vector((math.cos(a), math.sin(a), 0)); side = Vector((-d.y, d.x, 0)); y0 = base + h * 0.42
        P0, P1, P2 = up * y0 + d * 0.1, up * (y0 + 0.1) + d * (L * 0.45), up * (y0 - h * 0.32) + d * (L * 1.08)
        prev = None
        for j in range(pairs + 1):   # the stem
            t = j / pairs; c = bez(P0, P1, P2, t); w = 0.05 * (1 - 0.7 * t); row = (c - side * w, c + side * w)
            if prev: tri(prev[0], prev[1], row[1], up, (0.3,) * 3); tri(prev[0], row[1], row[0], up, (0.3,) * 3)
            prev = row
        for j in range(pairs):
            t = 0.08 + 0.9 * (j + 0.5) / pairs; c = bez(P0, P1, P2, t); tang = (bez(P0, P1, P2, min(1, t + 0.02)) - c).normalized()
            l = L * (0.55 * (1 - 0.6 * t) + 0.08) * (0.9 + rnd.random() * 0.2)
            k = (0.42 + 0.55 * (c.z / top)) * (0.7 + 0.3 * t) * (0.92 + rnd.random() * 0.16)
            for sd, lift, ll in ((-1, 0, l), (1, 0, l), (-1, 0.45, l * 0.7), (1, 0.45, l * 0.7)):   # a drooping layer and a shorter upturned one: body, not a flat comb
                dv = (side * (sd * 0.8) + tang * 0.6 + up * lift).normalized(); wv = (tang - dv * tang.dot(dv)).normalized()
                pt = lambda q, wq: c + dv * (ll * q) - up * (ll * 0.45 * q * q + abs(wq) * ll * 0.25) + wv * (ll * wq)
                b, tip, mid = c, pt(1, 0), pt(0.45, 0)
                lft, rgt = pt(0.4, 0.2), pt(0.4, -0.2)
                for q in ((b, lft, mid), (b, mid, rgt), (lft, tip, mid), (mid, tip, rgt)): tri(*q, up, (k * 0.8, k, k * 1.08))
    bm.to_mesh(o.data); bm.free(); o.data.update()

def conifer_sculpt(name, tiers, n, seed, trunk_h, trunk_r, tris, snow=False):
    """a fir: each tier is a ring of long, drooping branch clumps (elongated ellipsoids pointing out and down) round a core,
    all fused into one mass. Tiers are (radius, height, base) in game units, as for conifer()"""
    rnd = random.Random(seed); sk = Skeleton(rnd, trunk_r * 1.2)
    sk.grow(0, (0, 0, trunk_h * 0.5), trunk_r * 0.8, 0.06); sk.grow(len(sk.V) - 1, (0, 0, trunk_h), trunk_r * 0.25, 0.06)
    skin_trunk(name + 'Trunk', sk, 300, trunk_h)
    balls = []; tip = tiers[-1][2] + tiers[-1][1] * 1.55
    z = tiers[0][2]
    while z < tip - 0.2:   # a continuous core that tapers to the tip, so no tier floats and the leader grows out of the crown
        f = (z - tiers[0][2]) / (tip - tiers[0][2]); balls.append((0, 0, z, 0.1 + 0.6 * (1 - f) ** 1.5, 1.4)); z += 0.3
    core = [(0, 0, b[2], b[3] * 0.9 + 0.05, 1.4) for b in balls if b[2] > tiers[0][2] + 0.9]   # for near trees: a fuller core cone under the fronds
    boughs = []
    for (r, h, base) in tiers:
        spin = rnd.random() * math.tau; base += (rnd.random() - 0.5) * 0.25
        for i in range(n):
            a = spin + i / n * math.tau + (rnd.random() - 0.5) * 0.45; L = r * (0.75 + rnd.random() * 0.4); boughs.append((a, L, base, h, r))
            for t, sz in ((0.35, 0.5), (0.65, 0.4), (0.92, 0.28)):   # three clumps along the branch, drooping more towards the tip
                j = (rnd.random() - 0.5) * 0.25
                balls.append((math.cos(a + j * 0.3) * L * t, math.sin(a + j * 0.3) * L * t, base + h * (0.36 - 0.3 * t) + j, max(0.3, r * sz), (1.0, 0.8, 0.42), Euler((0, 0.3 + 0.35 * t, a))))
            b = a + math.pi / n   # a smaller upturned tuft between branches, so the outline isn't a regular star
            balls.append((math.cos(b) * r * 0.5, math.sin(b) * r * 0.5, base + h * 0.3, max(0.22, r * 0.28), 1.0))
    blob_canopy(name + 'Leaves', balls, tris, 0.13, 0.45)   # the solid clump version stays for the middle distance (Lo) and distant woods (Far)
    bpy.data.objects.remove(bpy.data.objects[name + 'Leaves'])
    leaves = blob_canopy(name + 'Core', core, 900, 0.13, 0.9)   # near trees: a slim core dressed in fronds
    for t in ('Lo', 'Far'): bpy.data.objects.remove(bpy.data.objects[name + 'Core' + t])
    leaves.name = leaves.data.name = name + 'Leaves'; fir_fronds(leaves, boughs, 8, seed)
    if snow:   # snow lies on the faces that look up: copy them, lifted a little
        me = leaves.data; bm = bmesh.new(); bm.from_mesh(me)
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.normal.z < 0.8], context='FACES')
        for v in bm.verts: v.co += v.normal * 0.06 + Vector((0, 0, 0.03))
        sm = bpy.data.meshes.new(name + 'Snow'); bm.to_mesh(sm); bm.free()
        ca = sm.color_attributes.get('Col'); sm.color_attributes.active_color = ca
        so = bpy.data.objects.new(name + 'Snow', sm); col.objects.link(so); lo_copy(so, 0.25); lo_copy(so, 0.07, 'Far')
bush_sculpt('Bush', 6)
conifer_sculpt('Pine', [(2.9, 2.5, 2.0), (2.45, 2.3, 3.4), (2.0, 2.1, 4.7), (1.55, 1.9, 5.9), (1.1, 1.7, 7.0), (0.6, 1.6, 8.1)], 9, 1, 8.5, 0.3, 2600, snow=True)
conifer_sculpt('Spruce', [(2.0, 2.2, 1.6), (1.8, 2.0, 2.7), (1.55, 1.9, 3.8), (1.35, 1.8, 4.8), (1.15, 1.7, 5.8), (0.9, 1.6, 6.8), (0.65, 1.5, 7.8), (0.38, 1.5, 8.7)], 8, 2, 8.8, 0.22, 2400)

grass('Grass', 18, 5, 0.9, 0.26, 0.26)

# ---------- rocks ----------
def rock_sculpt(name, seed, tris, squash=(1.1, 1.0, 0.85), cuts=9, layers=0.0):
    """a stone sculpted like a real one: a sphere broken by flat fracture planes, voxel-remeshed and relaxed so the breaks read as worn
    faces, lumped with layered noise and split by thin cracks (where two cells of cell noise meet); layered rock also gets the small
    ledges of bedding planes. Vertex colours: dark in the cracks and underneath, lighter on top, speckled"""
    rnd = random.Random(seed); bm = bmesh.new(); bmesh.ops.create_icosphere(bm, subdivisions=3, radius=1.0)
    for k in range(cuts):
        nrm = Vector((rnd.random() - 0.5, rnd.random() - 0.5, rnd.random() * 0.9 - 0.25)).normalized()
        bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=nrm * (0.68 + rnd.random() * 0.22), plane_no=nrm, clear_outer=True)
        edges = [e for e in bm.edges if e.is_boundary]
        if edges: bmesh.ops.holes_fill(bm, edges=edges, sides=0)
    me = bpy.data.meshes.new(name + 'Raw'); bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new(name + 'Raw', me); col.objects.link(o)
    me = baked(o, [('REMESH', {'mode': 'VOXEL', 'voxel_size': 0.03}), ('SMOOTH', {'factor': 0.5, 'iterations': 1})])   # keeps the flat breaks, softens their edges
    for v in me.vertices: v.co = Vector((v.co.x * squash[0], v.co.y * squash[1], v.co.z * squash[2]))
    me.update(); off = Vector((seed * 3.1, seed * 1.7, seed * 2.3)); depth = {}; curv = {}
    def rock_shade(v, what):
        p = v.co + off
        if what == 'move':
            lump = noise.fractal(p * 1.6, 0.5, 2.0, 3) * 0.035
            d, _ = noise.voronoi(p * 1.6, distance_metric='DISTANCE', exponent=2.5)
            crack = max(0.0, 0.05 - (d[1] - d[0])) / 0.05   # 1 right on the line between two cells
            depth[v.index] = crack; mv = v.normal * (lump - crack * crack * 0.06)
            if layers:   # bedding planes: each layer steps in a little from the one below
                saw = (v.co.z * 7 + noise.noise(p * 1.5) * 0.8) % 1.0; mv -= Vector((v.co.x, v.co.y, 0)) * layers * 0.05 * saw
            return mv
        if not curv:   # how far each point sits out from its neighbours: worn edges catch the light, hollows stay dark
            acc = [Vector() for _ in me.vertices]; cnt = [0] * len(me.vertices)
            for e in me.edges:
                a, b = e.vertices; acc[a] += me.vertices[b].co; acc[b] += me.vertices[a].co; cnt[a] += 1; cnt[b] += 1
            for w in me.vertices: curv[w.index] = w.normal.dot(w.co - acc[w.index] / max(1, cnt[w.index]))
        c = depth.get(v.index, 0); up = 0.5 + 0.5 * v.normal.z; edge = max(-1.0, min(1.0, curv[v.index] / 0.008))
        return (0.6 + 0.4 * up) * (1 - 0.45 * c * c) * (1 + 0.22 * edge) * (0.88 + 0.12 * noise.noise(p * 7)) * (0.92 + 0.08 * noise.noise(p * 0.8))
    hi = finish(name + 'Hi', me, rock_shade); me2 = decimated(hi.data.copy(), tris); bpy.data.objects.remove(hi)
    me2.color_attributes.active_color = me2.color_attributes.get('Col')
    o = bpy.data.objects.new(name, me2); col.objects.link(o); lo_copy(o, 0.2); return o

rock_sculpt('Rock', 7, 900, cuts=13)
rock_sculpt('Rock2', 21, 900, (1.35, 1.0, 0.62), 6, 1.0)   # a flatter, layered slab

# ---------- canyon ----------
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

def mesa_sculpt(name, seed, height, layers, profile, tris):
    """a butte or spire carved from a dense column: sandstone layers that each step in a little (ledges), deep vertical gullies,
    rough erosion and a scree skirt at the foot. profile(t) gives the radius at height fraction t. Colours: alternating light and
    dark layers, gullies in shade, ledge tops and the flat summit lighter"""
    bm = bmesh.new(); bmesh.ops.create_cone(bm, cap_ends=True, segments=48, radius1=1, radius2=1, depth=height, matrix=__import__('mathutils').Matrix.Translation((0, 0, height / 2)))
    me = bpy.data.meshes.new(name + 'Raw'); bm.to_mesh(me); bm.free(); o = bpy.data.objects.new(name + 'Raw', me); col.objects.link(o)
    me = baked(o, [('REMESH', {'mode': 'VOXEL', 'voxel_size': 0.022})])
    off = seed * 7.3; info = {}; nz = noise.noise
    for v in me.vertices:
        x, y, z = v.co; t = max(0.0, min(1.0, z / height)); a = math.atan2(y, x); ca, sa = math.cos(a), math.sin(a)
        band = t * layers + 0.5 * nz((t * 3 + off, 0.5, 0.5)) + 0.25 * nz((ca * 1.5 + off, sa * 1.5, t * 2))   # uneven layer thickness
        fr = band % 1.0; sm = lambda e0, e1, x: max(0.0, min(1.0, (x - e0) / (e1 - e0))) ** 2 * (3 - 2 * max(0.0, min(1.0, (x - e0) / (e1 - e0))))
        lip = sm(0.72, 0.8, fr) * (1 - sm(0.94, 1.0, fr))   # a thin hard band juts out near the top of each layer; the rest is sheer cliff
        g = max(0.0, nz((ca * 3.4 + off, sa * 3.4, z * 0.25))); gully = 0.24 * g ** 1.5
        rough = noise.fractal((ca * 9 + off, sa * 9, z * 0.8), 0.5, 2.0, 3) * 0.025   # vertical fluting from run-off
        f = profile(t) * (0.97 + 0.035 * lip - gully + rough) * (1 + 0.16 * nz((ca * 1.1 + off, sa * 1.1, 0.3)))   # broad lobes: not a perfect circle
        v.co.x, v.co.y = x * f, y * f
        info[v.index] = (int(band) % 2, gully, t, lip)
    me.update()
    def sh(v, what):
        if what == 'move': return Vector()
        odd, gully, t, lip = info[v.index]
        return (0.86 if odd else 1.0) * (1 + 0.08 * lip) * (1 - gully * 2.0) * (0.72 + 0.28 * max(0, v.normal.z)) * (0.82 + 0.18 * t) * (0.92 + 0.08 * nz(v.co * 5))
    hi = finish(name + 'Hi', me, sh); me2 = decimated(hi.data.copy(), tris); bpy.data.objects.remove(hi)
    me2.color_attributes.active_color = me2.color_attributes.get('Col'); o = bpy.data.objects.new(name, me2); col.objects.link(o)

skirt = lambda t: 0.35 * max(0, 1 - t / 0.12) ** 2   # scree piled round the foot
mesa_sculpt('Butte', 8, 1.55, 6, lambda t: 1.0 - 0.07 * t + skirt(t), 2600)
mesa_sculpt('Spire', 9, 2.8, 9, lambda t: (0.74 if t > 0.94 else 1.0 - 0.42 * t) + skirt(t), 2200)   # a hard cap stone on top
def saguaro_sculpt(name, seed):
    """one smooth body (Skin modifier, so the arms grow out of the trunk without seams), arms bending out and up, and ribs running
    along every limb: the rib angle is measured round the nearest bit of skeleton. Grooves dark, rib crests and the crown light"""
    sk = Skeleton(random.Random(seed), 0.46); sk.V = []; sk.R = []; sk.E = []
    def chain(pts, start=None):   # (x, y, z, radius) points joined in a line, from an existing point if given
        prev = start
        for p in pts:
            sk.V.append(p[:3]); sk.R.append(p[3]); i = len(sk.V) - 1
            if prev is not None: sk.E.append((prev, i))
            prev = i
        return prev
    chain([(0, 0, -0.3, 0.46), (0, 0, 1.2, 0.46), (0, 0, 2.2, 0.45), (0, 0, 2.9, 0.43), (0.01, 0, 4.0, 0.41), (0.02, 0, 4.9, 0.37), (0.02, 0, 5.15, 0.2)])
    chain([(0.55, 0.03, 2.25, 0.26), (0.85, 0.05, 2.45, 0.27), (0.98, 0.06, 2.85, 0.27), (1.0, 0.07, 3.6, 0.26), (0.99, 0.07, 4.05, 0.22), (0.98, 0.07, 4.2, 0.12)], 2)
    chain([(-0.5, -0.04, 2.95, 0.24), (-0.78, -0.06, 3.12, 0.25), (-0.88, -0.07, 3.5, 0.25), (-0.88, -0.08, 4.1, 0.22), (-0.87, -0.08, 4.25, 0.11)], 3)
    me = bpy.data.meshes.new(name + 'Skel'); me.from_pydata(sk.V, sk.E, []); o = bpy.data.objects.new(name + 'Skel', me); col.objects.link(o)
    md = o.modifiers.new('Skin', 'SKIN'); sv = me.skin_vertices[0].data
    for i, rr in enumerate(sk.R): sv[i].radius = (rr, rr)
    sv[0].use_root = True; md.branch_smoothing = 0.5
    me = baked(o, [('SUBSURF', {'levels': 3, 'render_levels': 3})])
    segs = [(Vector(sk.V[i]), Vector(sk.V[j])) for i, j in sk.E]; rib = {}
    for v in me.vertices:   # angle round the nearest segment, so ribs follow the arms too
        best = None
        for a0, a1 in segs:
            t = a1 - a0; u = max(0, min(1, (v.co - a0).dot(t) / t.length_squared)); c = a0 + t * u; d = (v.co - c).length
            if best is None or d < best[0]: best = (d, c, t.normalized())
        d, c, t = best; ref = Vector((0, 0, 1)) if abs(t.z) < 0.7 else Vector((1, 0, 0)); e1 = t.cross(ref).normalized(); e2 = t.cross(e1)
        w = v.co - c; rib[v.index] = math.cos(math.atan2(w.dot(e2), w.dot(e1)) * 12)
    zs = [v.co.z for v in me.vertices]; top = max(zs)
    def sh(v, what):
        k = rib[v.index]
        if what == 'move': return v.normal * k * 0.03
        return (0.62 + 0.3 * (0.5 + 0.5 * k)) * (0.8 + 0.2 * max(0, v.normal.z)) * (0.75 + 0.25 * min(1, (v.co.z + 0.3) / top)) * (0.94 + 0.06 * noise.noise(v.co * 6))
    hi = finish(name + 'Hi', me, sh); me2 = decimated(hi.data.copy(), 1600); bpy.data.objects.remove(hi)
    me2.color_attributes.active_color = me2.color_attributes.get('Col'); o = bpy.data.objects.new(name, me2); col.objects.link(o)

saguaro_sculpt('Saguaro', 5)

# ---------- forest floor ----------
def fern(name, seed, fronds=8):
    """a fern clump: arching fronds, each a thin stem with paired leaflets that grow longest a third of the way out and taper to the
    tip. Leaflets sweep forward, droop at the end and fold along the midrib, so the clump reads as feathery rather than as a few flat
    blades. The last two fronds are young ones, shorter and more upright. Dark at the heart, light at the tips"""
    rnd = random.Random(seed); m = Mesh(); up = Vector((0, 1, 0))
    def bez(a, b, c, t): return a * (1 - t) ** 2 + b * (2 * (1 - t) * t) + c * (t * t)
    for k in range(fronds):
        young = k >= fronds - 2; a = k / fronds * math.tau + (rnd.random() - 0.5) * 0.5
        L = (0.55 if young else 0.95) + rnd.random() * 0.35; rise = (0.6 if young else 0.42) + rnd.random() * 0.22
        d = Vector((math.cos(a), 0, math.sin(a))); side = Vector((-d.z, 0, d.x))
        P0, P1, P2 = d * 0.04 + up * 0.02, d * (L * 0.35) + up * (rise * 1.3), d * L + up * (rise * (0.55 if young else 0.22))
        N = 11; prev = None
        for j in range(N + 1):   # the stem: a thin ribbon
            t = j / N; c = bez(P0, P1, P2, t); w = 0.014 * (1 - 0.7 * t); kk = 0.35 + 0.45 * t
            row = (m.add(c - side * w, kk), m.add(c + side * w, kk))
            if prev: m.f.append((prev[0], prev[1], row[1], row[0]))
            prev = row
        for j in range(N):   # leaflet pairs
            t = 0.1 + 0.88 * (j + 0.5) / N; c = bez(P0, P1, P2, t); tang = (bez(P0, P1, P2, t + 0.01) - c).normalized()
            f = (t - 0.1) / 0.88; l = L * (0.05 + 0.27 * (4 * f * (1 - f)) ** 0.6 * (1 - 0.35 * f))
            for s in (-1, 1):
                dv = (side * (s * 0.85) + tang * 0.5).normalized(); wv = (tang - dv * tang.dot(dv)).normalized()
                ll = l * (0.9 + rnd.random() * 0.2); droop = 0.35 + 0.3 * f; k0 = (0.4 + 0.55 * t) * (0.93 + rnd.random() * 0.1)
                pt = lambda q, wq: c + dv * (ll * q) - up * (droop * ll * q * q + abs(wq) * ll * 0.3) + wv * (ll * wq)   # edges sit below the midrib
                b, tip, mid = m.add(c, k0 * 0.8), m.add(pt(1, 0), k0 * 1.08), m.add(pt(0.45, 0), k0)
                lft, rgt = m.add(pt(0.4, 0.22), k0 * 0.92), m.add(pt(0.4, -0.22), k0 * 0.92)
                fs = [(b, lft, mid), (b, mid, rgt), (lft, tip, mid), (mid, tip, rgt)]; m.f += fs if s < 0 else [q[::-1] for q in fs]   # every leaflet faces up
    make(name, m.v, m.f, m.k)

def flowers(name, seed, n=7):
    """a clump of wildflowers: curved three-sided stems with a leaf each and a rosette of leaves at the foot (one object, tinted
    green), cupped six-petal heads (another, tinted per clump) and a domed eye in each (a third, tinted gold)"""
    rnd = random.Random(seed); st = Mesh(); hd = Mesh(); ey = Mesh(); up = Vector((0, 1, 0))
    def leaf(m, base, dv, l, w, k):   # folded along its middle, drooping at the tip
        wv = Vector((-dv.z, 0, dv.x)).normalized() * w; mid = base + dv * (l * 0.45)
        b, t, M_ = m.add(base, k * 0.7), m.add(base + dv * l - up * (0.25 * l), k), m.add(mid, k)
        L_, R_ = m.add(mid + wv - up * (w * 0.4), k * 0.9), m.add(mid - wv - up * (w * 0.4), k * 0.9)
        m.f += [(b, L_, M_), (b, M_, R_), (L_, t, M_), (M_, t, R_)]
    for q in range(5):
        a = q / 5 * math.tau + rnd.random() * 0.5; leaf(st, Vector((0, 0.01, 0)), Vector((math.cos(a), 0.55, math.sin(a))).normalized(), 0.18 + rnd.random() * 0.06, 0.035, 0.75)
    for k in range(n):
        a = rnd.random() * math.tau; d = rnd.random() ** 0.5 * 0.22; h = 0.3 + rnd.random() * 0.25
        lean = Vector(((rnd.random() - 0.5) * 0.14, 0, (rnd.random() - 0.5) * 0.14))
        pts = [Vector((math.cos(a) * d, 0, math.sin(a) * d)) + lean * (s * s) + up * (h * s) for s in (0, 0.35, 0.7, 1)]
        rings = [[st.add(p + Vector((math.cos(e * 2.094), 0, math.sin(e * 2.094))) * (0.006 * (1 - 0.1 * i)), 0.5 + 0.13 * i) for e in range(3)] for i, p in enumerate(pts)]
        for i in range(3):
            for e in range(3): st.f.append((rings[i][e], rings[i + 1][e], rings[i + 1][(e + 1) % 3], rings[i][(e + 1) % 3]))   # faces outward
        la = rnd.random() * math.tau; leaf(st, pts[1], Vector((math.cos(la), 0.6, math.sin(la))).normalized(), 0.09, 0.022, 0.85)
        top = pts[-1]; nrm = (up + lean * 1.8).normalized(); u = nrm.cross(Vector((1, 0, 0))).normalized(); v = nrm.cross(u)
        R = 0.055 + rnd.random() * 0.03; spin = rnd.random() * math.tau; c0 = top + nrm * 0.008
        for p in range(6):   # each petal dips along its middle and lifts at the tip: together they make a shallow cup
            ang = spin + p / 6 * math.tau; dv = u * math.cos(ang) + v * math.sin(ang); wv = u * -math.sin(ang) + v * math.cos(ang)
            b, mm, t = hd.add(c0 + dv * (R * 0.12), 0.72), hd.add(c0 + dv * (R * 0.55) + nrm * (R * 0.08), 0.85), hd.add(c0 + dv * R + nrm * (R * 0.32), 1.0)
            l_, r_ = hd.add(c0 + dv * (R * 0.55) + wv * (R * 0.28) + nrm * (R * 0.18), 0.92), hd.add(c0 + dv * (R * 0.55) - wv * (R * 0.28) + nrm * (R * 0.18), 0.92)
            hd.f += [(b, mm, l_), (b, r_, mm), (l_, mm, t), (mm, r_, t)]   # top side up: the game lights these from above
        e0 = ey.add(top + nrm * (R * 0.3), 1.0); ring = [ey.add(top + nrm * 0.01 + (u * math.cos(e * 1.047) + v * math.sin(e * 1.047)) * (R * 0.28), 0.75) for e in range(6)]
        for e in range(6): ey.f.append((e0, ring[e], ring[(e + 1) % 6]))
    make(name + "Stems", st.v, st.f, st.k); make(name + "Heads", hd.v, hd.f, hd.k); make(name + "Eyes", ey.v, ey.f, ey.k)

# ---------- spectators ----------
def person_sculpt(name):
    """a standing spectator as one smooth body (Skin modifier on a stick figure, then subdivided), feet at 0, facing game +z; the
    game adds the head between collar and beanie. Shade 1 = jacket, which the game tints per person; trousers, boots and gloves stay
    dark whatever the jacket colour"""
    V, R, E, roots = [], [], [], []
    def chain(pts, start=None):   # (x, y, z, rx, ry) in Blender axes; game forward (+z) is Blender -y
        prev = start
        if start is None: roots.append(len(V))
        for p in pts:
            V.append(p[:3]); R.append(p[3:]); i = len(V) - 1
            if prev is not None: E.append((prev, i))
            prev = i
        return prev
    pelvis = chain([(0, 0, 0.86, 0.19, 0.14)]); chain([(0, 0, 1.12, 0.24, 0.16), (0, 0, 1.3, 0.26, 0.17)], pelvis)
    neck = chain([(0, 0, 1.43, 0.08, 0.08)], len(V) - 1)
    for sx in (-1, 1):
        chain([(sx * 0.1, 0, 0.8, 0.095, 0.095), (sx * 0.1, 0.01, 0.46, 0.08, 0.08), (sx * 0.1, 0, 0.12, 0.065, 0.065), (sx * 0.1, -0.11, 0.05, 0.06, 0.05)], pelvis)
        sh = chain([(sx * 0.2, 0, 1.36, 0.08, 0.08)], len(V) - 1 if False else 2)
        chain([(sx * 0.29, -0.01, 1.1, 0.07, 0.07), (sx * 0.31, -0.07, 0.86, 0.06, 0.06), (sx * 0.31, -0.08, 0.79, 0.045, 0.045)], sh)
    chain([(0, 0, 1.55, 0.19, 0.19), (0, 0, 1.63, 0.185, 0.185), (0, 0, 1.72, 0.1, 0.1)])   # beanie, its own piece (smoothing shrinks it, so radii are generous)
    me = bpy.data.meshes.new(name + 'Skel'); me.from_pydata(V, E, []); o = bpy.data.objects.new(name + 'Skel', me); col.objects.link(o)
    md = o.modifiers.new('Skin', 'SKIN'); sv = me.skin_vertices[0].data
    for i, rr in enumerate(R): sv[i].radius = rr
    for i in roots: sv[i].use_root = True
    md.branch_smoothing = 0.7
    me = baked(o, [('SUBSURF', {'levels': 2, 'render_levels': 2})])
    def shade(v, what):
        p = v.co
        if p.z > 1.5: k = 0.45 if p.z < 1.6 else 0.55                     # beanie: band, crown
        elif p.z < 0.13: k = 0.09                                          # boots
        elif abs(p.x) > 0.24 and p.z < 0.84: k = 0.2                       # gloves
        elif abs(p.x) > 0.2 and p.z > 0.84: k = 1.0                        # sleeves
        elif p.z < 0.83: k = 0.17                                          # trousers
        elif p.z > 1.39: k = 0.75                                          # collar
        else: k = 1.0                                                      # jacket
        if what == 'move': return v.normal * noise.noise(p * 14) * 0.008 if k == 1.0 else Vector()   # creases in the cloth
        return k * (0.9 + 0.1 * max(0, v.normal.z))
    hi = finish(name + 'Hi', me, shade); me2 = decimated(hi.data.copy(), 1000); bpy.data.objects.remove(hi)
    me2.color_attributes.active_color = me2.color_attributes.get('Col'); o = bpy.data.objects.new(name, me2); col.objects.link(o)

person_sculpt('Person')
fern('Fern', 10)
def wood_sculpt(name, sk, tris, axis, cut=None):
    """bark from a Skin skeleton, smoothed, grooved along the grain (axis 0 = lying along x, 2 = standing), optionally sawn flat at
    height cut with a pale top showing growth rings"""
    me = bpy.data.meshes.new(name + 'Skel'); me.from_pydata(sk.V, sk.E, []); o = bpy.data.objects.new(name + 'Skel', me); col.objects.link(o)
    md = o.modifiers.new('Skin', 'SKIN'); sv = me.skin_vertices[0].data
    for i, rr in enumerate(sk.R): sv[i].radius = (rr, rr)
    sv[0].use_root = True; md.branch_smoothing = 0.8
    me = baked(o, [('SUBSURF', {'levels': 2, 'render_levels': 2})])
    if cut is not None:   # saw it off: cut, fill, then rings inward so the top can carry growth rings
        bm = bmesh.new(); bm.from_mesh(me)
        bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, 0, cut), plane_no=(0, 0, 1), clear_outer=True)
        top = bmesh.ops.holes_fill(bm, edges=[e for e in bm.edges if e.is_boundary], sides=0)['faces']
        for k in range(4): top = bmesh.ops.inset_region(bm, faces=top, thickness=0.06, depth=0)['faces'] and top
        bmesh.ops.poke(bm, faces=top); bm.to_mesh(me); bm.free()
    rim = max((math.hypot(v.co.x, v.co.y) for v in me.vertices if cut is not None and v.co.z > cut - 1e-4), default=0)
    def sh(v, what):
        p = v.co; q = [p.x * 9, p.y * 9, p.z * 9]; q[axis] = p[axis] * 1.2; ridge = noise.noise(q)
        sawn = cut is not None and p.z > cut - 1e-4; rr = math.hypot(p.x, p.y)
        if what == 'move': return Vector() if sawn else v.normal * ridge * 0.045
        if sawn: return 0.6 if rr > rim - 0.03 else 0.82 + 0.1 * math.sin(rr * 70)
        return (0.55 + 0.45 * (0.5 + 0.5 * v.normal.z)) * (0.8 + 0.2 * ridge) * (0.9 + 0.1 * noise.noise(p * 3))
    hi = finish(name + 'Hi', me, sh); me2 = decimated(hi.data.copy(), tris); bpy.data.objects.remove(hi)
    me2.color_attributes.active_color = me2.color_attributes.get('Col'); o = bpy.data.objects.new(name, me2); col.objects.link(o); return o

def log_sculpt(name, seed):
    """a fallen trunk lying along x, about 5 m long, slightly crooked, with two broken branch stubs"""
    rnd = random.Random(seed); sk = Skeleton(rnd, 0.36); sk.V[0] = (-2.5, 0, 0.34)
    mid = sk.grow(0, (0, 0.06, 0.37), 0.34, 0.12); sk.grow(mid, (2.5, -0.05, 0.33), 0.29, 0.12)
    sk.grow(1, (-1.0, 0.75, 1.0), 0.05, 0.05); sk.grow(mid, (0.9, -0.7, 0.95), 0.05, 0.05)
    wood_sculpt(name, sk, 700, 0)

def stump_sculpt(name, seed):
    """a sawn stump with roots spreading out and down into the ground"""
    rnd = random.Random(seed); sk = Skeleton(rnd, 0.42); sk.V[0] = (0, 0, -0.15)
    base = sk.grow(0, (0, 0, 0.22), 0.4, 0.02); sk.grow(base, (0.03, 0, 0.8), 0.36, 0.04)
    for k in range(5):   # roots leave the trunk just above the ground and dive into it
        a = k / 5 * math.tau + rnd.random() * 0.6; d = 0.8 + rnd.random() * 0.35
        sk.grow(base, (math.cos(a) * d, math.sin(a) * d, -0.08), 0.09, 0.1)
    wood_sculpt(name, sk, 600, 2, 0.55)

log_sculpt('Log', 11)
stump_sculpt('Stump', 12)
flowers('Flower', 13)

# ---------- event props: bales, posts, heads, tents (Blender axes, z up; sizes match what the game used before) ----------
def from_bm(name, bm, shade):
    """bmesh to an exported object; shade(co, normal) gives each vertex its grey"""
    bm.normal_update(); me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    ca = me.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
    for v in me.vertices: k = max(0.0, min(1.0, shade(v.co, v.normal))); ca.data[v.index].color = (k, k, k * 0.97, 1)
    me.color_attributes.active_color = ca; me.materials.append(plain)
    for p in me.polygons: p.use_smooth = True
    o = bpy.data.objects.new(name, me); col.objects.link(o); return o

def box(bm, lo, hi, bevel=0.0, segs=2, cuts=0):
    r = bmesh.ops.create_cube(bm, size=1.0); vs = r['verts']
    for v in vs: v.co = Vector(tuple(lo[i] + (hi[i] - lo[i]) * (v.co[i] + 0.5) for i in range(3)))
    es = list({e for v in vs for e in v.link_edges})
    if cuts: bmesh.ops.subdivide_edges(bm, edges=es, cuts=cuts, use_grid_fill=True); vs = list(bm.verts); es = list(bm.edges)   # only used on a fresh bmesh
    if bevel: bmesh.ops.bevel(bm, geom=es + vs, offset=bevel, segments=segs, affect='EDGES', profile=0.5); return []   # bevel replaces the verts
    return vs

def bale(name):
    bm = bmesh.new(); box(bm, (-0.275, -0.575, -0.21), (0.275, 0.575, 0.21), 0.06, 2, 3)
    for v in bm.verts: v.co += v.normal * noise.noise(v.co * 18) * 0.005   # loose straw
    for y in (-0.3, 0.3): box(bm, (-0.285, y - 0.018, -0.22), (0.285, y + 0.018, 0.22), 0.01, 1)   # twine
    def sh(co, n):
        if abs(abs(co.y) - 0.3) < 0.02 and (abs(co.x) > 0.27 or abs(co.z) > 0.205): return 0.38
        return (0.78 + 0.22 * (0.5 + 0.5 * n.z)) * (0.88 + 0.12 * noise.noise((co.x * 30, co.y * 2.5, co.z * 30)))   # streaks along the bale
    from_bm(name, bm, sh)

def fence_post(name):
    bm = bmesh.new(); bmesh.ops.create_cone(bm, cap_ends=True, segments=8, radius1=0.07, radius2=0.06, depth=1.3, matrix=__import__('mathutils').Matrix.Translation((0, 0, 0.65)))
    bmesh.ops.bevel(bm, geom=[e for e in bm.edges if min(v.co.z for v in e.verts) > 1.29], offset=0.02, segments=2, affect='EDGES')
    from_bm(name, bm, lambda co, n: (0.75 + 0.25 * min(1, co.z / 1.3)) * (0.92 + 0.08 * noise.noise((co.x * 20, co.y * 20, co.z * 2))))

def marker(name):
    """roadside delineator: tapered post, top sloping back, a dark recessed band with a reflector; the game paints the post"""
    bm = bmesh.new(); vs = box(bm, (-0.08, -0.06, 0), (0.08, 0.06, 1.45))
    for v in vs:
        if v.co.z > 1: v.co.x *= 0.78; v.co.y *= 0.8; v.co.z += -0.08 if v.co.y > 0 else 0   # taper; top slopes back
    bmesh.ops.bevel(bm, geom=list(bm.edges), offset=0.012, segments=2, affect='EDGES')
    box(bm, (-0.066, -0.05, 1.02), (0.066, 0.05, 1.22))   # band (sits a touch proud; it is dark so reads as recessed)
    box(bm, (-0.035, -0.054, 1.07), (0.035, -0.045, 1.17))   # reflector, on the side that faces the road
    def sh(co, n):
        if 1.015 < co.z < 1.225 and abs(co.y) >= 0.044 and not (abs(co.x) <= 0.036 and co.y < -0.044 and 1.065 < co.z < 1.175): return 0.06
        if 1.015 < co.z < 1.225 and abs(co.x) > 0.06: return 0.06
        return 0.8 + 0.2 * min(1, co.z / 1.4)
    from_bm(name, bm, sh)

def head(name):
    bm = bmesh.new(); bmesh.ops.create_uvsphere(bm, u_segments=14, v_segments=10, radius=0.15)
    for v in bm.verts: v.co = Vector((v.co.x * 0.92, v.co.y * 0.98, v.co.z * 1.08 - (0.02 if v.co.z < -0.05 else 0))) + Vector((0, 0, 1.55))   # taller, a jaw
    bmesh.ops.create_icosphere(bm, subdivisions=1, radius=0.028, matrix=__import__('mathutils').Matrix.Translation((0, -0.145, 1.535)))   # nose (faces game +z)
    for sx in (-1, 1):
        r = bmesh.ops.create_icosphere(bm, subdivisions=1, radius=0.032, matrix=__import__('mathutils').Matrix.Translation((sx * 0.138, 0.005, 1.55)))
        for v in r['verts']: v.co.x = sx * 0.138 + (v.co.x - sx * 0.138) * 0.5
    from_bm(name, bm, lambda co, n: 0.82 + 0.18 * (0.5 + 0.5 * n.z))

def tent(name):
    """event gazebo: a peaked roof whose fabric sags between the corner ribs, a scalloped valance, legs with feet and braces"""
    S = 1.6; N = 12; bm = bmesh.new(); g = {}
    for i in range(N + 1):
        for j in range(N + 1):
            x = -S + 2 * S * i / N; y = -S + 2 * S * j / N; m = max(abs(x), abs(y)); o = min(abs(x), abs(y))
            sag = 0.07 * (1 - (o / m) ** 2) * (m / S) if m > 0 else 0
            g[i, j] = bm.verts.new((x, y, 2.4 + 0.75 * (1 - m / S) - sag))
    for i in range(N):
        for j in range(N): bm.faces.new((g[i, j], g[i + 1, j], g[i + 1, j + 1], g[i, j + 1]))
    from_bm(name + 'Roof', bm, lambda co, n: 0.75 + 0.25 * min(1, (co.z - 2.4) / 0.75))
    bm = bmesh.new(); K = 40; ring = []
    for k in range(K):   # round the square edge
        t = k / K * 4; side = int(t); u = t - side; c = [(-S, -S), (S, -S), (S, S), (-S, S), (-S, -S)]
        p = (c[side][0] + (c[side + 1][0] - c[side][0]) * u, c[side][1] + (c[side + 1][1] - c[side][1]) * u)
        drop = 0.26 + 0.05 * abs(math.sin(u * math.pi * 4))
        ring.append((bm.verts.new((p[0], p[1], 2.42)), bm.verts.new((p[0], p[1], 2.42 - drop))))
    for k in range(K):
        a, b = ring[k], ring[(k + 1) % K]; bm.faces.new((a[0], b[0], b[1], a[1]))
    from_bm(name + 'Valance', bm, lambda co, n: 0.85 + 0.15 * (co.z - 2.1) / 0.32)
    bm = bmesh.new()
    for lx in (-1.55, 1.55):
        for ly in (-1.55, 1.55):
            box(bm, (lx - 0.03, ly - 0.03, 0), (lx + 0.03, ly + 0.03, 2.42), 0.008, 1)
            box(bm, (lx - 0.09, ly - 0.09, 0), (lx + 0.09, ly + 0.09, 0.02))   # foot plate
            for dx, dy in ((-math.copysign(1, lx), 0), (0, -math.copysign(1, ly))):   # braces up to the roof edge
                p0 = Vector((lx, ly, 2.0)); p1 = Vector((lx + dx * 0.45, ly + dy * 0.45, 2.4)); d = p1 - p0
                r = bmesh.ops.create_cone(bm, cap_ends=False, segments=6, radius1=0.015, radius2=0.015, depth=d.length,
                    matrix=__import__('mathutils').Matrix.Translation((p0 + p1) / 2) @ d.to_track_quat('Z', 'Y').to_matrix().to_4x4())
    from_bm(name + 'Legs', bm, lambda co, n: 0.8 + 0.2 * min(1, co.z / 2.4))

bale('Bale'); fence_post('FencePost'); marker('Marker'); head('Head'); tent('Tent')

if OUT:
    bpy.ops.object.select_all(action='DESELECT')
    for o in col.objects: o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=os.path.abspath(OUT), export_format='GLB', use_selection=True, export_apply=True,
                              export_materials='NONE', export_vertex_color='ACTIVE', export_normals=False, export_yup=True)
    print('EXPORTED', os.path.abspath(OUT))
