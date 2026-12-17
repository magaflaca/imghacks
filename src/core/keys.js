import { createHash, randomBytes } from 'node:crypto';
import { JsonFile } from './jsonFile.js';

const PREFIX = 'imh_';
const digestOf = (key) => createHash('sha256').update(key).digest('hex');

export class KeyStore {
  #file;

  constructor(file) {
    this.#file = new JsonFile(file, []);
  }

  list() {
    return this.#file.read().map(({ id, name, createdAt }) => ({ id, name, createdAt }));
  }

  find(idOrName) {
    return this.list().find(({ id, name }) => id === idOrName || name === idOrName);
  }

  create(name) {
    const key = PREFIX + randomBytes(24).toString('hex');
    const entry = { id: key.slice(0, 12), name, hash: digestOf(key), createdAt: new Date().toISOString() };
    this.#file.write([...this.#file.read(), entry]);
    return { ...entry, key };
  }

  revoke(idOrName) {
    const entries = this.#file.read();
    const kept = entries.filter(({ id, name }) => id !== idOrName && name !== idOrName);
    this.#file.write(kept);
    return entries.length - kept.length;
  }

  verify(key) {
    if (!key?.startsWith(PREFIX)) return null;
    const digest = digestOf(key);
    return this.#file.read().find((entry) => entry.hash === digest) ?? null;
  }
}
