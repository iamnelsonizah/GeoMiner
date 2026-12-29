import type { GroupKey } from './types';

// Mirrors backend/prospectivity_model.py. backend/test_frontend_sync.py fails
// if the two drift apart, so the weights shown are the weights used.
import catalogue from './catalogue.json';

export interface EvidenceInfo { name: string; group: GroupKey; source: string; formula: string; meaning: string }
export interface ModelInfo {
  name: string; experimental: boolean; elements: string; description: string; look_for: string; limits: string;
  weights: Record<string, number>;
}

export const EVIDENCE = catalogue.evidence as Record<string, EvidenceInfo>;
export const MODELS = catalogue.models as unknown as Record<string, ModelInfo>;
export const ORDINARY = catalogue.ordinary as {
  places: number;
  limits: Record<string, { index: number; test_places: number; false_alarms: number }>;
  deposits: { site: string; set: string; model: string; best_index: number; stands_out: boolean }[];
};
export const GROUPS = catalogue.groups as Record<GroupKey, string>;

export interface Example { id: string; name: string; place: string; model: string; bbox: [number, number, number, number]; why: string }

export const EXAMPLES: Example[] = [
  { id: 'cuprite', name: 'Cuprite', place: 'Nevada, USA', model: 'epithermal_au', bbox: [-117.29, 37.46, -117.11, 37.60],
    why: 'The classic teaching site for mineral mapping from space. Compare the alunite–kaolinite and silica layers.' },
  { id: 'relincho', name: 'Relincho', place: 'Atacama, Chile', model: 'porphyry_cu_au', bbox: [-70.45, -28.60, -70.20, -28.45],
    why: 'An undeveloped porphyry copper deposit in bare desert, so the signal is not a mine.' },
  { id: 'goldfield', name: 'Goldfield', place: 'Nevada, USA', model: 'epithermal_au', bbox: [-117.28, 37.65, -117.12, 37.79],
    why: 'A historic high-sulfidation gold district with a broad alteration halo.' },
  { id: 'veladero', name: 'Veladero', place: 'San Juan, Argentina', model: 'epithermal_au', bbox: [-69.97, -29.49, -69.79, -29.33],
    why: 'A known miss. The model ranks the area of this large gold mine poorly. Work out why.' },
  { id: 'pilbara', name: 'Pilbara', place: 'Western Australia', model: 'lithium_pegmatite', bbox: [119.64, -21.12, 119.84, -20.94],
    why: 'Pegmatite country. Shows how weak indirect lithium evidence is.' },
];

export const DEFAULT_MODEL = 'porphyry_cu_au';
