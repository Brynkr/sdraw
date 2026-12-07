import type { Project } from '../core/model';
import { parseProjectJson, ProjectParseError } from '../core/validate';

export const PROJECT_EXTENSION = '.house.json';

/** Serialise a project to pretty JSON text (.house.json). */
export function serializeProject(project: Project): string {
  return JSON.stringify(project, null, 2);
}

export interface DeserializeResult { project: Project; warnings: string[] }

/** Parse and validate .house.json text. Throws ProjectParseError with a readable message. */
export function deserializeProject(text: string): DeserializeResult {
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  if (!clean.trim()) throw new ProjectParseError('The file is empty.');
  return parseProjectJson(clean);
}

/** Decode raw bytes (UTF-8) and deserialise. */
export function deserializeProjectBytes(data: ArrayBuffer): DeserializeResult {
  return deserializeProject(new TextDecoder('utf-8').decode(data));
}

/** File-name friendly version of the project name. */
export function projectFileName(name: string): string {
  const stem = name.trim().replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, '-').replace(/^-+|-+$/g, '') || 'house';
  return stem + PROJECT_EXTENSION;
}
