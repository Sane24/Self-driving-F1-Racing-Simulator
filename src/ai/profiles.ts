// Driver personalities and team liveries for the autonomous field.

export interface DriverProfile {
  name: string;
  short: string;
  team: string;
  color: string;
  accent: string;
  /** 0..1: pace (grip usage, braking precision) */
  skill: number;
  /** 0..1: overtake eagerness, defending */
  aggression: number;
  /** 0..1: lap-to-lap repeatability (low = noisy) */
  consistency: number;
}

export const TEAMS = [
  { team: 'Crimson GP', color: '#d81a20', accent: '#ffffff' },
  { team: 'Azzurra', color: '#1e63e8', accent: '#ffd12e' },
  { team: 'Verde Corse', color: '#00a86b', accent: '#101418' },
  { team: 'Solaris', color: '#ff7a00', accent: '#16181c' },
  { team: 'Onyx Racing', color: '#42464e', accent: '#ffd12e' },
  { team: 'Glacier', color: '#dfe9f2', accent: '#0f9bd7' },
  { team: 'Violette', color: '#7c4fe0', accent: '#ffffff' },
  { team: 'Astra', color: '#00b7c2', accent: '#0e1116' },
] as const;

export const AI_DRIVERS: DriverProfile[] = [
  { name: 'L. Moretti', short: 'MOR', team: 'Crimson GP', color: '#d81a20', accent: '#ffffff', skill: 0.96, aggression: 0.8, consistency: 0.92 },
  { name: 'A. Beaumont', short: 'BEA', team: 'Azzurra', color: '#1e63e8', accent: '#ffd12e', skill: 0.94, aggression: 0.7, consistency: 0.9 },
  { name: 'K. Tanaka', short: 'TAN', team: 'Crimson GP', color: '#d81a20', accent: '#ffd12e', skill: 0.92, aggression: 0.62, consistency: 0.94 },
  { name: 'S. Lindqvist', short: 'LIN', team: 'Verde Corse', color: '#00a86b', accent: '#101418', skill: 0.91, aggression: 0.55, consistency: 0.88 },
  { name: 'J. Okafor', short: 'OKA', team: 'Azzurra', color: '#1e63e8', accent: '#ffffff', skill: 0.9, aggression: 0.66, consistency: 0.85 },
  { name: 'M. Novak', short: 'NOV', team: 'Solaris', color: '#ff7a00', accent: '#16181c', skill: 0.89, aggression: 0.72, consistency: 0.82 },
  { name: 'E. Silva', short: 'SIL', team: 'Glacier', color: '#dfe9f2', accent: '#0f9bd7', skill: 0.88, aggression: 0.6, consistency: 0.86 },
  { name: 'D. Petrov', short: 'PET', team: 'Onyx Racing', color: '#42464e', accent: '#ffd12e', skill: 0.87, aggression: 0.58, consistency: 0.8 },
  { name: 'R. Castillo', short: 'CAS', team: 'Solaris', color: '#ff7a00', accent: '#ffffff', skill: 0.86, aggression: 0.78, consistency: 0.75 },
  { name: 'C. Whitmore', short: 'WHI', team: 'Astra', color: '#00b7c2', accent: '#0e1116', skill: 0.85, aggression: 0.52, consistency: 0.84 },
  { name: 'N. Varga', short: 'VAR', team: 'Violette', color: '#7c4fe0', accent: '#ffffff', skill: 0.84, aggression: 0.6, consistency: 0.78 },
  { name: 'T. Fontaine', short: 'FON', team: 'Onyx Racing', color: '#42464e', accent: '#ffffff', skill: 0.83, aggression: 0.5, consistency: 0.8 },
];

export const PLAYER_LIVERIES = TEAMS.map((t) => ({ ...t }));
