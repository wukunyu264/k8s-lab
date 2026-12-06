import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

export function findChromium() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH

  const names = process.platform === 'win32'
    ? ['chrome.exe', 'msedge.exe', 'chromium.exe']
    : ['google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge']
  const onPath = (process.env.PATH ?? '').split(delimiter).filter(Boolean)
    .flatMap((dir) => names.map((name) => join(dir, name)))
  const installed = [
    process.env.LOCALAPPDATA,
    process.env.ProgramFiles,
    process.env['ProgramFiles(x86)'],
  ].filter(Boolean).flatMap((dir) => [
    join(dir, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    join(dir, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  ])
  const browser = [
    ...onPath,
    ...installed,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].find(existsSync)
  if (!browser) throw new Error('Set CHROME_PATH to the path of Chrome, Chromium, or Edge.')
  return browser
}

export function tempDirectory(prefix) {
  return mkdtempSync(join(tmpdir(), prefix))
}
