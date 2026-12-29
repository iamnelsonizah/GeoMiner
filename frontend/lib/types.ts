export type Ring = number[][];
export type AreaGeometry =
  | { type: 'Polygon'; coordinates: Ring[] }
  | { type: 'MultiPolygon'; coordinates: Ring[][] };

export type GroupKey = 'alteration' | 'iron' | 'structure';

export interface Settings {
  model: string;
  startDate: string;
  endDate: string;
  topPercent: number;
  minAreaHa: number;
  maskVegetation: boolean;
  excludeMines: boolean;
  /** Relative weights. Null means the model's own weights. */
  weights: Record<string, number> | null;
}

export interface FollowUpArea {
  target_id: string;
  rank: number | null;
  tier: number;
  score: number;
  score_low: number;
  score_high: number;
  stability_pct: number;
  area_ha: number;
  elevation_m: number | null;
  /** [latitude, longitude], always inside the area */
  point: [number, number];
  evidence: Record<string, number>;
  contributions: Record<string, number>;
  /** False when the area is no stronger than ordinary dry ground elsewhere. */
  stands_out: boolean;
  /** Unusual readings, but under the footprint needed to trust them. */
  too_small: boolean;
  /** Share of ordinary ground this area beats, 0 to 100. Null when it cannot be compared. */
  ordinary_index: number | null;
  ordinary_ranks: Record<string, number>;
  agreeing_groups: GroupKey[];
  mined_overlap_pct: number;
  model: string;
}

export interface AreaFeature {
  type: 'Feature';
  id: string;
  geometry: AreaGeometry;
  properties: FollowUpArea;
}

export interface RunInfo {
  engine_version: string;
  generated_at_utc: string;
  model: string;
  model_name: string;
  geometry: AreaGeometry;
  start_date: string;
  end_date: string;
  scene_counts: { sentinel2: number; aster: number };
  aster_used: boolean;
  weights: Record<string, number>;
  percentile_limits: Record<string, [number, number]>;
  top_percent: number;
  score_cutoff: number;
  min_area_ha: number;
  mask_vegetation: boolean;
  ndvi_limit: number;
  exclude_mines: boolean;
  grid: { crs: string; scale_m: number };
  reference_buffer_m: number;
}

export interface Coverage {
  area_ha: number;
  scored_pct: number;
  vegetated_pct: number;
  water_pct: number;
  built_or_crop_pct: number;
  no_clear_view_pct: number;
  mined_pct: number;
  aster_pct: number;
}

export interface AnalysisResult {
  targets: FollowUpArea[];
  excluded_targets: FollowUpArea[];
  geojson: { type: 'FeatureCollection'; features: AreaFeature[] };
  layers: Record<string, string>;
  coverage: Coverage;
  warnings: string[];
  ordinary_check: { stands_out: number; checkable: boolean; min_footprint_ha: number; limit: number; reference_places: number; test_places: number; false_alarms: number; experimental: boolean };
  run: RunInfo;
}

export interface PointReading {
  lat: number;
  lon: number;
  scored: boolean;
  score: number | null;
  elevation_m: number | null;
  reflectance: Record<string, number | null>;
  evidence: Record<string, number | null>;
  raw: Record<string, number | null>;
}

export type FieldStatus = 'unchecked' | 'supported' | 'rejected';
export interface FieldNote { status: FieldStatus; note: string }
export type FieldNotes = Record<string, FieldNote>;
