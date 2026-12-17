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
  const { stdout } = await runCli(bin, ['image', 't2i', '--help'], 30_000).catch(() => ({ stdout: '' }));
  const list = stdout.replace(/\s+/g, '').match(/--model\[([^\]]+)\]/)?.[1];
  return list ? new Set(list.split('|')) : null;
}

const PROJECT_GONE = /project-not-found|reason=project/i;

const parseReport = (stdout) => {
  try {
    return JSON.parse(stdout.slice(stdout.indexOf('{')));
  } catch {
    return {};
  }
};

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
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.setEncoding('utf8').on('data', (chunk) => {
      stderr = (stderr + chunk).slice(-20_000);
    });
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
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
        projects: true,
      }));
      const available = new Set(provider.models.map(({ id }) => id));
      for (const [retired, successors] of Object.entries(RETIRED)) {
        const successor = successors.find((id) => available.has(id));
        if (successor) provider.aliases[retired] = successor;
      }
    },

    generate: ({ model, prompt, n, aspect, references, workspace }, hooks) =>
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
          const run = async (project) => {
            const target = project ? ['--project', project] : workspace?.name ? [`--project-name=${workspace.name}`] : [];
            const args = ['image', mode, ...refArgs.flat(), '--model', model.alias, '--aspect', aspect, '-n', String(n), ...target];
            const result = await runCli(bin, [...args, '--json', '--out', outDir, '--', prompt], timeoutMs);
            const report = parseReport(result.stdout);
            return { report, problem: report.error?.detail ?? lastProblem(result.stderr) ?? `Flow termino sin imagenes (codigo ${result.code})` };
          };

          let current = workspace?.current();
          let { report, problem } = await run(current);
          if (current && report.error && PROJECT_GONE.test(problem)) {
            workspace.forget(current);
            if (!workspace.replaceable) throw new Error('Ese proyecto ya no existe en Flow; genera sin "project" para crear otro');
            current = undefined;
            ({ report, problem } = await run());
          }
          const project = report.project_id ?? current;
          if (project) hooks.onProject(project);

          const files = (await readdir(outDir, { recursive: true })).filter((file) => IMAGE_FILE.test(file)).sort();
          for (const file of files) await hooks.onImage(await readFile(path.join(outDir, file)));
          if (!files.length) throw new Error(problem);
        } finally {
          await rm(workDir, { recursive: true, force: true });
        }
      }),
  };
  return provider;
}
