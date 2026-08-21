// Track geometry: asphalt ribbon, curbs, edge lines, start line, grid slots,
// barriers/walls, distance boards, start gantry.

import * as THREE from 'three';
import type { TrackModel } from '../track/types';
import { atS } from '../track/builder';
import { asphaltTexture, boardTexture, checkerTexture } from './textures';

export function surfaceY(model: TrackModel, i: number, d: number): number {
  return model.elev[i] - d * Math.sin(model.bank[i]);
}

/** Generic ribbon over sample range with per-index lateral offsets. */
function buildRibbon(
  model: TrackModel,
  indices: number[],
  offL: (i: number) => number,
  offR: (i: number) => number,
  yLift: number,
  closed: boolean
): THREE.BufferGeometry {
  const count = indices.length + (closed ? 1 : 0);
  const pos = new Float32Array(count * 2 * 3);
  const uv = new Float32Array(count * 2 * 2);
  const idx: number[] = [];
  for (let k = 0; k < count; k++) {
    const i = indices[k % indices.length];
    const l = offL(i);
    const r = offR(i);
    const lx = model.x[i] + model.nx[i] * l;
    const lz = model.z[i] + model.nz[i] * l;
    const rx = model.x[i] + model.nx[i] * r;
    const rz = model.z[i] + model.nz[i] * r;
    pos[k * 6] = lx;
    pos[k * 6 + 1] = surfaceY(model, i, l) + yLift;
    pos[k * 6 + 2] = lz;
    pos[k * 6 + 3] = rx;
    pos[k * 6 + 4] = surfaceY(model, i, r) + yLift;
    pos[k * 6 + 5] = rz;
    const v = model.s[i] / 8 + (closed && k === count - 1 ? model.length / 8 : 0);
    uv[k * 4] = 0;
    uv[k * 4 + 1] = v;
    uv[k * 4 + 2] = 1;
    uv[k * 4 + 3] = v;
    if (k < count - 1) {
      const a = k * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function rangeIndices(model: TrackModel, sStart: number, sEnd: number): number[] {
  const L = model.length;
  const a = ((sStart % L) + L) % L;
  const b = ((sEnd % L) + L) % L;
  const i0 = Math.floor(a / model.ds);
  const i1 = Math.floor(b / model.ds);
  const out: number[] = [];
  let i = i0;
  for (let guard = 0; guard < model.n; guard++) {
    out.push(i % model.n);
    if (i % model.n === i1 % model.n) break;
    i++;
  }
  return out;
}

export function buildTrackGroup(model: TrackModel): THREE.Group {
  const group = new THREE.Group();
  const all: number[] = [];
  for (let i = 0; i < model.n; i++) all.push(i);

  // Asphalt.
  const asphalt = new THREE.Mesh(
    buildRibbon(model, all, (i) => model.bl[i], (i) => -model.br[i], 0, true),
    new THREE.MeshStandardMaterial({ map: asphaltTexture(), roughness: 0.94, metalness: 0, side: THREE.DoubleSide })
  );
  asphalt.name = 'asphalt';
  group.add(asphalt);

  // Racing groove (subtle darker band along the racing line).
  const grooveGeo = buildRibbon(
    model,
    all,
    (i) => model.racingLine.offset[i] + 1.4,
    (i) => model.racingLine.offset[i] - 1.4,
    0.02,
    true
  );
  const groove = new THREE.Mesh(
    grooveGeo,
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.13, depthWrite: false, side: THREE.DoubleSide })
  );
  group.add(groove);

  // Edge lines.
  const lineMat = new THREE.MeshBasicMaterial({ color: 0xf2f3f5, side: THREE.DoubleSide });
  group.add(
    new THREE.Mesh(buildRibbon(model, all, (i) => model.bl[i] - 0.05, (i) => model.bl[i] - 0.32, 0.025, true), lineMat)
  );
  group.add(
    new THREE.Mesh(buildRibbon(model, all, (i) => -model.br[i] + 0.32, (i) => -model.br[i] + 0.05, 0.025, true), lineMat)
  );

  // Curbs: red/white alternating vertex colors.
  for (const curb of model.curbs) {
    const idxs = rangeIndices(model, curb.sStart, curb.sEnd);
    if (idxs.length < 2) continue;
    const inner = (i: number) => (curb.side > 0 ? model.bl[i] - 0.12 : -model.br[i] + 0.12);
    const outer = (i: number) => (curb.side > 0 ? model.bl[i] + 1.35 : -model.br[i] - 1.35);
    const geo = buildRibbon(model, idxs, curb.side > 0 ? outer : inner, curb.side > 0 ? inner : outer, 0.045, false);
    const colors = new Float32Array((geo.getAttribute('position') as THREE.BufferAttribute).count * 3);
    for (let k = 0; k < idxs.length; k++) {
      const white = Math.floor(model.s[idxs[k]] / 2.6) % 2 === 0;
      const [r, g, b] = white ? [0.93, 0.93, 0.93] : [0.84, 0.1, 0.1];
      for (const vi of [k * 2, k * 2 + 1]) {
        colors[vi * 3] = r;
        colors[vi * 3 + 1] = g;
        colors[vi * 3 + 2] = b;
      }
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    group.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide })));
  }

  // Start/finish line.
  const sfIdx = rangeIndices(model, model.length - 1, 3.4);
  const sf = new THREE.Mesh(
    buildRibbon(model, sfIdx, (i) => model.bl[i] - 0.1, (i) => -model.br[i] + 0.1, 0.035, false),
    new THREE.MeshBasicMaterial({ map: checkerTexture(), side: THREE.DoubleSide })
  );
  group.add(sf);

  // Grid slots.
  const gridMat = new THREE.MeshBasicMaterial({ color: 0xe8e9ec, transparent: true, opacity: 0.85 });
  for (let slot = 0; slot < 12; slot++) {
    const s = model.length - 14 - slot * 8.5;
    const dOff = (slot % 2 === 0 ? 1 : -1) * 2.5;
    const at = atS(model, s);
    const slotGroup = new THREE.Group();
    const mk = (w: number, l: number, ox: number, oz: number) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(l, w), gridMat);
      m.rotation.x = -Math.PI / 2;
      m.position.set(ox, 0, oz);
      slotGroup.add(m);
    };
    mk(2.4, 0.16, -1.4, 0); // back bar
    mk(0.16, 1.1, -0.9, -1.2);
    mk(0.16, 1.1, -0.9, 1.2);
    slotGroup.position.set(at.x + at.nx * dOff, surfaceY(model, Math.floor(s / model.ds) % model.n, dOff) + 0.03, at.z + at.nz * dOff);
    slotGroup.rotation.y = -at.heading;
    group.add(slotGroup);
  }

  // Barriers for street circuits, low kerb-wall elsewhere at big runoff edges.
  if (model.walls) {
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x8f959d, roughness: 0.65, side: THREE.DoubleSide });
    const stripeMat = new THREE.MeshStandardMaterial({
      color: 0xe11a20,
      emissive: 0x550000,
      roughness: 0.6,
      side: THREE.DoubleSide,
    });
    for (const side of [1, -1] as const) {
      const off = (i: number) => side * ((side > 0 ? model.bl[i] : model.br[i]) + 0.55);
      const wall = wallGeometry(model, all, off, 1.0);
      group.add(new THREE.Mesh(wall, wallMat));
      const stripe = wallGeometry(model, all, (i) => off(i) * 1.0005, 0.22, 0.78);
      group.add(new THREE.Mesh(stripe, stripeMat));
    }
  }

  // Braking boards (100/50 m) before major braking zones.
  for (const zone of model.racingLine.brakingZones) {
    if (zone.vEntry - zone.vApex < 18) continue;
    for (const dist of [100, 50]) {
      const s = zone.sStart - dist;
      const at = atS(model, s);
      const side = 1; // boards on +n side
      const off = at.wl + 1.7;
      const px = at.x + at.nx * off * side;
      const pz = at.z + at.nz * off * side;
      const iNear = Math.floor((((s % model.length) + model.length) % model.length) / model.ds) % model.n;
      const py = surfaceY(model, iNear, off * side);
      const pole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.05, 0.05, 1.15, 6),
        new THREE.MeshStandardMaterial({ color: 0x36393f })
      );
      pole.position.set(px, py + 0.57, pz);
      group.add(pole);
      const board = new THREE.Mesh(
        new THREE.PlaneGeometry(0.95, 0.72),
        new THREE.MeshBasicMaterial({ map: boardTexture(String(dist)), side: THREE.DoubleSide })
      );
      board.position.set(px, py + 1.45, pz);
      board.rotation.y = -at.heading + Math.PI / 2;
      group.add(board);
    }
  }

  // Start gantry.
  const at0 = atS(model, 1.5);
  const i0 = 0;
  const gantryMat = new THREE.MeshStandardMaterial({ color: 0x24262b, roughness: 0.6 });
  const width = at0.wl + at0.wr + 4;
  const beam = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1.1, width), gantryMat);
  const midD = (at0.wl - at0.wr) / 2;
  const gy = surfaceY(model, i0, 0);
  beam.position.set(at0.x + at0.nx * midD, gy + 6.2, at0.z + at0.nz * midD);
  beam.rotation.y = -at0.heading;
  group.add(beam);
  for (const side of [1, -1] as const) {
    const off = side > 0 ? at0.wl + 1.6 : -(at0.wr + 1.6);
    const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.7, 6.4, 0.7), gantryMat);
    pylon.position.set(at0.x + at0.nx * off, gy + 3.2, at0.z + at0.nz * off);
    group.add(pylon);
  }
  // Light pod on the gantry (visible from the grid).
  const pod = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.9, 2.4), gantryMat);
  pod.position.set(at0.x + at0.nx * midD, gy + 5.2, at0.z + at0.nz * midD);
  pod.rotation.y = -at0.heading;
  group.add(pod);

  return group;
}

/** Vertical wall strip following an offset line. */
function wallGeometry(
  model: TrackModel,
  indices: number[],
  off: (i: number) => number,
  height: number,
  yBase = 0
): THREE.BufferGeometry {
  const count = indices.length + 1;
  const pos = new Float32Array(count * 2 * 3);
  const idx: number[] = [];
  for (let k = 0; k < count; k++) {
    const i = indices[k % indices.length];
    const o = off(i);
    const x = model.x[i] + model.nx[i] * o;
    const z = model.z[i] + model.nz[i] * o;
    const y = surfaceY(model, i, o) + yBase;
    pos[k * 6] = x;
    pos[k * 6 + 1] = y;
    pos[k * 6 + 2] = z;
    pos[k * 6 + 3] = x;
    pos[k * 6 + 4] = y + height;
    pos[k * 6 + 5] = z;
    if (k < count - 1) {
      const a = k * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const g2 = g.toNonIndexed();
  return g2;
}
