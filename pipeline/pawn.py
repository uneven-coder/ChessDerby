import bpy, bmesh, sys, math, random
from mathutils import Vector

BODY = [(0, 0), (0.72, 0), (0.74, 0.05), (0.71, 0.12), (0.62, 0.16), (0.58, 0.22), (0.46, 0.28), (0.38, 0.42),
        (0.30, 0.8), (0.25, 1.25), (0.24, 1.46), (0.40, 1.48), (0.43, 1.55), (0.37, 1.62), (0.26, 1.66), (0.25, 1.74)]
BODY += [(0.34 * math.sin(a), 2.0 - 0.34 * math.cos(a)) for a in [0.87 + 0.12 * i for i in range(25) if 0.87 + 0.12 * i <= math.pi]]
BODY += [(0, 2.34)]
EAR = [(0, 0), (0.15, 0.04), (0.19, 0.2), (0.16, 0.4), (0.08, 0.58), (0, 0.7)]
EAR_X, EAR_TILT, EAR_SCALE = 0.15, 0.10, (0.70, 0.5, 0.72)
COLOURS = {"white": ((0.84, 0.84, 0.87), (0.62, 0.62, 0.68)), "black": ((0.30, 0.30, 0.33), (0.17, 0.17, 0.20))}
REST = (0.0, 0.0, 0.0, 0.0)
IDLE_SECONDS, IDLE_LOOPS, TRANSITION = 8, 3, 4
GESTURES = [
    (0.08, 0.02, 0.2, (0.5, -0.3, 0, 0)), (0.08, 0.02, 0.2, (0, 0, 0.5, -0.3)),
    (0.5, 1.1, 0.6, (0.55, -0.1, 0.55, -0.1)), (0.25, 1.0, 0.35, (-0.3, 0.3, -0.3, 0.3)),
    (0.3, 1.2, 0.4, (-0.25, 0.3, 0.45, -0.35)), (0.3, 1.2, 0.4, (0.45, -0.35, -0.25, 0.3)),
    (0.12, 0.5, 0.3, (0.15, -0.8, 0.15, -0.8)), (0.6, 0.3, 0.6, (0.3, 0.15, 0, 0)), (0.6, 0.3, 0.6, (0, 0, 0.3, 0.15)),
]
HOLD = {"hover": (-0.25, 0.25, -0.25, 0.25), "drag": (0.5, -0.2, 0.5, -0.2), "attack": (0.12, -0.85, 0.12, -0.85)}
LOOP_SECONDS = {"hover": 2.0, "drag": 1.5, "attack": 2.0}


def linear(rgb):
    return tuple(c ** 2.2 for c in rgb) + (1,)


def toon(base, shade):
    mat = bpy.data.materials.new("Toon")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    diff, to_rgb, bw = (nt.nodes.new(t) for t in ("ShaderNodeBsdfDiffuse", "ShaderNodeShaderToRGB", "ShaderNodeRGBToBW"))
    ramp, emit, end = (nt.nodes.new(t) for t in ("ShaderNodeValToRGB", "ShaderNodeEmission", "ShaderNodeOutputMaterial"))
    ramp.color_ramp.interpolation = "CONSTANT"
    ramp.color_ramp.elements[0].color = shade
    ramp.color_ramp.elements[1].position = 0.28
    ramp.color_ramp.elements[1].color = base
    for a, b in ((diff.outputs["BSDF"], to_rgb.inputs["Shader"]), (to_rgb.outputs["Color"], bw.inputs["Color"]),
                 (bw.outputs["Val"], ramp.inputs["Fac"]), (ramp.outputs["Color"], emit.inputs["Color"]),
                 (emit.outputs["Emission"], end.inputs["Surface"])):
        nt.links.new(a, b)
    return mat


def turned(name, profile):
    points = [profile[0]]
    for (x0, y0), (x1, y1) in zip(profile, profile[1:]):
        n = max(1, math.ceil(math.hypot(x1 - x0, y1 - y0) / 0.03))
        points += [(x0 + (x1 - x0) * k / n, y0 + (y1 - y0) * k / n) for k in range(1, n + 1)]
    bm = bmesh.new()
    verts = [bm.verts.new((r, 0, z)) for r, z in points]
    for a, b in zip(verts, verts[1:]):
        bm.edges.new((a, b))
    bmesh.ops.spin(bm, geom=list(bm.verts) + list(bm.edges), cent=(0, 0, 0), axis=(0, 0, 1), angle=math.tau, steps=96)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    for poly in mesh.polygons:
        poly.use_smooth = True
    return obj


def smooth(x):
    x = min(1.0, max(0.0, x))
    return x * x * (3 - 2 * x)


def gesture(t, start, rise, hold, fall, vector):
    if t < start or t > start + rise + hold + fall:
        return REST
    if t < start + rise:
        level = smooth((t - start) / rise)
    elif t < start + rise + hold:
        level = 1.0
    else:
        level = 1.0 - smooth((t - start - rise - hold) / fall)
    return tuple(level * v for v in vector)


def add(*poses):
    return tuple(sum(values) for values in zip(*poses))


def idle_schedule(seed):
    rng = random.Random(seed)
    when, plan = 0.6, []
    while True:
        index = rng.randrange(len(GESTURES))
        rise, hold, fall, vector = GESTURES[index]
        if when + rise + hold + fall > IDLE_SECONDS - 0.6:
            return plan
        plan.append((when, rise, hold, fall, vector))
        if index < 2 and rng.random() < 0.4:
            plan.append((when + 0.35, rise, hold, fall, vector))
        when += rise + hold + fall + rng.uniform(-0.2, 1.8)


def state_pose(state, t):
    base = HOLD[state]
    if state == "hover":
        return add(base, gesture(t, 0.5, 0.1, 0.1, 0.25, (0.3, -0.2, 0, 0)), gesture(t, 1.3, 0.1, 0.1, 0.25, (0, 0, 0.3, -0.2)))
    if state == "drag":
        wobble = math.tau * 2 * t / LOOP_SECONDS[state]
        return add(base, (0.05 * math.sin(wobble), 0.03 * math.sin(wobble + 1), 0.05 * math.sin(wobble + 2.4), 0.03 * math.sin(wobble + 3.4)))
    return add(base, gesture(t, 0.6, 0.1, 0.25, 0.25, (0, 0.5, 0, 0)), gesture(t, 1.3, 0.1, 0.2, 0.25, (0, 0, 0, 0.45)))


def clips(fps):
    out = {}
    for n in range(IDLE_LOOPS):
        plan = idle_schedule(n + 1)
        out["idle" if n == 0 else f"idle-{n + 1}"] = [add(REST, *(gesture(i / fps, *g) for g in plan)) for i in range(IDLE_SECONDS * fps)]
    for state, hold in HOLD.items():
        ramp = [smooth((i + 1) / (TRANSITION + 1)) for i in range(TRANSITION)]
        out[f"{state}-in"] = [tuple(level * h for h in hold) for level in ramp]
        out[state] = [state_pose(state, i / fps) for i in range(round(LOOP_SECONDS[state] * fps))]
        out[f"{state}-out"] = [tuple(level * h for h in hold) for level in reversed(ramp)]
    return out


def camera(center, scale, elevation, distance=8.0):
    data = bpy.data.cameras.new("PieceCam")
    data.type = "ORTHO"
    data.ortho_scale = scale
    cam = bpy.data.objects.new("PieceCam", data)
    bpy.context.scene.collection.objects.link(cam)
    cam.location = center + Vector((0, -distance * math.cos(elevation), distance * math.sin(elevation)))
    cam.rotation_euler = (math.pi / 2 - elevation, 0, 0)
    bpy.context.scene.camera = cam


def main():
    side, out, width, height, fps = sys.argv[sys.argv.index("--") + 1:]
    scene = bpy.context.scene
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj)
    scene.view_settings.view_transform = "Standard"

    mat = toon(*map(linear, COLOURS[side]))
    body = turned("Pawn", BODY)
    body.data.materials.append(mat)
    ears = []
    for sign in (-1, 1):
        ear = turned("Ear", EAR)
        ear.scale = EAR_SCALE
        ear.location = (sign * EAR_X, 0.02, 2.12)
        ear.data.materials.append(mat)
        ear.parent = body
        ears.append((ear, sign))

    sun_data = bpy.data.lights.new("Sun", "SUN")
    sun_data.energy, sun_data.use_shadow = 3.0, False
    sun = bpy.data.objects.new("Sun", sun_data)
    scene.collection.objects.link(sun)
    sun.rotation_euler = (math.radians(55), 0, math.radians(-35))

    camera(Vector((0, 0, 1.5)), 3.4, 0.22)
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.film_transparent = True
    scene.eevee.taa_render_samples = 32
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.resolution_x, scene.render.resolution_y = int(width), int(height)

    for clip, poses in clips(int(fps)).items():
        for index, pose in enumerate(poses):
            for (ear, sign), (tilt, pitch) in zip(ears, (pose[0:2], pose[2:4])):
                ear.rotation_euler = (pitch, sign * (EAR_TILT + tilt), 0)
            scene.render.filepath = f"{out}/{clip}/{index + 1:04d}.png"
            bpy.ops.render.render(write_still=True)
    print("PAWN_OK", side)


main()
