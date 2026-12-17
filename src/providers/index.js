import { createFlowProvider } from './flow.js';
import { createHacksProvider } from './hacks/index.js';
import { createMockProvider } from './mock.js';

const FACTORIES = {
  flow: (config) => createFlowProvider(config.flow),
  hacks: (config, log) => createHacksProvider(config.hacks, { profilesDir: config.paths.profiles, log }),
  mock: () => createMockProvider(),
};

export function createRegistry(config, log) {
  const providers = config.providers.map((id) => {
    if (!FACTORIES[id]) throw new Error(`Proveedor desconocido: ${id}`);
    return FACTORIES[id](config, log);
  });
  const models = new Map();
  const aliases = new Map();

  return {
    get: (id) => models.get(id) ?? models.get(aliases.get(id)),
    adultModel: () => [...models.values()].find((model) => model.adult),
    list: () =>
      [...models.values()].map(({ id, name, description, aspects, maxImages, maxReferences, adult, styles, projects, provider }) => ({
        id,
        name,
        description,
        aspects,
        max_images: maxImages,
        max_references: maxReferences,
        adult,
        styles,
        projects: Boolean(projects),
        queue: provider.queue.pending + provider.queue.active,
      })),
    async start() {
      await Promise.all(providers.map((provider) => provider.start?.()));
      for (const provider of providers) {
        for (const model of provider.models) models.set(model.id, { ...model, provider });
        for (const [alias, id] of Object.entries(provider.aliases ?? {})) aliases.set(alias, id);
      }
    },
    stop: () => Promise.all(providers.map((provider) => provider.stop?.())),
  };
}
