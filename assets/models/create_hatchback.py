import bpy
import math
import os

bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete(use_global=False)
bpy.context.scene.unit_settings.system = 'METRIC'
bpy.context.scene.unit_settings.scale_length = 1.0

def material(name, color, metallic=0.0, roughness=0.45):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = (*color, 1)
    mat.use_nodes = True
    shader = mat.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value = (*color, 1)
    shader.inputs['Metallic'].default_value = metallic
    shader.inputs['Roughness'].default_value = roughness
    return mat

paint = material('Teal paint', (0.055, 0.32, 0.38), 0.55, 0.3)
glass = material('Dark blue windows', (0.025, 0.085, 0.11), 0.25, 0.24)
trim = material('Dark trim', (0.025, 0.03, 0.035), 0.1)
metal = material('Machined metal', (0.48, 0.53, 0.55), 0.75, 0.3)
rubber = material('Rubber', (0.025, 0.028, 0.03), 0, 0.8)
light = material('Headlamps', (0.8, 0.88, 0.78), 0.2)
red = material('Tail lamps', (0.65, 0.025, 0.015))
gold = material('Oil', (0.8, 0.46, 0.06), 0.15)
blue = material('Battery', (0.05, 0.19, 0.28))

def box(center, size, mat, bevel=0.05):
    bpy.ops.mesh.primitive_cube_add(size=1, location=center)
    obj = bpy.context.object
    obj.dimensions = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel:
        mod = obj.modifiers.new('Rounded edges', 'BEVEL')
        mod.width = bevel
        mod.segments = 3
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier=mod.name)
    obj.data.materials.append(mat)
    return obj

def cylinder(center, radius, depth, mat, axis='Z'):
    bpy.ops.mesh.primitive_cylinder_add(vertices=32, radius=radius, depth=depth, location=center, rotation=(math.pi/2, 0, 0) if axis == 'Y' else (0, 0, 0))
    obj = bpy.context.object
    obj.data.materials.append(mat)
    for poly in obj.data.polygons:
        poly.use_smooth = len(poly.vertices) == 4
    return obj

def shape(name, verts, faces, mat):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    return obj

def assembly(name, parts):
    bpy.ops.object.select_all(action='DESELECT')
    for obj in parts:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    obj = bpy.context.object
    obj.name = name
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return obj

body = [box((0,0,0.69), (3.45,1.55,0.55), paint, 0.18), box((0,0,0.43),(3.5,1.57,0.16),trim,0.07)]
verts = [(-1.32,-0.68,0.91),(0.75,-0.68,0.91),(0.35,-0.57,1.57),(-1.04,-0.57,1.57),(-1.32,0.68,0.91),(0.75,0.68,0.91),(0.35,0.57,1.57),(-1.04,0.57,1.57)]
body.append(shape('Cabin', verts, [(0,1,2,3),(4,7,6,5),(0,4,5,1),(3,2,6,7),(1,5,6,2),(0,3,7,4)], glass))
body += [box((-0.35,0,1.59),(1.42,1.16,0.08),paint), box((-0.35,-0.69,1.22),(0.08,0.045,0.6),paint),box((-0.35,0.69,1.22),(0.08,0.045,0.6),paint)]
for y in (-0.55,0.55):
    body += [box((1.72,y,0.83),(0.12,0.34,0.16),light,0.035), box((-1.72,y,0.85),(0.12,0.3,0.19),red,0.035)]
for y in (-0.79,0.79):
    body += [box((-0.25,y,0.82),(0.28,0.03,0.035),metal,0.01),box((0.75,y,0.82),(0.28,0.03,0.035),metal,0.01)]
body += [box((1.75,0,0.57),(0.06,0.75,0.18),trim,0.02)]
assembly('body_shell', body)
assembly('engine', [box((1.0,0,0.91),(0.7,0.7,0.42),metal),box((1.0,0,1.15),(0.53,0.55,0.12),trim),cylinder((1.1,0,1.24),0.07,0.05,gold)])
assembly('oil_filter',[cylinder((1.15,-0.49,0.55),0.14,0.3,light)])
assembly('oil',[cylinder((1.13,0.48,0.53),0.15,0.2,gold),cylinder((1.13,0.48,0.65),0.08,0.05,trim)])
assembly('brakes',[cylinder((1.1,-0.76,0.42),0.3,0.07,metal,'Y'),box((1.34,-0.79,0.42),(0.16,0.12,0.25),red)])
for name,x,y in [('wheel_fl',1.1,0.85),('wheel_fr',1.1,-0.85),('wheel_rl',-1.1,0.85),('wheel_rr',-1.1,-0.85)]:
    parts = [cylinder((x,y,0.42),0.42,0.25,rubber,'Y'),cylinder((x,y + (-0.13 if y < 0 else 0.13),0.42),0.24,0.025,metal,'Y'),cylinder((x,y + (-0.15 if y < 0 else 0.15),0.42),0.08,0.03,trim,'Y')]
    assembly(name,parts)
assembly('battery',[box((0.55,0.48,0.88),(0.4,0.32,0.34),blue),box((0.55,0.48,1.07),(0.42,0.34,0.05),trim),cylinder((0.46,0.48,1.12),0.035,0.06,red),cylinder((0.65,0.48,1.12),0.035,0.06,metal)])
bpy.ops.export_scene.gltf(filepath=os.path.join(os.path.dirname(os.path.abspath(__file__)), 'hatchback.glb'), export_format='GLB', export_yup=True)
