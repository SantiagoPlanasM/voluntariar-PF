// El service worker (§365): `vite build` lo compila aparte como /sw.js y swBuild.ts completa los archivos y la versión.
import { installHandlers, type SwScope } from './swHandlers';

const { files, version } = JSON.parse('__SW_MANIFEST__') as { files: string[]; version: string };
installHandlers(globalThis as unknown as SwScope, files, version);
