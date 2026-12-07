import type { Project } from './model';
import { validateProject } from './validate';
import bungalowJson from '../../samples/bungalow.house.json';
import familyJson from '../../samples/family-house.house.json';

export interface SampleInfo {
  id: string;
  name: string;
  description: string;
  /** Returns a fresh validated Project each call. */
  load(): Project;
}

const make = (id: string, name: string, description: string, json: unknown): SampleInfo => ({
  id,
  name,
  description,
  load: () => validateProject(JSON.parse(JSON.stringify(json))).project,
});

export function listSamples(): SampleInfo[] {
  return [
    make('bungalow', 'Bungalow', 'Single-storey 12 x 9 m house with 5 rooms and a gable roof.', bungalowJson),
    make('family-house', 'Family house', 'Two-storey 10 x 8 m house with living areas downstairs and bedrooms upstairs.', familyJson),
  ];
}
