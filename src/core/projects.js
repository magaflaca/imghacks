import { HttpError, badRequest } from './errors.js';
import { JsonFile } from './jsonFile.js';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const MAX_NAME = 80;

export const isUuid = (value) => typeof value === 'string' && UUID.test(value);
export const keyOwner = (keyId) => `key:${keyId}`;

// Que proyecto de Flow es de quien: cada dueno es una API key o un navegador.
export class ProjectStore {
  #file;

  constructor(file) {
    this.#file = new JsonFile(file, {});
  }

  list() {
    return Object.entries(this.#file.read()).map(([id, entry]) => ({ id, ...entry }));
  }

  owns(owner, id) {
    return this.#file.read()[id]?.owner === owner;
  }

  latest(owner) {
    return this.list().findLast((project) => project.owner === owner)?.id;
  }

  assign(owner, id) {
    if (this.owns(owner, id)) return;
    const { [id]: _, ...rest } = this.#file.read();
    this.#file.write({ ...rest, [id]: { owner, createdAt: new Date().toISOString() } });
  }

  forget(id) {
    const { [id]: _, ...rest } = this.#file.read();
    this.#file.write(rest);
  }
}

// Un espacio le dice al proveedor en que proyecto generar y anota el que se uso.
// `replaceable`: si el proyecto ya no existe, se empieza otro en vez de fallar.
const workspace = (projects, { owner, name, replaceable, current }) => ({
  name,
  replaceable,
  current,
  remember: (id) => projects.assign(owner, id),
  forget: (id) => projects.forget(id),
});

export function apiWorkspace(projects, owner, body, model) {
  const { project, project_name: name } = body;
  if (project == null && name == null) return workspace(projects, { owner, current: () => undefined });

  if (!model.projects) throw badRequest(`${model.id} no usa proyectos; usa un modelo Gemini`, 'projects_unsupported');
  if (project != null && name != null) throw badRequest('Usa "project" o "project_name", no los dos');
  if (name != null && (typeof name !== 'string' || !name.trim() || name.trim().length > MAX_NAME)) {
    throw badRequest(`"project_name" debe ser un texto de 1 a ${MAX_NAME} caracteres`);
  }
  if (project != null && !isUuid(project)) throw badRequest('"project" debe ser el id que devolvio otra generacion');
  const id = project?.toLowerCase();
  if (id && !projects.owns(owner, id)) {
    throw new HttpError(404, 'project_not_found', 'Ese proyecto no existe o no pertenece a tu API key');
  }
  return workspace(projects, { owner, name: name?.trim(), current: () => id });
}

export function webWorkspace(projects, visitor) {
  if (!isUuid(visitor)) return undefined;
  const owner = `web:${visitor.toLowerCase()}`;
  return workspace(projects, {
    owner,
    name: `web ${visitor.slice(0, 8).toLowerCase()}`,
    replaceable: true,
    current: () => projects.latest(owner),
  });
}
