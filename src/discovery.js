// Application discovery entries describe the shipped examples and their limits.
export const APPLICATIONS = [
  { name: 'games', status: 'browser starter', command: 'node examples/discovery/build-game.mjs romeo-game', detail: 'Canvas game with a Romeo movement kernel. Serve the generated directory over HTTP.' },
  { name: 'websites', status: 'host integration', command: 'node src/cli.js web examples/discovery/game.romeo -o game-web', detail: 'JavaScript module and HTML shell.' },
  { name: 'web backends', status: 'host starter', command: 'node examples/discovery/api.mjs', detail: 'Node HTTP server calling a Romeo function.' },
  { name: 'AI inference', status: 'Python bridge', command: 'PYTHONPATH=integrations/python python3 integrations/python/examples/inference.py', detail: 'CPU numeric inference with fixed-size vectors.' },
  { name: 'AI GPU training', status: 'unavailable', detail: 'No GPU compiler or training runtime. A Python host may use its own ML frameworks.' },
  { name: 'mobile apps', status: 'scaffold', command: 'node src/cli.js app examples/counter_app.romeo --target android -o counter-android', detail: 'Capacitor Android or iOS scaffold; platform SDK required.' },
  { name: 'desktop apps', status: 'scaffold', command: 'node src/cli.js app examples/counter_app.romeo --target desktop -o counter-desktop', detail: 'Electron shell; Electron installation required.' },
  { name: 'automation', status: 'host starter', command: 'node src/cli.js run examples/discovery/automation.romeo --host examples/discovery/automation-host.mjs', detail: 'Node filesystem integration via host_call.' },
  { name: 'scientific computing', status: 'bundled kernels', command: 'node src/cli.js run examples/packages.romeo', detail: 'Vector, matrix, statistics and numeric packages.' },
  { name: 'enterprise software', status: 'host integration', command: 'node examples/discovery/api.mjs', detail: 'HTTP host example. No full enterprise framework is bundled.' },
  { name: 'operating systems', status: 'unavailable', detail: 'No freestanding kernel target.' },
  { name: 'embedded devices', status: 'unavailable', detail: 'No bare-metal target or device SDK.' },
  { name: 'native compilation', status: 'unavailable', detail: 'The compiler emits WebAssembly.' },
]

export function discoverApplications(query = '') {
  const q = query.toLowerCase()
  return APPLICATIONS.filter(item => (item.name + ' ' + item.status + ' ' + item.detail).toLowerCase().includes(q))
}
