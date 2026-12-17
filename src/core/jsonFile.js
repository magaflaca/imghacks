import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// Documento JSON en disco que se relee solo si otro proceso (los scripts) lo cambia.
export class JsonFile {
  #value;
  #loadedAt = -1;

  constructor(file, empty) {
    this.file = file;
    this.empty = empty;
  }

  read() {
    const mtime = existsSync(this.file) ? statSync(this.file).mtimeMs : 0;
    if (mtime !== this.#loadedAt) {
      this.#value = mtime ? JSON.parse(readFileSync(this.file, 'utf8')) : structuredClone(this.empty);
      this.#loadedAt = mtime;
    }
    return this.#value;
  }

  write(value) {
    mkdirSync(path.dirname(this.file), { recursive: true });
    const draft = `${this.file}.tmp`;
    writeFileSync(draft, JSON.stringify(value, null, 2), { mode: 0o600 });
    renameSync(draft, this.file);
    this.#loadedAt = -1;
  }
}
