"""Run blender -b -t 4 --python-exit-code 1 -P scripts/characters/export_glb.py."""
from pathlib import Path
import sys

import bpy
from mathutils import Vector

HERE = Path(__file__).resolve().parent
OUTPUT = HERE.parents[1] / 'client/public/characters'
sys.path.insert(0, str(HERE))
import render


def export(role):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    render.character(role, 0, Vector((0, 0, 0)))
    for mat in bpy.data.materials:
        # Both sides of the cloth, fine strands and metallic trim are visible.
        mat.use_backface_culling = False
    bpy.context.view_layer.update()
    path = OUTPUT / (role + '.glb')
    result = bpy.ops.export_scene.gltf(
        filepath=str(path), export_format='GLB', export_yup=True,
        export_lights=False, export_cameras=False, export_animations=False,
        export_texcoords=True, export_image_format='AUTO',
        export_shared_accessors=True,
    )
    if 'FINISHED' not in result:
        raise RuntimeError(f'Failed to export {path}')
    print(f'{path.name}   {path.stat().st_size:,} bytes')


if __name__ == '__main__':
    OUTPUT.mkdir(parents=True, exist_ok=True)
    for role in render.ROLES:
        export(role)
