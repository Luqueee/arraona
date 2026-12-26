"""Finish the OUTPISTON Supra export without re-encoding its meshes or textures."""

import json
import struct
from pathlib import Path


def fit_car(path: Path):
    data = path.read_bytes()
    size = struct.unpack_from('<I', data, 12)[0]
    doc = json.loads(data[20 : 20 + size])
    nodes = doc['nodes']
    roots = doc['scenes'][doc.get('scene', 0)]['nodes']
    by_name = {node['name']: node for node in nodes}

    def attach(parent, node):
        parent.append(len(nodes))
        nodes.append(node)

    # The donor has both reflector housings but only the two left projector bulbs.
    body = by_name['body']['children']
    bulbs = [nodes[i] for i in body if 'mesh' in nodes[i] and any(
        doc['materials'][p['material']]['name'] == 'lamp_head' for p in doc['meshes'][nodes[i]['mesh']]['primitives']
    )]
    if len(bulbs) != 2 or any(b['translation'][0] >= 0 for b in bulbs):
        raise ValueError('Expected the original pair of left Supra projectors')
    # Share vertex buffers, but give each independently switched pair its own palette slot.
    def switched_mesh(bulb, name):
        mesh = doc['meshes'][bulb['mesh']]
        primitive, = mesh['primitives']
        material = doc['materials'][primitive['material']]
        doc['materials'].append({**material, 'name': name})
        part = {**primitive, 'material': len(doc['materials']) - 1}
        doc['meshes'].append({**mesh, 'name': name, 'primitives': [part]})
        return len(doc['meshes']) - 1

    projector, fog = sorted(bulbs, key=lambda bulb: abs(bulb['translation'][0]))
    fog['mesh'] = switched_mesh(fog, 'lamp_fog')
    high = switched_mesh(projector, 'lamp_high')
    for bulb in bulbs:
        x, y, z = bulb['translation']
        attach(body, {**bulb, 'name': bulb['name'] + '_right', 'translation': [-x, y, z]})
    # Reuse the 40 mm projector inside each 61 mm inner reflector, behind the cover.
    for side, x in [('left', -0.429), ('right', 0.429)]:
        attach(body, {
            **projector,
            'mesh': high,
            'name': 'inner_projector_' + side,
            'translation': [x, 0.61, -1.952],
            'scale': [1.32, 0.75, 1.32],
        })
    # Paired bumper reflectors, side repeaters and outer rear amber lenses.
    for part, location in [('42', 'front'), ('102', 'side'), ('329', 'rear')]:
        lens = by_name[part]
        lens['mesh'] = switched_mesh(lens, 'lamp_signal_' + location)
    # Start the road beams beyond the bumper, not inside the clear covers.
    by_name['lamp']['translation'] = [0.593, 0.61, -2.15]
    # Side grips are narrower than the bottom spoke and its trim.
    by_name['steering_wheel']['extras'] = {'grip': {'wheelRadius': 0.17, 'rimThickness': 0.036, 'rimOffset': 0}}

    # Move the existing pedal meshes from static trim to their hinges. Keep faces in car space.
    for part, name, pivot, face in [
        ('202', 'clutch', [0.33, 0.612, -0.708], [0.351, 0.416, -0.64]),
        ('203', 'brake', [0.48, 0.608, -0.718], [0.478, 0.416, -0.627]),
        ('204', 'throttle', [0.59, 0.569, -0.84], [0.588, 0.398, -0.66]),
    ]:
        pedal = by_name[part]
        index = nodes.index(pedal)
        by_name['interior']['children'].remove(index)
        pedal['translation'] = [a - b for a, b in zip(pedal['translation'], pivot)]
        attach(roots, {'name': 'pedal_' + name, 'translation': pivot, 'children': [index]})
        attach(roots, {'name': 'pedal_' + name + '_face', 'translation': face, 'rotation': [-0.19866933, 0, 0, 0.98006658]})

    encoded = json.dumps(doc, separators=(',', ':')).encode()
    encoded += b' ' * (-len(encoded) % 4)
    header = data[:8] + struct.pack('<II', len(data) - size + len(encoded), len(encoded)) + b'JSON'
    path.write_bytes(header + encoded + data[20 + size :])


if __name__ == '__main__':
    import sys

    fit_car(Path(sys.argv[1]))
