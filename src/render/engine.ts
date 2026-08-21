// Three.js render engine: scene, lighting, sky, cameras.

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { clamp, damp } from '../core/math';
import type { TrackModel } from '../track/types';
import { atS } from '../track/builder';
import { skyTexture } from './textures';

export type CameraMode = 'chase' | 'nose' | 'tv' | 'top' | 'orbit';

export interface FollowPose {
  x: number;
  y: number;
  z: number;
  psi: number;
  v: number;
}

export class RenderEngine {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  orbit: OrbitControls;
  cameraMode: CameraMode = 'orbit';
  trackGroup: THREE.Group | null = null;
  private container: HTMLElement;
  private resizeObs: ResizeObserver;
  private chasePos = new THREE.Vector3(0, 40, 60);
  private chaseLook = new THREE.Vector3();
  private tvCams: THREE.Vector3[] = [];
  private topHeight = 500;
  private shakeT = 0;

  constructor(container: HTMLElement) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = skyTexture();
    this.scene.fog = new THREE.Fog(0xdfe8ee, 900, 4200);

    this.camera = new THREE.PerspectiveCamera(60, 1, 0.5, 9000);
    this.camera.position.set(120, 160, 220);

    const hemi = new THREE.HemisphereLight(0xcfe4f7, 0x4c5a3f, 0.95);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xfff2dd, 2.0);
    sun.position.set(-400, 600, 250);
    this.scene.add(sun);
    const fill = new THREE.DirectionalLight(0xcdd8ff, 0.4);
    fill.position.set(300, 200, -400);
    this.scene.add(fill);

    this.orbit = new OrbitControls(this.camera, this.renderer.domElement);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.08;
    this.orbit.maxPolarAngle = Math.PI * 0.495;
    this.orbit.minDistance = 8;
    this.orbit.maxDistance = 2500;

    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(container);
    this.resize();
  }

  resize(): void {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  setTrack(model: TrackModel): void {
    // TV cameras: outside each corner apex, elevated.
    this.tvCams = [];
    for (const c of model.corners) {
      const at = atS(model, c.sApex);
      const side = -c.dir; // outside of the corner
      const dist = at.wl + 16 + Math.random() * 8;
      this.tvCams.push(
        new THREE.Vector3(at.x + side * at.nx * dist, at.elev + 8, at.z + side * at.nz * dist)
      );
    }
    // A camera on the main straight.
    const at0 = atS(model, 30);
    this.tvCams.push(new THREE.Vector3(at0.x + at0.nx * (at0.wl + 20), at0.elev + 9, at0.z + at0.nz * (at0.wl + 20)));
    // Fit orbit view to track bounds.
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < model.n; i += 8) {
      minX = Math.min(minX, model.x[i]);
      maxX = Math.max(maxX, model.x[i]);
      minZ = Math.min(minZ, model.z[i]);
      maxZ = Math.max(maxZ, model.z[i]);
    }
    const cx = (minX + maxX) / 2;
    const cz = (minZ + maxZ) / 2;
    const span = Math.max(maxX - minX, maxZ - minZ);
    this.topHeight = span * 0.72 + 120;
    this.orbit.target.set(cx, 0, cz);
    this.camera.position.set(cx + span * 0.32, span * 0.5, cz + span * 0.55);
    this.orbit.update();
  }

  setCameraMode(mode: CameraMode): void {
    if (mode === this.cameraMode) return;
    this.cameraMode = mode;
    this.orbit.enabled = mode === 'orbit';
    if (mode === 'chase' || mode === 'nose') {
      this.chasePos.copy(this.camera.position);
    }
  }

  addShake(amount: number): void {
    this.shakeT = Math.min(1, this.shakeT + amount);
  }

  /** Per-frame camera update. follow = pose of the followed car (if any). */
  updateCamera(dt: number, follow: FollowPose | null, orbitFollow: boolean): void {
    const cam = this.camera;
    this.shakeT = Math.max(0, this.shakeT - dt * 2.4);
    if (!follow || this.cameraMode === 'orbit') {
      if (follow && orbitFollow) {
        // Keep orbit target glued to the car.
        const dx = follow.x - this.orbit.target.x;
        const dz = follow.z - this.orbit.target.z;
        this.orbit.target.set(follow.x, follow.y, follow.z);
        cam.position.x += dx;
        cam.position.z += dz;
      }
      this.orbit.update();
      return;
    }
    const fwdX = Math.cos(follow.psi);
    const fwdZ = Math.sin(follow.psi);
    if (this.cameraMode === 'chase') {
      const dist = 8.6 + follow.v * 0.045;
      const height = 3.1 + follow.v * 0.012;
      const tx = follow.x - fwdX * dist;
      const tz = follow.z - fwdZ * dist;
      const ty = follow.y + height;
      const lambda = 4.2;
      this.chasePos.x = damp(this.chasePos.x, tx, lambda, dt);
      this.chasePos.y = damp(this.chasePos.y, ty, lambda * 1.4, dt);
      this.chasePos.z = damp(this.chasePos.z, tz, lambda, dt);
      cam.position.copy(this.chasePos);
      const shake = this.shakeT * 0.35;
      if (shake > 0.002) {
        cam.position.x += (Math.random() - 0.5) * shake;
        cam.position.y += (Math.random() - 0.5) * shake * 0.6;
        cam.position.z += (Math.random() - 0.5) * shake;
      }
      this.chaseLook.set(follow.x + fwdX * 7, follow.y + 1.1, follow.z + fwdZ * 7);
      cam.lookAt(this.chaseLook);
      cam.fov = damp(cam.fov, clamp(60 + follow.v * 0.16, 60, 78), 3, dt);
      cam.updateProjectionMatrix();
    } else if (this.cameraMode === 'nose') {
      cam.position.set(follow.x + fwdX * 1.9, follow.y + 0.85, follow.z + fwdZ * 1.9);
      this.chaseLook.set(follow.x + fwdX * 60, follow.y + 0.6, follow.z + fwdZ * 60);
      cam.lookAt(this.chaseLook);
      cam.fov = damp(cam.fov, clamp(66 + follow.v * 0.1, 66, 80), 5, dt);
      cam.updateProjectionMatrix();
    } else if (this.cameraMode === 'tv') {
      let best = this.tvCams[0];
      let bestD = Infinity;
      for (const c of this.tvCams) {
        const d = (c.x - follow.x) ** 2 + (c.z - follow.z) ** 2;
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      if (best) {
        cam.position.copy(best);
        cam.lookAt(follow.x, follow.y + 0.8, follow.z);
        cam.fov = damp(cam.fov, clamp(2600 / Math.sqrt(Math.max(bestD, 100)), 14, 55), 6, dt);
        cam.updateProjectionMatrix();
      }
    } else if (this.cameraMode === 'top') {
      cam.position.set(follow.x, follow.y + 260, follow.z + 0.01);
      cam.lookAt(follow.x, follow.y, follow.z);
      cam.fov = 55;
      cam.updateProjectionMatrix();
    }
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.resizeObs.disconnect();
    this.orbit.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
