// Custom track persistence (localStorage).

import type { TrackSource } from './types';

const KEY = 'autodrome.customTracks.v1';

export function loadCustomTracks(): TrackSource[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const list = JSON.parse(raw) as TrackSource[];
    return list.filter((t) => t && Array.isArray(t.points) && t.points.length >= 3);
  } catch {
    return [];
  }
}

export function saveCustomTrack(track: TrackSource): void {
  const list = loadCustomTracks().filter((t) => t.id !== track.id);
  list.push({ ...track, custom: true });
  localStorage.setItem(KEY, JSON.stringify(list));
}

export function deleteCustomTrack(id: string): void {
  const list = loadCustomTracks().filter((t) => t.id !== id);
  localStorage.setItem(KEY, JSON.stringify(list));
}

export function exportTrackJson(track: TrackSource): string {
  return JSON.stringify(track, null, 2);
}
