// Procedural low-poly Formula-style car. No external assets.

import * as THREE from 'three';
import { blobShadowTexture } from './textures';

export interface CarMeshRefs {
  group: THREE.Group;
  body: THREE.Group;
  steerL: THREE.Group;
  steerR: THREE.Group;
  wheels: THREE.Mesh[];
  brakeLight: THREE.Mesh;
  tag?: THREE.Sprite;
}

interface Part {
  geo: THREE.BufferGeometry;
  color: THREE.Color;
}

function box(w: number, h: number, d: number, x: number, y: number, z: number, color: THREE.Color): Part {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return { geo: g, color };
}

function mergeParts(parts: Part[]): THREE.BufferGeometry {
  let total = 0;
  const nonIndexed = parts.map((p) => (p.geo.index ? p.geo.toNonIndexed() : p.geo));
  for (const g of nonIndexed) total += g.getAttribute('position').count;
  const pos = new Float32Array(total * 3);
  const norm = new Float32Array(total * 3);
  const col = new Float32Array(total * 3);
  let off = 0;
  nonIndexed.forEach((g, gi) => {
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    const n = g.getAttribute('normal') as THREE.BufferAttribute;
    pos.set(p.array as Float32Array, off * 3);
    norm.set(n.array as Float32Array, off * 3);
    const c = parts[gi].color;
    for (let i = 0; i < p.count; i++) {
      col[(off + i) * 3] = c.r;
      col[(off + i) * 3 + 1] = c.g;
      col[(off + i) * 3 + 2] = c.b;
    }
    off += p.count;
  });
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}

/**
 * Build a car. Local frame: +x forward, +y up. Wheelbase 3.6 m, width 2.0 m.
 */
export function createCarMesh(colorHex: string, accentHex: string): CarMeshRefs {
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);

  const main = new THREE.Color(colorHex);
  const accent = new THREE.Color(accentHex);
  const dark = new THREE.Color('#17181c');
  const carbon = new THREE.Color('#232529');

  const parts: Part[] = [];
  // Floor plank.
  parts.push(box(4.7, 0.09, 1.5, -0.1, 0.13, 0, carbon));
  // Monocoque and nose (tapering boxes).
  parts.push(box(1.9, 0.5, 0.94, 0.15, 0.42, 0, main));
  parts.push(box(1.3, 0.34, 0.62, 1.55, 0.38, 0, main));
  parts.push(box(0.95, 0.22, 0.4, 2.35, 0.34, 0, main));
  // Nose tip.
  {
    const tip = new THREE.CylinderGeometry(0.09, 0.19, 0.62, 8);
    tip.rotateZ(Math.PI / 2);
    tip.translate(3.05, 0.33, 0);
    parts.push({ geo: tip, color: accent });
  }
  // Front wing.
  parts.push(box(0.95, 0.06, 1.95, 2.72, 0.16, 0, dark));
  parts.push(box(0.72, 0.05, 1.7, 2.6, 0.27, 0, main));
  parts.push(box(0.9, 0.3, 0.06, 2.72, 0.3, 0.98, accent));
  parts.push(box(0.9, 0.3, 0.06, 2.72, 0.3, -0.98, accent));
  // Sidepods.
  parts.push(box(1.9, 0.4, 0.56, -0.55, 0.4, 0.62, main));
  parts.push(box(1.9, 0.4, 0.56, -0.55, 0.4, -0.62, main));
  parts.push(box(0.9, 0.24, 0.5, 0.35, 0.32, 0.66, dark));
  parts.push(box(0.9, 0.24, 0.5, 0.35, 0.32, -0.66, dark));
  // Engine cover + shark fin.
  parts.push(box(2.0, 0.42, 0.5, -1.15, 0.56, 0, main));
  parts.push(box(1.15, 0.4, 0.05, -1.72, 0.9, 0, accent));
  // Airbox.
  parts.push(box(0.52, 0.3, 0.42, -0.42, 0.86, 0, main));
  // Cockpit rim.
  parts.push(box(0.9, 0.1, 0.7, 0.35, 0.62, 0, carbon));
  // Rear wing.
  parts.push(box(0.66, 0.06, 1.5, -2.42, 0.92, 0, dark));
  parts.push(box(0.5, 0.05, 1.4, -2.52, 0.78, 0, main));
  parts.push(box(0.68, 0.56, 0.06, -2.42, 0.66, 0.74, accent));
  parts.push(box(0.68, 0.56, 0.06, -2.42, 0.66, -0.74, accent));
  // Diffuser hint.
  parts.push(box(0.7, 0.18, 1.2, -2.45, 0.22, 0, carbon));

  const bodyMesh = new THREE.Mesh(
    mergeParts(parts),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.12 })
  );
  body.add(bodyMesh);

  // Halo.
  const haloMat = new THREE.MeshStandardMaterial({ color: 0x2a2c31, roughness: 0.5 });
  const halo = new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.05, 6, 14, Math.PI), haloMat);
  halo.rotation.x = -Math.PI / 2;
  halo.rotation.z = Math.PI;
  halo.position.set(0.42, 0.74, 0);
  halo.scale.set(1.15, 1, 1);
  body.add(halo);
  const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.34, 6), haloMat);
  strut.position.set(0.78, 0.6, 0);
  strut.rotation.z = 0.5;
  body.add(strut);

  // Helmet.
  const helmet = new THREE.Mesh(
    new THREE.SphereGeometry(0.17, 10, 8),
    new THREE.MeshStandardMaterial({ color: accent, roughness: 0.3, metalness: 0.2 })
  );
  helmet.position.set(0.28, 0.62, 0);
  body.add(helmet);

  // Rain light.
  const brakeLight = new THREE.Mesh(
    new THREE.BoxGeometry(0.08, 0.24, 0.12),
    new THREE.MeshStandardMaterial({ color: 0x550000, emissive: 0xff2020, emissiveIntensity: 0 })
  );
  brakeLight.position.set(-2.62, 0.42, 0);
  body.add(brakeLight);

  // Wheels: cylinders with axis along z.
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x141518, roughness: 0.92 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0x9ba1ab, roughness: 0.35, metalness: 0.7 });
  const wheels: THREE.Mesh[] = [];
  const mkWheel = (r: number, w: number): THREE.Group => {
    const wg = new THREE.Group();
    const tireGeo = new THREE.CylinderGeometry(r, r, w, 14);
    tireGeo.rotateX(Math.PI / 2);
    const tire = new THREE.Mesh(tireGeo, tireMat);
    wheels.push(tire);
    wg.add(tire);
    const rimGeo = new THREE.CylinderGeometry(r * 0.55, r * 0.55, w + 0.02, 10);
    rimGeo.rotateX(Math.PI / 2);
    const rim = new THREE.Mesh(rimGeo, rimMat);
    tire.add(rim);
    return wg;
  };

  const steerL = new THREE.Group();
  const steerR = new THREE.Group();
  steerL.position.set(1.8, 0.34, -0.82);
  steerR.position.set(1.8, 0.34, 0.82);
  steerL.add(mkWheel(0.33, 0.34));
  steerR.add(mkWheel(0.33, 0.34));
  group.add(steerL, steerR);

  const rearL = mkWheel(0.35, 0.4);
  const rearR = mkWheel(0.35, 0.4);
  rearL.position.set(-1.8, 0.36, -0.8);
  rearR.position.set(-1.8, 0.36, 0.8);
  group.add(rearL, rearR);

  // Suspension arms (simple).
  const armMat = new THREE.MeshStandardMaterial({ color: 0x33363c });
  for (const [x, z] of [
    [1.8, 0.6],
    [1.8, -0.6],
    [-1.8, 0.55],
    [-1.8, -0.55],
  ]) {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.05, 0.55), armMat);
    arm.position.set(x, 0.34, z);
    group.add(arm);
  }

  // Blob shadow.
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(6.2, 3.1),
    new THREE.MeshBasicMaterial({ map: blobShadowTexture(), transparent: true, depthWrite: false })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.015;
  shadow.renderOrder = 2;
  group.add(shadow);

  return { group, body, steerL, steerR, wheels, brakeLight };
}
