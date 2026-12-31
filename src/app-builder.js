// Generate a responsive web app, installable mobile PWA, or Electron desktop shell.
import { mkdirSync, readdirSync, writeFileSync, readFileSync, copyFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseStage } from './pipeline.js'
import { buildNativeMobile } from './native-mobile.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const stripExports = source => source.replace(/^export /gm, '')

// App entry points belong to the application source, even when it uses packages.
export function validateAppSource(source) {
  const clean = source.split('\n').map(line => /^use\s+"[a-z][a-z0-9_-]*"/.test(line) ? '// package' : line).join('\n')
  const parsed = parseStage(clean)
  if (!parsed.ast) return
  const signatures = {
    app_title: [[], 'str'],
    app_label: [['i32'], 'str'],
    app_action: [['i32', 'i32'], 'i32'],
    app_initial: [[], 'i32'],
    app_button_count: [[], 'i32'],
    app_button_label: [['i32'], 'str'],
    app_input: [['i32', 'str'], 'i32'],
    app_input_label: [[], 'str'],
  }
  const required = new Set(['app_title', 'app_label', 'app_action'])
  for (const [name, [params, ret]] of Object.entries(signatures)) {
    const fn = parsed.ast.fns.find(f => f.name === name)
    if (!fn && !required.has(name)) continue
    if (!fn || fn.ret !== ret || fn.params.length !== params.length ||
        fn.params.some((p, i) => p.type !== params[i]) || fn.typeParams.length || fn.needs.length) {
      throw new Error('App requires ' + name + '(' + params.join(', ') + ') -> ' + ret + ' without effects')
    }
  }
}

export function buildApp(wasm, { target = 'web', output, name = 'Romeo App' } = {}) {
  if (['native-android', 'native-ios'].includes(target)) return buildNativeMobile(wasm, { target, output, name })
  if (!['web', 'mobile', 'desktop', 'android', 'ios'].includes(target)) throw new Error('target must be web, mobile, desktop, android or ios')
  if (!output) throw new Error('an output directory is required')
  const dir = resolve(output)
  if (existsSync(dir) && readdirSync(dir).length) throw new Error('output directory must be empty: ' + dir)
  mkdirSync(dir, { recursive: true })
  const nativeMobile = target === 'android' || target === 'ios'
  const webDir = nativeMobile ? join(dir, 'www') : dir
  mkdirSync(webDir, { recursive: true })
  const write = (file, text) => writeFileSync(join(webDir, file), text)
  const writeRoot = (file, text) => writeFileSync(join(dir, file), text)
  const runtime = stripExports(readFileSync(join(root, 'src/runner.js'), 'utf8'))
  const ui = stripExports(readFileSync(join(root, 'src/ui.js'), 'utf8').replace(/^import .* from '\.\/runner\.js'\n/m, ''))
  const bytes = Buffer.from(wasm).toString('base64')
  const bootstrap = [
    'const appBytes = Uint8Array.from(atob(' + JSON.stringify(bytes) + '), c => c.charCodeAt(0))',
    "mountRomeoApp(document.getElementById('app'), appBytes).catch(error => {",
    "  document.getElementById('app').textContent = error.message",
    '})',
  ]
  if (target === 'mobile') bootstrap.push("if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('./sw.js').catch(console.warn)")
  const bundle = runtime + '\n' + ui + '\n' + bootstrap.join('\n')
  write('app.js', bundle)
  const manifestLink = target === 'mobile' ? '<link rel="manifest" href="manifest.webmanifest">' : ''
  const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c])
  write('index.html', '<!doctype html>\n<html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">' +
    '<title>' + escapeHtml(name) + '</title>' + manifestLink +
    '<link rel="stylesheet" href="style.css"><script defer src="app.js"></script></head>' +
    '<body><main id="app" aria-live="polite"></main></body></html>\n')
  copyFileSync(join(root, 'assets/ui/style.css'), join(webDir, 'style.css'))
  if (target === 'mobile') {
    for (const size of [192, 512]) copyFileSync(join(root, 'assets/ui/icon-' + size + '.png'), join(dir, 'icon-' + size + '.png'))
    write('manifest.webmanifest', JSON.stringify({
      name, short_name: name, start_url: './index.html', scope: './', display: 'standalone',
      background_color: '#161a23', theme_color: '#345dc9',
      icons: [192, 512].map(size => ({ src: 'icon-' + size + '.png', sizes: size + 'x' + size, type: 'image/png' })),
    }, null, 2))
    let revision = 0
    for (const char of bundle + readFileSync(join(root, 'assets/ui/style.css'), 'utf8')) {
      revision = (revision * 31 + char.codePointAt(0)) >>> 0
    }
    write('sw.js', [
      "const prefix = 'romeo-app:' + self.registration.scope + ':'",
      'const cacheName = prefix + ' + JSON.stringify(String(revision)),
      "const files = ['./', './index.html', './app.js', './style.css', './manifest.webmanifest', './icon-192.png', './icon-512.png']",
      "self.addEventListener('install', e => e.waitUntil(caches.open(cacheName).then(c => c.addAll(files))))",
      "self.addEventListener('activate', e => e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith(prefix) && k !== cacheName).map(k => caches.delete(k))))))",
      "self.addEventListener('fetch', e => { if (e.request.method === 'GET') e.respondWith(caches.open(cacheName).then(c => c.match(e.request)).then(r => r || fetch(e.request))) })",
    ].join('\n') + '\n')
  }
  if (target === 'desktop') {
    writeRoot('desktop.cjs', [
      "const { app, BrowserWindow } = require('electron')",
      "const path = require('node:path')",
      "function openWindow() {",
      "  const window = new BrowserWindow({ width: 900, height: 650 })",
      "  window.loadFile(path.join(__dirname, 'index.html'))",
      "}",
      "app.whenReady().then(() => { openWindow(); app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) openWindow() }) })",
      "app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })",
    ].join('\n') + '\n')
    writeRoot('package.json', JSON.stringify({ name: 'romeo-desktop-app', version: '1.0.0', private: true, main: 'desktop.cjs', scripts: { start: 'electron .' } }, null, 2) + '\n')
    writeRoot('README.md', '# Desktop app\n\nRun `npm install --save-dev electron`, then `npm start`.\n')
  } else if (nativeMobile) {
    const slug = name.toLowerCase().replace(/[^a-z0-9]/g, '') || 'app'
    writeRoot('capacitor.config.json', JSON.stringify({
      appId: 'com.romeo.app' + slug, appName: name, webDir: 'www',
    }, null, 2) + '\n')
    writeRoot('package.json', JSON.stringify({
      name: 'romeo-' + target + '-app', version: '1.0.0', private: true,
      scripts: { sync: 'cap sync', open: 'cap open ' + target },
    }, null, 2) + '\n')
    writeRoot('README.md', '# ' + target + ' app\n\n' +
      'Choose your app ID in capacitor.config.json before creating the native project.\n\n' +
      'Run:\n\n    npm install @capacitor/core @capacitor/' + target +
      '\n    npm install --save-dev @capacitor/cli\n    npx cap add ' + target +
      '\n    npm run sync\n    npm run open\n\n' +
      'Install the platform SDK first. iOS development requires macOS and Xcode.\n')
  } else {
    write('README.md', '# ' + name + '\n\nServe this directory using a local HTTP server. ' +
      (target === 'mobile' ? 'For installation and offline use, serve over HTTPS or localhost.\n' : 'Open index.html in a browser.\n'))
  }
  return dir
}
