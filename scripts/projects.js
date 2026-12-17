#!/usr/bin/env node
import { config } from '../src/config.js';
import { KeyStore } from '../src/core/keys.js';
import { ProjectStore, isUuid, keyOwner } from '../src/core/projects.js';

const projects = new ProjectStore(config.paths.projects);
const [command, id, key] = process.argv.slice(2);

const commands = {
  list() {
    console.table(projects.list());
  },
  assign() {
    if (!isUuid(id) || !key) throw new Error('Uso: projects assign <id-del-proyecto> <clave: id o nombre>');
    const entry = new KeyStore(config.paths.keys).find(key);
    if (!entry) throw new Error(`No hay ninguna API key "${key}"`);
    projects.assign(keyOwner(entry.id), id.toLowerCase());
    console.log(`${id} asignado a ${entry.name}`);
  },
};

try {
  if (!commands[command]) throw new Error('Uso: projects <list|assign> [argumentos]');
  commands[command]();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
