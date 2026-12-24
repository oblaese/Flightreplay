/**
 * Baut den einfachen Standard-Hubschrauber als glTF im Speicher.
 * Maße in Metern, y zeigt nach oben, die Nase zeigt beim Bauen nach +x.
 */
const MATERIALS = {
  paint: { color: [0.78, 0.08, 0.1, 1], roughness: 0.35, metallic: 0.3 },
  glass: { color: [0.1, 0.16, 0.22, 1], roughness: 0.05, metallic: 0.6 },
  metal: { color: [0.55, 0.57, 0.6, 1], roughness: 0.4, metallic: 0.6 },
  dark: { color: [0.08, 0.08, 0.09, 1], roughness: 0.5, metallic: 0.2 },
  white: { color: [0.92, 0.92, 0.9, 1], roughness: 0.4, metallic: 0.1 },
  rotorDisk: { color: [0.85, 0.85, 0.85, 0.16], roughness: 0.5, metallic: 0 },
};
const ROTOR_PERIOD = 0.6; // Sekunden pro Umdrehung des Hauptrotors
const TAIL_ROTOR_RATIO = 5;

const TARGET = { VERTICES: 34962, INDICES: 34963 };
const COMPONENT = { UINT16: 5123, FLOAT: 5126 };

export function createDefaultModelUrl() {
  const json = JSON.stringify(buildGltf());
  return URL.createObjectURL(new Blob([json], { type: 'model/gltf+json' }));
}

export function buildGltf() {
  const buffer = new BufferWriter();
  const toMesh = (name, shapes) => ({ name, primitives: shapes.map((shape) => buffer.addShape(shape)) });
  const meshes = [
    toMesh('body', bodyShapes()),
    toMesh('mainRotor', mainRotorShapes()),
    toMesh('tailRotor', tailRotorShapes()),
  ];
  const animations = [
    {
      samplers: [buffer.addSpin([0, 1, 0], 1), buffer.addSpin([0, 0, 1], TAIL_ROTOR_RATIO)],
      channels: [
        { sampler: 0, target: { node: 2, path: 'rotation' } },
        { sampler: 1, target: { node: 3, path: 'rotation' } },
      ],
    },
  ];

  return {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [
      // Cesium erwartet die Nase auf der +z-Achse, daher die Vierteldrehung an der Wurzel.
      { name: 'helicopter', children: [1, 2, 3], rotation: [0, -Math.SQRT1_2, 0, Math.SQRT1_2] },
      { name: 'body', mesh: 0 },
      { name: 'mainRotor', mesh: 1, translation: [0, 2.68, 0] },
      { name: 'tailRotor', mesh: 2, translation: [-5.3, 1.75, 0.18] },
    ],
    meshes,
    materials: Object.entries(MATERIALS).map(toGltfMaterial),
    animations,
    ...buffer.finish(),
  };
}

function bodyShapes() {
  const shapes = [
    ellipsoid([0.15, 1.25, 0], [1.35, 0.78, 0.68], 'paint'),
    ellipsoid([0.85, 1.38, 0], [0.72, 0.58, 0.6], 'glass'),
    ellipsoid([-0.55, 1.05, 0], [0.75, 0.45, 0.55], 'white'),
    tube([-0.9, 1.35, 0], [-5.3, 1.55, 0], 0.2, 0.08, 'white'), // Heckausleger
    box([-5.25, 1.95, 0], [0.55, 0.9, 0.06], 'paint'), // Seitenflosse oben
    box([-5.15, 1.25, 0], [0.35, 0.5, 0.05], 'paint'), // Seitenflosse unten
    box([-4.4, 1.5, 0], [0.25, 0.04, 0.9], 'white'), // Höhenflosse
    tube([0, 1.9, 0], [0, 2.6, 0], 0.08, 0.06, 'metal'), // Mast
  ];
  for (const side of [-0.95, 0.95]) {
    shapes.push(
      tube([-1.4, 0.06, side], [1.5, 0.06, side], 0.05, 0.05, 'metal'), // Kufe
      tube([1.5, 0.06, side], [1.75, 0.22, side], 0.05, 0.05, 'metal'), // Kufenspitze
    );
    for (const x of [-0.7, 0.8]) {
      shapes.push(tube([x, 0.06, side], [x * 0.9, 0.85, side * 0.45], 0.045, 0.045, 'metal'));
    }
  }
  return shapes;
}

const mainRotorShapes = () => [
  box([0, 0, 0], [0.35, 0.18, 0.35], 'dark'),
  box([2.55, 0, 0], [4.9, 0.05, 0.26], 'dark'),
  box([-2.55, 0, 0], [4.9, 0.05, 0.26], 'dark'),
  box([4.95, 0, 0], [0.12, 0.055, 0.27], 'white'),
  box([-4.95, 0, 0], [0.12, 0.055, 0.27], 'white'),
  disk([0, -0.01, 0], 5, 'rotorDisk'),
];

const tailRotorShapes = () => [
  box([0, 0, 0], [0.12, 0.12, 0.1], 'dark'),
  box([0, 0.42, 0], [0.1, 0.84, 0.03], 'dark'),
  box([0, -0.42, 0], [0.1, 0.84, 0.03], 'dark'),
];

// --- Grundkörper: { positions, normals, indices, material } ---

function ellipsoid(center, radii, material, columns = 20, rows = 12) {
  const positions = [];
  const normals = [];
  const indices = [];
  for (let row = 0; row <= rows; row++) {
    const polar = (Math.PI * row) / rows;
    for (let column = 0; column <= columns; column++) {
      const around = (2 * Math.PI * column) / columns;
      const unit = [Math.sin(polar) * Math.cos(around), Math.cos(polar), Math.sin(polar) * Math.sin(around)];
      positions.push(unit.map((value, axis) => center[axis] + value * radii[axis]));
      normals.push(normalize(unit.map((value, axis) => value / radii[axis])));
    }
  }
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const a = row * (columns + 1) + column;
      const b = a + columns + 1;
      indices.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  return { positions, normals, indices, material };
}

function tube(start, end, startRadius, endRadius, material, segments = 10) {
  const positions = [];
  const normals = [];
  const indices = [];
  const axis = normalize(end.map((value, i) => value - start[i]));
  const helper = Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const u = normalize(cross(axis, helper));
  const w = cross(axis, u);
  const spoke = (i) => {
    const angle = (2 * Math.PI * i) / segments;
    return u.map((value, k) => value * Math.cos(angle) + w[k] * Math.sin(angle));
  };
  const ends = [
    { center: start, radius: startRadius, facing: -1 },
    { center: end, radius: endRadius, facing: 1 },
  ];

  for (const { center, radius } of ends) {
    for (let i = 0; i <= segments; i++) {
      positions.push(spoke(i).map((value, k) => center[k] + value * radius));
      normals.push(spoke(i));
    }
  }
  for (let a = 0; a < segments; a++) {
    const b = a + segments + 1;
    indices.push(a, b, a + 1, a + 1, b, b + 1);
  }

  for (const { center, radius, facing } of ends) {
    const middle = positions.length;
    const normal = axis.map((value) => value * facing);
    positions.push(center);
    normals.push(normal);
    for (let i = 0; i <= segments; i++) {
      positions.push(spoke(i).map((value, k) => center[k] + value * radius));
      normals.push(normal);
    }
    for (let i = 1; i <= segments; i++) {
      indices.push(middle, ...(facing > 0 ? [middle + i, middle + i + 1] : [middle + i + 1, middle + i]));
    }
  }
  return { positions, normals, indices, material };
}

function box(center, size, material) {
  const positions = [];
  const normals = [];
  const indices = [];
  for (let axis = 0; axis < 3; axis++) {
    for (const facing of [-1, 1]) {
      const first = positions.length;
      const normal = [0, 0, 0];
      normal[axis] = facing;
      for (const [a, b] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ]) {
        const corner = [];
        corner[axis] = facing;
        corner[(axis + 1) % 3] = a;
        corner[(axis + 2) % 3] = b;
        positions.push(corner.map((value, k) => center[k] + (value * size[k]) / 2));
        normals.push(normal);
      }
      const triangles = facing > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
      indices.push(...triangles.map((i) => first + i));
    }
  }
  return { positions, normals, indices, material };
}

/** Kreisscheibe, von oben und unten sichtbar. */
function disk(center, radius, material, segments = 40) {
  const positions = [center];
  const indices = [];
  for (let i = 0; i <= segments; i++) {
    const angle = (2 * Math.PI * i) / segments;
    positions.push([center[0] + radius * Math.cos(angle), center[1], center[2] + radius * Math.sin(angle)]);
  }
  for (let i = 1; i <= segments; i++) indices.push(0, i, i + 1, 0, i + 1, i);
  return { positions, normals: positions.map(() => [0, 1, 0]), indices, material };
}

function normalize(vector) {
  const length = Math.hypot(...vector) || 1;
  return vector.map((value) => value / length);
}

function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

// --- glTF ---

function toGltfMaterial([name, { color, roughness, metallic }]) {
  const isTransparent = color[3] < 1;
  return {
    name,
    pbrMetallicRoughness: { baseColorFactor: color, roughnessFactor: roughness, metallicFactor: metallic },
    alphaMode: isTransparent ? 'BLEND' : 'OPAQUE',
    doubleSided: isTransparent,
  };
}

/** Sammelt alle Zahlenreihen in einem gemeinsamen Puffer, wie glTF ihn verlangt. */
class BufferWriter {
  #chunks = [];
  #length = 0;
  #views = [];
  #accessors = [];

  addShape({ positions, normals, indices, material }) {
    const range = (pick) => [0, 1, 2].map((axis) => pick(...positions.map((position) => position[axis])));
    return {
      attributes: {
        POSITION: this.#add(new Float32Array(positions.flat()), 'VEC3', TARGET.VERTICES, {
          min: range(Math.min),
          max: range(Math.max),
        }),
        NORMAL: this.#add(new Float32Array(normals.flat()), 'VEC3', TARGET.VERTICES),
      },
      indices: this.#add(new Uint16Array(indices), 'SCALAR', TARGET.INDICES),
      material: Object.keys(MATERIALS).indexOf(material),
    };
  }

  /** Drehung um `axis` als Animation. Acht Stützpunkte pro Umdrehung reichen für eine glatte Bewegung. */
  addSpin(axis, turns) {
    const steps = turns * 8;
    const times = Float32Array.from({ length: steps + 1 }, (_, i) => (ROTOR_PERIOD * i) / steps);
    const rotations = Array.from({ length: steps + 1 }, (_, i) => {
      const halfAngle = (-Math.PI * i) / 8;
      return [...axis.map((value) => value * Math.sin(halfAngle)), Math.cos(halfAngle)];
    });
    return {
      input: this.#add(times, 'SCALAR', undefined, { min: [0], max: [ROTOR_PERIOD] }),
      output: this.#add(new Float32Array(rotations.flat()), 'VEC4'),
      interpolation: 'LINEAR',
    };
  }

  #add(values, type, target, range = {}) {
    const bytes = new Uint8Array(values.buffer);
    const padding = (4 - (this.#length % 4)) % 4;
    this.#views.push({ buffer: 0, byteOffset: this.#length + padding, byteLength: bytes.length, target });
    this.#chunks.push(new Uint8Array(padding), bytes);
    this.#length += padding + bytes.length;

    const componentsPerItem = { SCALAR: 1, VEC3: 3, VEC4: 4 }[type];
    const componentType = values instanceof Uint16Array ? COMPONENT.UINT16 : COMPONENT.FLOAT;
    const count = values.length / componentsPerItem;
    this.#accessors.push({ bufferView: this.#views.length - 1, componentType, count, type, ...range });
    return this.#accessors.length - 1;
  }

  finish() {
    const binary = this.#chunks
      .flatMap((chunk) => Array.from(chunk, (byte) => String.fromCharCode(byte)))
      .join('');
    const uri = `data:application/octet-stream;base64,${btoa(binary)}`;
    return {
      accessors: this.#accessors,
      bufferViews: this.#views,
      buffers: [{ byteLength: this.#length, uri }],
    };
  }
}
