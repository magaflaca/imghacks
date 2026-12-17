import { existsSync } from 'node:fs';
import { launch } from 'puppeteer-core';

const GENERATOR_PAGE = 'https://perchance.org/ai-text-to-image-generator';
const GENERATOR_FRAME = /^https:\/\/[0-9a-f]{16,}\.perchance\.org\//;
const RECOVERABLE = /context was destroyed|navigation|detached/i;

const BROWSER_CANDIDATES = [
  '/usr/bin/google-chrome',
  '/usr/bin/chromium-browser',
  '/usr/bin/chromium',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function findBrowser(preferred) {
  const found = [preferred, ...BROWSER_CANDIDATES].filter(Boolean).find(existsSync);
  if (!found) throw new Error('No se encontro Chrome; define HACKS_BROWSER');
  return found;
}

// Perchance solo entrega imagenes a un navegador real que haya pasado su Turnstile:
// se carga la pagina oficial y se genera con el plugin que ella misma usa.
export class PerchanceClient {
  #browser = null;
  #page = null;

  constructor({ proxy, userDataDir, browserPath, loadTimeoutMs }) {
    this.proxy = proxy;
    this.userDataDir = userDataDir;
    this.browserPath = browserPath;
    this.loadTimeoutMs = loadTimeoutMs;
  }

  get started() {
    return Boolean(this.#page);
  }

  async start() {
    if (this.#page) return;
    this.#browser = await launch({
      executablePath: findBrowser(this.browserPath),
      headless: false,
      userDataDir: this.userDataDir,
      defaultViewport: null,
      protocolTimeout: 300_000,
      args: [
        '--window-size=1280,900',
        '--window-position=-2400,-2400',
        '--disable-blink-features=AutomationControlled',
        '--no-first-run',
        '--no-sandbox',
        '--disable-dev-shm-usage',
        '--use-gl=angle',
        '--use-angle=swiftshader-webgl',
        ...(this.proxy ? [`--proxy-server=${this.proxy}`] : []),
      ],
    });
    this.#page = (await this.#browser.pages())[0] ?? (await this.#browser.newPage());
    await this.#page.evaluateOnNewDocument(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
    });
    await this.#page.goto(GENERATOR_PAGE, { waitUntil: 'domcontentloaded', timeout: 60_000 }).catch(() => {});
    await this.#generatorFrame();
  }

  async #generatorFrame() {
    const deadline = Date.now() + this.loadTimeoutMs;
    while (Date.now() < deadline) {
      const frame = this.#page.frames().find((candidate) => GENERATOR_FRAME.test(candidate.url()));
      const ready = await frame?.evaluate(() => document.body?.innerText.length > 100).catch(() => false);
      if (ready) return frame;
      await sleep(1000);
    }
    throw new Error('El generador de Perchance no cargo (challenge de Cloudflare atascado)');
  }

  async generate({ prompt, negativePrompt, resolution, guidance = 7, timeoutMs }) {
    await this.start();
    // seed debe ser el NUMERO -1: como string el backend lo fija en 0 y repite la imagen.
    const request = { prompt, negativePrompt, resolution, guidanceScale: Number(guidance), seed: -1, hideGalleryButtons: true };

    for (let attempt = 1; ; attempt++) {
      try {
        const dataUrl = await this.#runPlugin(request, timeoutMs);
        return Buffer.from(dataUrl.split(',')[1], 'base64');
      } catch (err) {
        if (attempt >= 3 || !RECOVERABLE.test(String(err))) throw err;
      }
    }
  }

  // Se usa el text-to-image-plugin de la propia pagina: el embed ya no genera solo, pide a la
  // pagina que codifique el prompt con codigo de Perchance que el plugin instala al llamarlo.
  async #runPlugin(request, timeoutMs) {
    const frame = await this.#generatorFrame();
    return frame.evaluate(
      async ({ request, timeoutMs }) => {
        const plugin = Object.entries(window).find(([name]) => /^___textToImagePlugin\d+$/.test(name))?.[1];
        if (typeof plugin !== 'function') throw new Error('Perchance cambio su pagina: no se encontro su plugin de imagenes');
        let timer;
        const expired = new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('Perchance no entrego la imagen a tiempo')), timeoutMs);
        });
        try {
          const result = String(await Promise.race([plugin(request), expired]));
          if (!result.startsWith('data:image/')) throw new Error(`Perchance no devolvio una imagen: ${result.slice(0, 120)}`);
          return result;
        } finally {
          clearTimeout(timer);
        }
      },
      { request, timeoutMs },
    );
  }

  async close() {
    const browser = this.#browser;
    this.#browser = null;
    this.#page = null;
    await browser?.close().catch(() => {});
  }
}
