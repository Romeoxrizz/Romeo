// Generate native Android and iOS controls backed by a local Romeo Wasm runtime.
import { mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const template = name => readFileSync(join(root, 'templates/native-mobile', name), 'utf8')

export function buildNativeMobile(wasm, { target, output, name = 'Romeo App' }) {
  if (!['native-android', 'native-ios'].includes(target)) throw new Error('Unknown native mobile target')
  const dir = resolve(output)
  if (existsSync(dir) && readdirSync(dir).length) throw new Error('output directory must be empty: ' + dir)
  mkdirSync(dir, { recursive: true })
  const write = (path, content) => {
    const full = join(dir, path)
    mkdirSync(join(full, '..'), { recursive: true })
    writeFileSync(full, content)
  }
  const runtime = readFileSync(join(root, 'src/runner.js'), 'utf8').replace(/^export /gm, '')
  const bridge = runtime + '\n' + `
let appExports, appState;
function readAppString(ptr) {
  const memory = appExports.memory.buffer;
  const n = new DataView(memory).getUint32(ptr >>> 0, true);
  return new TextDecoder().decode(new Uint8Array(memory, (ptr >>> 0) + 4, n));
}
function writeAppString(text) {
  const bytes = new TextEncoder().encode(text);
  const ptr = appExports.__alloc(bytes.length + 4) >>> 0;
  if (!ptr) throw new Error('Allocation failed');
  new DataView(appExports.memory.buffer).setUint32(ptr, bytes.length, true);
  new Uint8Array(appExports.memory.buffer, ptr + 4, bytes.length).set(bytes);
  return ptr;
}
function sendApp() {
  const count = appExports.app_button_count ? appExports.app_button_count() : 1;
  const snapshot = {
    title: readAppString(appExports.app_title()),
    label: readAppString(appExports.app_label(appState)),
    buttons: Array.from({length: Math.max(0, count)}, (_, i) =>
      appExports.app_button_label ? readAppString(appExports.app_button_label(i)) : 'Continue'),
    input: appExports.app_input ? (appExports.app_input_label ? readAppString(appExports.app_input_label()) : 'Input') : null
  };
  if (window.RomeoAndroid) window.RomeoAndroid.update(JSON.stringify(snapshot));
  else if (window.webkit?.messageHandlers?.romeo) window.webkit.messageHandlers.romeo.postMessage(snapshot);
}
function romeoAction(id) { appState = appExports.app_action(appState, id); sendApp(); }
function romeoInput(text) {
  if (appExports.app_input) appState = appExports.app_input(appState, writeAppString(text));
  sendApp();
}
async function startRomeo() {
  const bytes = Uint8Array.from(atob('__ROMEO_BYTES__'), c => c.charCodeAt(0));
  appExports = await instantiate(bytes, {print: () => {}});
  appState = appExports.app_initial ? appExports.app_initial() : 0;
  sendApp();
}
`.replace('__ROMEO_BYTES__', Buffer.from(wasm).toString('base64'))
  const asset = target === 'native-android' ? 'app/src/main/assets' : 'RomeoApp/Resources'
  write(asset + '/index.html', '<!doctype html><html><head><meta charset="utf-8"></head><body><script src="bridge.js"></script></body></html>')
  write(asset + '/bridge.js', bridge + '\nstartRomeo().catch(error => console.error(error));\n')
  if (target === 'native-android') {
    for (const file of ['settings.gradle.kts', 'build.gradle.kts', 'app/build.gradle.kts',
      'app/src/main/AndroidManifest.xml', 'app/src/main/java/com/romeo/app/MainActivity.kt'])
      write(file, template('android/' + file))
  } else {
    write('project.yml', template('ios/project.yml'))
    write('RomeoApp/RomeoApp.swift', template('ios/RomeoApp.swift'))
  }
  write('README.md', target === 'native-android'
    ? '# Native Android UI\n\nOpen this folder in Android Studio with JDK 17 and Android SDK 35. Use Gradle 8.9 to build `app`. Native buttons and text fields communicate with the bundled Romeo runtime.\n'
    : '# Native iOS UI\n\nOn macOS install Xcode and XcodeGen, run `xcodegen generate`, then open RomeoApp.xcodeproj. Native SwiftUI controls communicate with the bundled Romeo runtime.\n')
  return dir
}
