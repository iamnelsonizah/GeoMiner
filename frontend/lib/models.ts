import type { GroupKey } from './types';

// Mirrors backend/prospectivity_model.py. backend/test_frontend_sync.py fails
// if the two drift apart, so the weights shown are the weights used.
import catalogue from './catalogue.json';
import examples from './examples.json';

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

// backend/export_examples.py saves a finished run for each of these in public/examples.
export const EXAMPLES = examples as Example[];

export const DEFAULT_MODEL = 'porphyry_cu_au';
