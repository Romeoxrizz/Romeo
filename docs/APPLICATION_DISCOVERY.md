# Application discovery

Run `node src/cli.js discover` from the project directory.
Use `node src/cli.js discover games` to filter, or add `--json`
for machine-readable results.

The catalog identifies which entries are runnable starters, host integrations,
scaffolds or unavailable targets. Commands assume the project directory is
the working directory.

## Try the game

    node examples/discovery/build-game.mjs romeo-game
    python3 -m http.server --directory romeo-game 8080

Open http://localhost:8080 and use the arrow keys.

## Try the 3D game

    node examples/discovery/build-orbit.mjs orbital-last-light
    python3 -m http.server --directory orbital-last-light 8080

Open http://localhost:8080. Use WASD or arrow keys to steer and Space to fire.
Touch controls are shown on narrow screens. The simulation helpers are compiled
from `examples/discovery/orbit.romeo`; the WebGL renderer is in `orbit.html`.

## Try the API

    node examples/discovery/api.mjs

Visit http://127.0.0.1:8082/price?price=100&rate=0.2

## Try automation

    node src/cli.js run examples/discovery/automation.romeo --host examples/discovery/automation-host.mjs

The example calls a Node filesystem function through Romeo's host interface.

Mobile and desktop starters require their respective external SDKs.
GPU training, bare-metal embedded targets, operating-system kernels and
standalone native compilation are unavailable in this compiler.
