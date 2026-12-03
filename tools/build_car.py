# Builds the Skidline rally car in Blender and exports it to models/car.glb.
# Early-80s box-flared rally coupe in the spirit of the Audi Quattro (no badges or branding).
# Run in a Blender window (Scripting tab > Run) or headless:
#   blender --background --python tools/build_car.py
# Game axes: x across (+x = car's left), y up, z forward. Blender is z-up, so a game point (x, y, z) is Blender (x, -z, y);
# the glTF exporter turns it back. Wheels, door numbers and the roof number stay in the game code (they spin, steer or get printed).
import bpy, bmesh, math, os

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'models', 'car.glb') if '__file__' in dir() else None

def G(x, y, z):            # game coordinates to Blender
    return (x, -z, y)

# ---------- scene and materials ----------
bpy.ops.object.select_all(action='SELECT'); bpy.ops.object.delete()
for m in list(bpy.data.materials):
    if m.users == 0: bpy.data.materials.remove(m)
col = bpy.data.collections.get('Skidline car') or bpy.data.collections.new('Skidline car')
if col.name not in bpy.context.scene.collection.children: bpy.context.scene.collection.children.link(col)

def mat(name, rgb, rough=0.5, metal=0.0, emit=None):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True; m.diffuse_color = (*rgb, 1)   # viewport colour too, so the car looks right in Blender's solid view
    p = m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = (*rgb, 1); p.inputs['Roughness'].default_value = rough; p.inputs['Metallic'].default_value = metal
    if emit: p.inputs['Emission Color'].default_value = (*emit, 1); p.inputs['Emission Strength'].default_value = 1.0
    return m
# names matter: the game swaps each one for its own material (paint takes the chosen car colour, Brake lights up)
M = {'Paint': mat('Paint', (0.9, 0.3, 0.05), 0.3), 'Glass': mat('Glass', (0.01, 0.015, 0.02), 0.05, 0.2), 'Black': mat('Black', (0.01, 0.01, 0.012), 0.6),
     'White': mat('White', (0.88, 0.85, 0.79), 0.3), 'Chrome': mat('Chrome', (0.6, 0.62, 0.64), 0.2, 1.0), 'Lamp': mat('Lamp', (1, 0.95, 0.8), 0.2, 0, (1, 0.95, 0.8)),
     'Indicator': mat('Indicator', (1, 0.6, 0.2), 0.3, 0, (1, 0.5, 0.1)), 'Brake': mat('Brake', (0.2, 0.01, 0.01), 0.4, 0, (1, 0.1, 0.05))}

def new_obj(name, bm, mats):
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    for m in mats: me.materials.append(M[m])
    for p in me.polygons: p.use_smooth = True
    o = bpy.data.objects.new(name, me); col.objects.link(o); return o

def bevel(o, width=0.015, segs=3, angle=35):
    b = o.modifiers.new('Bevel', 'BEVEL'); b.width = width; b.segments = segs; b.limit_method = 'ANGLE'
    b.angle_limit = math.radians(angle); b.harden_normals = True; b.profile = 0.6
    return b

# ---------- lower body: lofted cross-sections ----------
# each station: z, half width, bottom, shoulder height, deck height at the centre line
def lerp(a, b, t): return a + (b - a) * t
def deck(z):  # top of the body along its length: bonnet rises to the cowl, a flat waist under the cabin, the boot lid behind
    pts = [(2.24, 0.75), (2.18, 0.80), (2.05, 0.825), (0.98, 0.875), (-1.70, 0.95), (-2.10, 0.94), (-2.24, 0.88)]
    for (za, ya), (zb, yb) in zip(pts, pts[1:]):
        if zb <= z <= za: return lerp(ya, yb, (za - z) / (za - zb))
    return pts[-1][1]
def half_width(z):   # box flares front and rear, slimmer doors between, with sloped ends
    if z >= 0.80 or z <= -0.86: base = 0.95
    elif z >= 0.62: base = lerp(0.875, 0.95, (z - 0.62) / 0.18)
    elif z <= -0.62: base = lerp(0.875, 0.95, (-0.62 - z) / 0.24)
    else: base = 0.875
    if z > 2.12: base = lerp(0.95, 0.82, (z - 2.12) / 0.12)     # rounded nose corners
    if z < -2.12: base = lerp(0.95, 0.84, (-2.12 - z) / 0.12)
    return base
def bottom(z):
    return 0.30 if -2.12 < z < 2.12 else lerp(0.30, 0.38, (abs(z) - 2.12) / 0.12)

stations = [2.24, 2.22, 2.18, 2.12, 2.0, 1.75, 1.5, 1.33, 1.1, 0.9, 0.80, 0.70, 0.62, 0.3, 0.0, -0.3, -0.62, -0.74, -0.86, -1.1, -1.33, -1.6, -1.70, -1.9, -2.05, -2.12, -2.18, -2.22, -2.24]
def section(z):
    hw, b, top = half_width(z), bottom(z), deck(z); sh = top - 0.025
    half = [(0, b), (hw - 0.05, b), (hw, b + 0.06), (hw, sh - 0.035), (hw - 0.025, sh), (hw * 0.55, top - 0.004)]
    ring = half + [(0, top)] + [(-x, y) for x, y in reversed(half[1:])]   # right side, crown, left side back down
    return [G(x, y, z) for x, y in ring]

bm = bmesh.new(); rings = []
for z in stations: rings.append([bm.verts.new(p) for p in section(z)])
n = len(rings[0])
for a, b in zip(rings, rings[1:]):
    for i in range(n): bm.faces.new((a[i], a[(i + 1) % n], b[(i + 1) % n], b[i]))
bm.faces.new(rings[0]); bm.faces.new(list(reversed(rings[-1])))
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
body = new_obj('Body', bm, ['Paint', 'Black'])

# wheel openings: cut with cylinders whose faces become the black arch liners
for zc in (1.33, -1.33):
    bpy.ops.mesh.primitive_cylinder_add(vertices=40, radius=0.43, depth=2.4, location=G(0, 0.37, zc), rotation=(0, math.pi / 2, 0))
    cut = bpy.context.active_object; cut.name = 'ArchCut'; cut.data.materials.append(M['Black'])
    m = body.modifiers.new('Arch', 'BOOLEAN'); m.object = cut; m.operation = 'DIFFERENCE'; m.solver = 'EXACT'
    if hasattr(m, 'material_mode'): m.material_mode = 'TRANSFER'
    cut.hide_set(True); cut.hide_render = True
bevel(body, 0.018, 3, 30)

# ---------- glasshouse: upright screen, flat roof, long rear window; sides lean in ----------
def cw(y): return 0.80 - (y - 0.885) * 0.42           # half width of the cabin at height y (tumblehome)
prof = [(0.98, 0.875), (0.20, 1.34), (-0.45, 1.35), (-0.82, 1.36), (-1.70, 0.95)]   # (z, y) along the top
base_b = lambda z: lerp(0.875, 0.95, (0.98 - z) / 2.68)
bm = bmesh.new()
top = [[bm.verts.new(G(s * cw(y), y, z)) for s in (1, -1)] for z, y in prof]
bz = -0.45; bb = [bm.verts.new(G(s * cw(base_b(bz)), base_b(bz), bz)) for s in (1, -1)]   # B pillar foot on the belt line
faces = {}
faces['screen'] = bm.faces.new((top[0][0], top[0][1], top[1][1], top[1][0]))
faces['roof1'] = bm.faces.new((top[1][0], top[1][1], top[2][1], top[2][0]))
faces['roof2'] = bm.faces.new((top[2][0], top[2][1], top[3][1], top[3][0]))
faces['rear'] = bm.faces.new((top[3][0], top[3][1], top[4][1], top[4][0]))
side = {}
for k, s in ((0, 'R'), (1, 'L')):
    side['front' + s] = bm.faces.new((top[0][k], top[1][k], top[2][k], bb[k]))
    side['quarter' + s] = bm.faces.new((bb[k], top[2][k], top[3][k], top[4][k]))
bm.faces.new((top[0][0], bb[0], top[4][0], top[4][1], bb[1], top[0][1]))   # floor, hidden inside the body
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
for f in bm.faces: f.material_index = 0   # paint
faces['roof1'].material_index = faces['roof2'].material_index = 2   # white roof carries the number
for key, thick in (('screen', 0.05), ('rear', 0.06)):
    r = bmesh.ops.inset_individual(bm, faces=[faces[key]], thickness=thick, depth=-0.004)
    faces[key].material_index = 1
for key, thick in (('frontR', 0.045), ('frontL', 0.045), ('quarterR', 0.10), ('quarterL', 0.10)):   # broad C pillar
    bmesh.ops.inset_individual(bm, faces=[side[key]], thickness=thick, depth=-0.006)
    side[key].material_index = 1
cab = new_obj('Cabin', bm, ['Paint', 'Glass', 'White'])
bevel(cab, 0.012, 2, 25)

# ---------- trim and details ----------
def box(name, w, h, d, at, m, r=0.02, segs=2):
    bpy.ops.mesh.primitive_cube_add(size=1, location=G(*at)); o = bpy.context.active_object; o.name = name
    o.scale = (w, d, h); bpy.ops.object.transform_apply(scale=True)
    o.data.materials.append(M[m]); bpy.ops.object.shade_smooth()
    for c in o.users_collection: c.objects.unlink(o)
    col.objects.link(o)
    if r > 0: bevel(o, r, segs, 60)
    return o
def cyl(name, r, depth, at, m, axis='z', verts=24):
    rot = {'z': (math.pi / 2, 0, 0), 'x': (0, math.pi / 2, 0)}[axis]   # game z is Blender -y
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=r, depth=depth, location=G(*at), rotation=rot)
    o = bpy.context.active_object; o.name = name; o.data.materials.append(M[m]); bpy.ops.object.shade_smooth()
    for c in o.users_collection: c.objects.unlink(o)
    col.objects.link(o); bevel(o, 0.006, 2, 50); return o

box('BumperF', 1.96, 0.22, 0.26, (0, 0.42, 2.18), 'Black', 0.05, 3)
box('BumperR', 1.96, 0.22, 0.24, (0, 0.42, -2.18), 'Black', 0.05, 3)
box('Grille', 1.56, 0.22, 0.03, (0, 0.62, 2.245), 'Black', 0.008)
for y in (0.58, 0.66): box('Slat', 0.46, 0.012, 0.02, (0, y, 2.262), 'Chrome', 0.004)
for s in (1, -1):
    for x in (0.38, 0.6): box('Headlamp', 0.2, 0.14, 0.03, (s * x, 0.62, 2.25), 'Lamp', 0.01)
    box('Indicator', 0.1, 0.14, 0.03, (s * 0.765, 0.62, 2.245), 'Indicator', 0.01)
    box('Mirror', 0.08, 0.1, 0.16, (s * 0.9, 1.0, 0.86), 'Black', 0.03)
    box('MirrorArm', 0.08, 0.03, 0.04, (s * 0.85, 0.95, 0.86), 'Black', 0.01)
    box('Handle', 0.03, 0.03, 0.12, (s * 0.885, 0.82, -0.42), 'Black', 0.01)
    box('MudFlap', 0.03, 0.3, 0.3, (s * 0.9, 0.28, -1.86), 'Black', 0.012)
    box('Sill', 0.05, 0.1, 1.3, (s * 0.88, 0.35, 0), 'Black', 0.02)
box('TailBand', 1.8, 0.2, 0.03, (0, 0.72, -2.245), 'Brake', 0.01)
for y in (0.69, 0.75): box('Rib', 1.8, 0.008, 0.02, (0, y, -2.262), 'Black', 0.003)
box('Spoiler', 1.5, 0.04, 0.12, (0, 0.965, -2.0), 'Black', 0.015)
box('LampPod', 1.3, 0.2, 0.16, (0, 0.91, 1.86), 'Black', 0.04)
for x in (-0.47, -0.16, 0.16, 0.47):
    cyl('PodLamp', 0.085, 0.05, (x, 0.91, 1.95), 'Lamp', 'z')
    cyl('PodRing', 0.1, 0.03, (x, 0.91, 1.945), 'Chrome', 'z')
cyl('Exhaust', 0.055, 0.22, (0.6, 0.3, -2.27), 'Chrome', 'z', 16)

# ---------- export ----------
if OUT:
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    bpy.ops.object.select_all(action='DESELECT')
    for o in col.objects:
        if o.visible_get(): o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', use_selection=True, export_apply=True, export_materials='EXPORT', export_yup=True)
    print('EXPORTED', os.path.abspath(OUT))
