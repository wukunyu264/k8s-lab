/**
 * Bundles the simulator test suite with Vite's SSR build and runs it.
 * Keeps the test free of any extra tooling dependency.
 */
import { build } from 'vite'
import { pathToFileURL } from 'node:url'
import { rm } from 'node:fs/promises'

const outDir = 'node_modules/.cache/k8slab-tests'
const outFile = `${outDir}/sim.test.mjs`

await rm(outDir, { recursive: true, force: true })

await build({
  configFile: false,
  logLevel: 'warn',
  build: {
    ssr: 'test/sim.test.ts',
    outDir,
    emptyOutDir: true,
    target: 'node20',
    minify: false,
    sourcemap: false,
    rollupOptions: {
      output: { entryFileNames: 'sim.test.mjs' },
    },
  },
})

await import(pathToFileURL(outFile).href)
