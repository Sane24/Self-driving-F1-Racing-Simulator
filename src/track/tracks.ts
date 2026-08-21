// Built-in circuits.
//
// These are structured recreations of real Formula-style circuits: control points
// traced from public map references (approximate geometry, correct corner sequence
// and character), rescaled to the real lap length. They are simulation environments,
// not surveys: centerline + widths + elevation feed the whole track model.
// Use Track Studio to import precise data (GeoJSON / KML / SVG / CSV centerlines).

import type { TrackControlPoint, TrackSource } from './types';

function pts(list: (number[] | { p: number[]; wl?: number; wr?: number; e?: number; b?: number })[]): TrackControlPoint[] {
  return list.map((item) => {
    if (Array.isArray(item)) {
      return { x: item[0], y: item[1], elev: item[2] ?? 0 };
    }
    return {
      x: item.p[0],
      y: item.p[1],
      elev: item.p[2] ?? item.e ?? 0,
      wl: item.wl,
      wr: item.wr,
      bank: item.b,
    };
  });
}

export const MONZA: TrackSource = {
  id: 'monza',
  name: 'Monza',
  location: 'Autodromo Nazionale, Italy',
  flag: '🇮🇹',
  defaultHalfWidth: 6,
  targetLength: 5793,
  referenceLap: 81.0,
  description:
    'The Temple of Speed. Long straights into heavy braking chicanes, the Lesmo rights, Ascari, and the endless Parabolica.',
  reference: 'Recreated from public map references (approximate).',
  points: pts([
    [0, 0], // start/finish, heading north
    [0, 330],
    [0, 560],
    // Variante del Rettifilo (T1/T2 chicane, right-left)
    { p: [2, 600], wl: 7.5, wr: 7.5 },
    { p: [9, 632], wl: 7.5, wr: 7.5 },
    { p: [30, 650], wl: 7.5, wr: 7.5 },
    { p: [52, 666], wl: 7.5, wr: 7.5 },
    { p: [58, 700], wl: 7 },
    [64, 770],
    // Curva Grande (long right)
    [82, 875],
    [130, 970],
    [210, 1040],
    [325, 1085],
    [445, 1100],
    [700, 1095],
    [915, 1085],
    // Variante della Roggia (left-right)
    { p: [968, 1088], wl: 7.5, wr: 7.5 },
    { p: [988, 1112], wl: 7.5, wr: 7.5 },
    { p: [1013, 1130], wl: 7.5, wr: 7.5 },
    { p: [1045, 1135], wl: 7 },
    [1073, 1120],
    [1200, 1098],
    [1315, 1076],
    // Lesmo 1
    [1367, 1054],
    [1393, 1012],
    [1397, 958],
    [1403, 888],
    // Lesmo 2
    [1395, 836],
    [1367, 798],
    [1313, 764],
    // Serraglio descent
    [1145, 570],
    [995, 398],
    [875, 238],
    [795, 78],
    [745, -42],
    [735, -155],
    // Variante Ascari (left-right-left)
    { p: [722, -205], wl: 7 },
    { p: [718, -255], wl: 7 },
    { p: [706, -310], wl: 7 },
    [670, -355],
    [612, -377],
    [545, -387],
    [478, -391],
    // Back straight
    [330, -395],
    [205, -397],
    // Curva Parabolica
    [145, -395],
    [85, -385],
    [38, -357],
    [10, -310],
    [0, -255],
    [0, -140],
  ]),
};

export const SILVERSTONE: TrackSource = {
  id: 'silverstone',
  name: 'Silverstone',
  location: 'Northamptonshire, Great Britain',
  flag: '🇬🇧',
  defaultHalfWidth: 7,
  targetLength: 5891,
  referenceLap: 87.0,
  description:
    'Fast and flowing. Abbey, the arena loop, Wellington straight, the legendary Maggotts-Becketts esses and Hangar straight into Stowe.',
  reference: 'Recreated from public map references (approximate).',
  points: pts([
    [0, 0], // start/finish (Hamilton straight), heading north
    [0, 300],
    // Abbey (fast right)
    [25, 390],
    [75, 455],
    // Farm (fast left)
    [150, 515],
    [230, 552],
    [320, 568],
    // Village (slow right)
    { p: [376, 560], wl: 8, wr: 8 },
    { p: [410, 528], wl: 8, wr: 8 },
    { p: [410, 474], wl: 8, wr: 8 },
    // The Loop (slow left)
    { p: [402, 430], wl: 8, wr: 8 },
    { p: [424, 394], wl: 8, wr: 8 },
    { p: [466, 386], wl: 8, wr: 8 },
    [504, 410],
    [512, 452],
    // Aintree (left kink) onto Wellington straight
    [498, 505],
    [452, 548],
    [366, 576],
    [216, 590],
    [66, 596],
    // Brooklands (left)
    [-44, 592],
    [-106, 560],
    // Luffield (long right horseshoe)
    [-148, 508],
    [-160, 450],
    [-146, 396],
    [-104, 366],
    [-48, 354],
    // Woodcote (fast right) onto old pit straight
    [30, 344],
    [136, 318],
    [240, 292],
    // Copse (fast right)
    [330, 262],
    [390, 212],
    [412, 148],
    // Maggotts / Becketts / Chapel esses
    [428, 88],
    [452, 34],
    [492, -6],
    [508, -58],
    [488, -112],
    [472, -164],
    [476, -230],
    // Hangar straight
    [484, -390],
    [490, -540],
    // Stowe (right)
    [472, -610],
    [422, -650],
    [355, -662],
    // Vale (left, downhill braking)
    [300, -676],
    [262, -694],
    [238, -724],
    // Club (long right onto the pit straight)
    [208, -758],
    [160, -777],
    [105, -770],
    [55, -734],
    [28, -678],
    [14, -612],
    [4, -470],
    [0, -320],
  ]),
};

export const MONACO: TrackSource = {
  id: 'monaco',
  name: 'Monte Carlo',
  location: 'Monaco street circuit',
  flag: '🇲🇨',
  defaultHalfWidth: 5.1,
  targetLength: 3337,
  referenceLap: 74.0,
  walls: true,
  description:
    'Barriers everywhere. Sainte Devote, the climb to Casino Square, the tightest hairpin in racing, the tunnel, and the harbor chicane.',
  reference: 'Recreated from public map references (approximate).',
  points: pts([
    { p: [0, 0, 5] }, // start/finish, heading north
    { p: [0, 70, 6] },
    // Sainte Devote (right)
    { p: [12, 108, 8], wl: 5.4, wr: 5.4 },
    { p: [42, 118, 9] },
    // Beau Rivage climb (kinked, keeps entry speed honest)
    { p: [120, 134, 20] },
    { p: [190, 162, 32] },
    { p: [234, 192, 41] },
    { p: [264, 228, 47] },
    // Massenet (long left over the crest)
    { p: [286, 268, 52] },
    { p: [290, 316, 55] },
    { p: [268, 352, 56] },
    // Casino (right)
    { p: [232, 364, 56] },
    { p: [203, 349, 53] },
    { p: [186, 320, 50] },
    // Mirabeau (right, downhill)
    { p: [170, 280, 42] },
    { p: [148, 258, 37] },
    { p: [118, 252, 35] },
    // Grand Hotel hairpin (left, tightest corner)
    { p: [88, 247, 32], wl: 5.4, wr: 5.4 },
    { p: [74, 260, 31], wl: 5.4, wr: 5.4 },
    { p: [82, 280, 30], wl: 5.4, wr: 5.4 },
    // Portier (two rights, down to the sea)
    { p: [106, 290, 26] },
    { p: [130, 284, 22] },
    { p: [148, 270, 17] },
    // Tunnel (long right curve)
    { p: [186, 228, 10] },
    { p: [212, 178, 7] },
    { p: [222, 124, 5] },
    { p: [220, 70, 4] },
    // Nouvelle Chicane (left-right, hard braking)
    { p: [214, 34, 4], wl: 5.4, wr: 5.4 },
    { p: [228, 18, 3.5], wl: 5.4, wr: 5.4 },
    { p: [220, -2, 3], wl: 5.4, wr: 5.4 },
    { p: [216, -30, 3] },
    // Tabac (left)
    { p: [204, -58, 3] },
    { p: [180, -74, 3] },
    // Piscine 1 (left-right, fast)
    { p: [150, -88, 3.5] },
    { p: [124, -106, 3.5] },
    // Piscine 2 (right-left)
    { p: [98, -122, 4] },
    { p: [66, -124, 4] },
    { p: [42, -114, 4] },
    // La Rascasse (tight right)
    { p: [10, -108, 4.5], wl: 5.9, wr: 5.9 },
    { p: [-12, -90, 4.5], wl: 5.9, wr: 5.9 },
    { p: [-16, -60, 5], wl: 5.9, wr: 5.9 },
    // Anthony Noghes (right kink onto the pit straight)
    { p: [-8, -32, 5], wl: 5.6, wr: 5.6 },
  ]),
};

export const SPA: TrackSource = {
  id: 'spa',
  name: 'Spa-Francorchamps',
  location: 'Ardennes, Belgium',
  flag: '🇧🇪',
  defaultHalfWidth: 6.8,
  targetLength: 7004,
  referenceLap: 106.0,
  description:
    'The great rollercoaster. La Source hairpin, the Eau Rouge-Raidillon flick taken flat, Kemmel straight, Pouhon, and Blanchimont.',
  reference: 'Recreated from public map references (approximate elevation model).',
  points: pts([
    { p: [0, 0, 50] }, // start/finish, heading north
    { p: [0, 105, 51] },
    // La Source (hairpin right)
    { p: [16, 150, 53], wl: 7.5, wr: 7.5 },
    { p: [50, 160, 53.5], wl: 7.5, wr: 7.5 },
    { p: [74, 132, 51] },
    { p: [76, 66, 47] },
    // Downhill toward Eau Rouge
    { p: [84, -90, 34] },
    { p: [90, -215, 23] },
    // Eau Rouge / Raidillon (left-right-left, steep climb)
    { p: [84, -268, 20] },
    { p: [102, -322, 23] },
    { p: [142, -348, 30] },
    { p: [190, -330, 42] },
    // Kemmel straight (uphill)
    { p: [272, -252, 58] },
    { p: [362, -160, 70] },
    { p: [448, -72, 76] },
    // Les Combes (right-left) and Malmedy
    { p: [500, -34, 75] },
    { p: [538, -42, 74] },
    { p: [572, -70, 72] },
    { p: [582, -120, 66] },
    { p: [566, -162, 62] },
    // Rivage (long downhill right)
    { p: [540, -202, 56] },
    { p: [506, -226, 53] },
    { p: [464, -230, 51.5] },
    { p: [430, -210, 50] },
    // No. 8 (left)
    { p: [398, -196, 49] },
    { p: [368, -210, 48] },
    { p: [352, -246, 47] },
    { p: [350, -310, 44] },
    // Pouhon (fast double left)
    { p: [362, -362, 42] },
    { p: [396, -400, 40] },
    { p: [448, -414, 39] },
    { p: [505, -428, 39] },
    // Fagnes (right-left)
    { p: [538, -452, 38.5] },
    { p: [534, -494, 38] },
    { p: [552, -530, 37.5] },
    { p: [590, -546, 37] },
    // Stavelot (right, start of the climb)
    { p: [642, -552, 37] },
    { p: [684, -530, 38.5] },
    { p: [700, -492, 40] },
    // Blanchimont (fast lefts, climbing back)
    { p: [692, -408, 42] },
    { p: [652, -318, 46] },
    { p: [576, -232, 49] },
    { p: [478, -164, 52] },
    { p: [376, -120, 54] },
    { p: [300, -96, 55] },
    { p: [216, -78, 55.5] },
    // Bus Stop chicane (right-left) onto the pit straight
    { p: [160, -64, 55], wl: 7.5, wr: 7.5 },
    { p: [126, -34, 54], wl: 7.5, wr: 7.5 },
    { p: [92, -30, 53], wl: 7.5, wr: 7.5 },
    { p: [52, -12, 51.5] },
  ]),
};

export const OVAL: TrackSource = {
  id: 'oval',
  name: 'Velocita Oval',
  location: 'Proving ground',
  flag: '🏁',
  defaultHalfWidth: 9,
  description:
    'A banked proving-ground oval. The cleanest environment for validating speed control, localization, and overtaking logic.',
  reference: 'Synthetic validation environment.',
  points: pts([
    { p: [0, -260, 0], b: 0 }, // start/finish, heading west (clockwise)
    { p: [-180, -252, 0], b: 0.02 },
    { p: [-354, -183, 0], b: 0.1 },
    { p: [-500, 0, 0], b: 0.14 },
    { p: [-354, 183, 0], b: 0.1 },
    { p: [-180, 252, 0], b: 0.02 },
    { p: [0, 260, 0], b: 0 },
    { p: [180, 252, 0], b: 0.02 },
    { p: [354, 183, 0], b: 0.1 },
    { p: [500, 0, 0], b: 0.14 },
    { p: [354, -183, 0], b: 0.1 },
    { p: [180, -252, 0], b: 0.02 },
  ]),
};

export const BUILTIN_TRACKS: TrackSource[] = [MONZA, SILVERSTONE, SPA, MONACO, OVAL];
