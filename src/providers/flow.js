import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createQueue } from '../core/queue.js';

const ASPECTS = ['1:1', '3:4', '4:3', '9:16', '16:9'];
const IMAGE_FILE = /\.(png|jpe?g|webp)$/i;

const CATALOG = [
  { id: 'nano-banana-2.1', alias: 'nano2', name: 'Nano Banana 2.1', description: 'Gemini rapido y equilibrado', maxReferences: 4 },
  { id: 'nano-banana-3', alias: 'nano3', name: 'Nano Banana 3', description: 'Gemini de maxima calidad y precision', maxReferences: 3, optional: true },
  { id: 'nano-banana-2-lite', alias: 'nano2-lite', name: 'Nano Banana 2 Lite', description: 'Gemini ligero, el mas veloz', maxReferences: 3 },
];

// Ids retirados por Google que la API sigue aceptando: van al primer sucesor disponible.
const RETIRED = { 'nano-banana-pro': ['nano-banana-3', 'nano-banana-2.1'] };

async function supportedAliases(bin) {
  const { output } = await runCli(bin, ['image', 't2i', '--help'], 30_000).catch(() => ({ output: '' }));
  const list = output.replace(/\s+/g, '').match(/--model\[([^\]]+)\]/)?.[1];
  return list ? new Set(list.split('|')) : null;
}

const lastProblem = (output) => {
  const lines = output.split('\n').reverse();
  for (const line of lines) {
    if (!line.startsWith('{')) continue;
    try {
      const { problem } = JSON.parse(line);
      if (problem) return problem.detail ?? problem.title;
    } catch {}
  }
  return lines.find((line) => line.trim() && !line.startsWith('{'))?.trim();
};

function runCli(bin, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, GFLOW_CLI_UPDATE_CHECK: '0', GFLOW_CLI_LEASE_WAIT_SECONDS: '300' },
    });
    let output = '';
    const collect = (chunk) => {
      output = (output + chunk).slice(-20_000);
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, output });
    });
  });
}

export function createFlowProvider({ bin, concurrency, timeoutMs }) {
  const queue = createQueue(concurrency);

  const provider = {
    id: 'flow',
    queue,
    models: [],
    aliases: {},

    async start() {
      const supported = await supportedAliases(bin);
      provider.models = CATALOG.filter(({ alias, optional }) => (supported ? supported.has(alias) : !optional)).map((model) => ({
        ...model,
        aspects: ASPECTS,
        maxImages: 4,
        adult: false,
        styles: [],
      }));
      const available = new Set(provider.models.map(({ id }) => id));
      for (const [retired, successors] of Object.entries(RETIRED)) {
        const successor = successors.find((id) => available.has(id));
        if (successor) provider.aliases[retired] = successor;
      }
    },

    generate: ({ model, prompt, n, aspect, references }, hooks) =>
      queue.run(async () => {
        hooks.onStart();
        const workDir = await mkdtemp(path.join(os.tmpdir(), 'imghacks-flow-'));
        const outDir = path.join(workDir, 'out');
        try {
          await mkdir(outDir);
          const refArgs = await Promise.all(
            references.map(async ({ data, ext }, index) => {
              const file = path.join(workDir, `ref-${index}.${ext}`);
              await writeFile(file, data);
              return ['--ref', file];
            }),
          );
          const mode = references.length ? 'i2i' : 't2i';
          const args = ['image', mode, ...refArgs.flat(), '--model', model.alias, '--aspect', aspect, '-n', String(n), '--out', outDir, '--', prompt];
          const { code, output } = await runCli(bin, args, timeoutMs);
          const files = (await readdir(outDir, { recursive: true })).filter((file) => IMAGE_FILE.test(file)).sort();
          for (const file of files) await hooks.onImage(await readFile(path.join(outDir, file)));
          if (!files.length) throw new Error(lastProblem(output) ?? `Flow termino sin imagenes (codigo ${code})`);
        } finally {
          await rm(workDir, { recursive: true, force: true });
        }
      }),
  };
  return provider;
}
