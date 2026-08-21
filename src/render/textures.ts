// Procedural canvas textures: no external assets.

import * as THREE from 'three';

function makeCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  return [c, c.getContext('2d')!];
}

function tex(c: HTMLCanvasElement, repeat = 1): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 4;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function asphaltTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(256);
  g.fillStyle = '#3d4046';
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 9000; i++) {
    const v = 45 + Math.random() * 50;
    g.fillStyle = `rgba(${v},${v},${v + 4},${0.16 + Math.random() * 0.2})`;
    g.fillRect(Math.random() * 256, Math.random() * 256, 1.3, 1.3);
  }
  // Faint longitudinal wear.
  const grad = g.createLinearGradient(0, 0, 256, 0);
  grad.addColorStop(0, 'rgba(0,0,0,0.12)');
  grad.addColorStop(0.5, 'rgba(0,0,0,0)');
  grad.addColorStop(1, 'rgba(0,0,0,0.12)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);
  return tex(c);
}

export function grassTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(256);
  g.fillStyle = '#3f7a33';
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 7000; i++) {
    const green = 95 + Math.random() * 70;
    g.fillStyle = `rgba(${28 + Math.random() * 30},${green},${34 + Math.random() * 22},0.35)`;
    g.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  }
  // Mowing stripes.
  g.fillStyle = 'rgba(255,255,255,0.045)';
  for (let x = 0; x < 256; x += 64) g.fillRect(x, 0, 32, 256);
  return tex(c);
}

export function concreteTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(256);
  g.fillStyle = '#7d8288';
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 5000; i++) {
    const v = 110 + Math.random() * 50;
    g.fillStyle = `rgba(${v},${v},${v},0.25)`;
    g.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  }
  return tex(c);
}

export function checkerTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(128);
  const n = 8;
  const s = 128 / n;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      g.fillStyle = (i + j) % 2 === 0 ? '#f4f4f4' : '#111214';
      g.fillRect(i * s, j * s, s, s);
    }
  }
  return tex(c);
}

export function crowdTexture(seed: number): THREE.CanvasTexture {
  const [c, g] = makeCanvas(256);
  g.fillStyle = '#2b2f36';
  g.fillRect(0, 0, 256, 256);
  const colors = ['#e8433f', '#3f6de8', '#e8d23f', '#3fe86e', '#e87b3f', '#e0e4ea', '#b03fe8', '#3fd7e8'];
  let s = seed;
  const rnd = () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
  for (let y = 6; y < 256; y += 11) {
    for (let x = 4; x < 256; x += 7) {
      g.fillStyle = colors[Math.floor(rnd() * colors.length)];
      g.beginPath();
      g.arc(x + rnd() * 4, y + rnd() * 4, 2.4, 0, Math.PI * 2);
      g.fill();
    }
  }
  return tex(c);
}

export function windowsTexture(tint: string): THREE.CanvasTexture {
  const [c, g] = makeCanvas(128);
  g.fillStyle = tint;
  g.fillRect(0, 0, 128, 128);
  for (let y = 8; y < 128; y += 18) {
    for (let x = 6; x < 128; x += 14) {
      g.fillStyle = Math.random() < 0.25 ? 'rgba(255,240,190,0.85)' : 'rgba(38,48,64,0.85)';
      g.fillRect(x, y, 8, 10);
    }
  }
  return tex(c);
}

export function blobShadowTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(128);
  const grad = g.createRadialGradient(64, 64, 8, 64, 64, 62);
  grad.addColorStop(0, 'rgba(0,0,0,0.55)');
  grad.addColorStop(0.7, 'rgba(0,0,0,0.32)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  return t;
}

export function skyTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 512;
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, '#2b6fd8');
  grad.addColorStop(0.42, '#7db4ea');
  grad.addColorStop(0.58, '#cfe4f4');
  grad.addColorStop(0.72, '#e8eef2');
  grad.addColorStop(1, '#eef1f2');
  g.fillStyle = grad;
  g.fillRect(0, 0, 4, 512);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function boardTexture(text: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 96;
  const g = c.getContext('2d')!;
  g.fillStyle = '#e8eaee';
  g.fillRect(0, 0, 128, 96);
  g.fillStyle = '#d81a20';
  g.fillRect(0, 0, 128, 18);
  g.fillRect(0, 78, 128, 18);
  g.fillStyle = '#101216';
  g.font = 'bold 44px sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 64, 48);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function textSprite(text: string, color = '#ffffff', bg = 'rgba(10,12,16,0.72)'): THREE.Sprite {
  const c = document.createElement('canvas');
  const pad = 14;
  const fs = 42;
  const ctx = c.getContext('2d')!;
  ctx.font = `700 ${fs}px system-ui, sans-serif`;
  const w = Math.ceil(ctx.measureText(text).width) + pad * 2;
  c.width = w;
  c.height = fs + pad * 1.4;
  const g = c.getContext('2d')!;
  g.font = `700 ${fs}px system-ui, sans-serif`;
  g.fillStyle = bg;
  g.beginPath();
  g.roundRect(0, 0, c.width, c.height, 12);
  g.fill();
  g.fillStyle = color;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, c.width / 2, c.height / 2 + 2);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true });
  const sp = new THREE.Sprite(mat);
  const scale = 0.02;
  sp.scale.set(c.width * scale, c.height * scale, 1);
  return sp;
}
