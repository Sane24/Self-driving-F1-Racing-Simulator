// Environment: ground, trees, grandstands, city blocks for street circuits.

import * as THREE from 'three';
import { makeRng } from '../core/math';
import type { TrackModel } from '../track/types';
import { atS } from '../track/builder';
import { concreteTexture, crowdTexture, grassTexture, windowsTexture } from './textures';

export function buildEnvironment(model: TrackModel): THREE.Group {
  const group = new THREE.Group();
  const rng = makeRng(1234 + model.n);
  const street = model.walls;

  // Ground plane.
  const groundTex = street ? concreteTexture() : grassTexture();
  groundTex.repeat.set(300, 300);
  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(12000, 48),
    new THREE.MeshStandardMaterial({ map: groundTex, roughness: 1 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.12;
  group.add(ground);

  // Distance check helper against the centerline (coarse).
  const stride = 8;
  const distToTrack = (x: number, z: number): number => {
    let best = Infinity;
    for (let i = 0; i < model.n; i += stride) {
      const dx = model.x[i] - x;
      const dz = model.z[i] - z;
      const d2 = dx * dx + dz * dz;
      if (d2 < best) best = d2;
    }
    return Math.sqrt(best);
  };

  // Track bounding box for scatter ranges.
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, meanE = 0;
  for (let i = 0; i < model.n; i++) {
    minX = Math.min(minX, model.x[i]);
    maxX = Math.max(maxX, model.x[i]);
    minZ = Math.min(minZ, model.z[i]);
    maxZ = Math.max(maxZ, model.z[i]);
    meanE += model.elev[i];
  }
  meanE /= model.n;
  ground.position.y = Math.min(0, meanE - 2) - 0.12;

  if (!street) {
    group.add(buildTrees(model, rng, distToTrack, [minX, maxX, minZ, maxZ]));
    group.add(buildGrandstands(model, rng));
  } else {
    group.add(buildCity(model, rng, distToTrack));
  }
  return group;
}

function elevNear(model: TrackModel, x: number, z: number): number {
  let best = Infinity;
  let e = 0;
  for (let i = 0; i < model.n; i += 8) {
    const dx = model.x[i] - x;
    const dz = model.z[i] - z;
    const d2 = dx * dx + dz * dz;
    if (d2 < best) {
      best = d2;
      e = model.elev[i];
    }
  }
  return e;
}

function buildTrees(
  model: TrackModel,
  rng: () => number,
  distToTrack: (x: number, z: number) => number,
  box: number[]
): THREE.Object3D {
  const [minX, maxX, minZ, maxZ] = box;
  const conifer = new THREE.ConeGeometry(2.6, 9, 6);
  const trunk = new THREE.CylinderGeometry(0.4, 0.55, 2.4, 5);
  const blob = new THREE.SphereGeometry(2.6, 6, 5);
  const geos: THREE.BufferGeometry[] = [];
  const tmp = new THREE.Matrix4();
  const colorA = new THREE.Color('#2e6b2e');
  const colorB = new THREE.Color('#3f7d35');
  const colorC = new THREE.Color('#28542a');
  const trunkC = new THREE.Color('#5a4632');

  const paint = (g: THREE.BufferGeometry, c: THREE.Color) => {
    const n = g.getAttribute('position').count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      arr[i * 3] = c.r;
      arr[i * 3 + 1] = c.g;
      arr[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    return g;
  };

  let placed = 0;
  for (let tries = 0; tries < 2600 && placed < 420; tries++) {
    const x = minX - 350 + rng() * (maxX - minX + 700);
    const z = minZ - 350 + rng() * (maxZ - minZ + 700);
    const d = distToTrack(x, z);
    if (d < 34 || d > 640) continue;
    placed++;
    const y = elevNear(model, x, z) - 0.1;
    const scale = 0.75 + rng() * 0.9;
    const kind = rng();
    const c = kind < 0.4 ? colorA : kind < 0.75 ? colorB : colorC;
    if (kind < 0.55) {
      const g = paint(conifer.clone(), c);
      tmp.makeTranslation(0, 5.4, 0);
      g.applyMatrix4(tmp);
      tmp.makeScale(scale, scale + rng() * 0.5, scale);
      g.applyMatrix4(tmp);
      tmp.makeTranslation(x, y, z);
      g.applyMatrix4(tmp);
      geos.push(g);
    } else {
      const g = paint(blob.clone(), c);
      tmp.makeTranslation(0, 4.1, 0);
      g.applyMatrix4(tmp);
      tmp.makeScale(scale, scale, scale);
      g.applyMatrix4(tmp);
      tmp.makeTranslation(x, y, z);
      g.applyMatrix4(tmp);
      geos.push(g);
      const t = paint(trunk.clone(), trunkC);
      tmp.makeTranslation(x, y + 1.1 * scale, z);
      t.applyMatrix4(tmp.multiply(new THREE.Matrix4().makeScale(scale, scale, scale)));
      geos.push(t);
    }
  }
  const merged = mergeGeos(geos);
  const mesh = new THREE.Mesh(
    merged,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true })
  );
  return mesh;
}

function buildGrandstands(model: TrackModel, rng: () => number): THREE.Group {
  const g = new THREE.Group();
  const spots = [
    { s: 60, side: 1 as const },
    { s: model.length - 120, side: 1 as const },
    { s: model.corners.length ? model.corners[0].sApex : 500, side: -1 as const },
    { s: model.corners.length > 4 ? model.corners[4].sApex : 2500, side: -1 as const },
  ];
  for (const spot of spots) {
    const at = atS(model, spot.s);
    const off = (spot.side > 0 ? at.wl : -at.wr) + spot.side * 22;
    const x = at.x + at.nx * off;
    const z = at.z + at.nz * off;
    const y = elevNear(model, x, z);
    const stand = new THREE.Group();
    // Seating slab (tilted) with crowd texture.
    const seats = new THREE.Mesh(
      new THREE.PlaneGeometry(64, 13),
      new THREE.MeshStandardMaterial({ map: crowdTexture(Math.floor(rng() * 1e6)), roughness: 1, side: THREE.DoubleSide })
    );
    seats.rotation.x = -0.5;
    seats.position.y = 5.4;
    stand.add(seats);
    const base = new THREE.Mesh(
      new THREE.BoxGeometry(64, 2.6, 12),
      new THREE.MeshStandardMaterial({ color: 0x3a3f47, roughness: 0.9 })
    );
    base.position.y = 1.3;
    stand.add(base);
    const roof = new THREE.Mesh(
      new THREE.BoxGeometry(66, 0.5, 13),
      new THREE.MeshStandardMaterial({ color: 0xe8eaee, roughness: 0.6 })
    );
    roof.position.y = 11.4;
    roof.position.z = -1;
    stand.add(roof);
    for (const px of [-30, -15, 0, 15, 30]) {
      const pole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.22, 0.22, 11, 6),
        new THREE.MeshStandardMaterial({ color: 0x9aa0a8 })
      );
      pole.position.set(px, 5.7, -6);
      stand.add(pole);
    }
    stand.position.set(x, y, z);
    stand.rotation.y = -at.heading + (spot.side > 0 ? Math.PI : 0);
    g.add(stand);
  }
  return g;
}

function buildCity(
  model: TrackModel,
  rng: () => number,
  distToTrack: (x: number, z: number) => number
): THREE.Object3D {
  const group = new THREE.Group();
  const palette = ['#d9c8ab', '#cdb59b', '#c2ab90', '#ddd2bd', '#c9b8a2', '#b8a88f'];
  const mats = palette.map(
    (p) =>
      new THREE.MeshStandardMaterial({
        map: windowsTexture(p),
        roughness: 0.85,
      })
  );
  let placed = 0;
  for (let i = 0; i < model.n && placed < 130; i += 6) {
    if (rng() < 0.45) continue;
    const side = rng() < 0.5 ? 1 : -1;
    const w = side > 0 ? model.wl[i] : model.wr[i];
    const dist = w + 13 + rng() * 26;
    const x = model.x[i] + model.nx[i] * side * dist;
    const z = model.z[i] + model.nz[i] * side * dist;
    if (distToTrack(x, z) < w + 11) continue;
    const h = 10 + rng() * 22;
    const sx = 10 + rng() * 14;
    const sz = 10 + rng() * 14;
    const y = elevNear(model, x, z);
    const b = new THREE.Mesh(new THREE.BoxGeometry(sx, h + 8, sz), mats[Math.floor(rng() * mats.length)]);
    // Embed the base well below local terrain so slopes never leave a floating box.
    b.position.set(x, y + (h + 8) / 2 - 8, z);
    b.rotation.y = rng() * Math.PI;
    group.add(b);
    placed++;
  }
  return group;
}

function mergeGeos(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  // Minimal merge (all geometries share position/normal/color layouts).
  let total = 0;
  for (const g of geos) total += g.getAttribute('position').count;
  const pos = new Float32Array(total * 3);
  const norm = new Float32Array(total * 3);
  const col = new Float32Array(total * 3);
  const idx: number[] = [];
  let vOff = 0;
  for (const g of geos) {
    const ng = g.index ? g : g;
    const p = ng.getAttribute('position') as THREE.BufferAttribute;
    const n = ng.getAttribute('normal') as THREE.BufferAttribute | undefined;
    const c = ng.getAttribute('color') as THREE.BufferAttribute | undefined;
    pos.set(p.array as Float32Array, vOff * 3);
    if (n) norm.set(n.array as Float32Array, vOff * 3);
    if (c) col.set(c.array as Float32Array, vOff * 3);
    const gi = ng.index;
    if (gi) {
      for (let k = 0; k < gi.count; k++) idx.push(gi.getX(k) + vOff);
    } else {
      for (let k = 0; k < p.count; k++) idx.push(k + vOff);
    }
    vOff += p.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setIndex(idx);
  return out;
}
