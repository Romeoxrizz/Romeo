# Romeo 2.2 preview

## Native arrays

The C backend supports fixed-size arrays, array literals and repeats, indexing,
element assignment, length and iteration. Arrays are shared by reference.
Allocations live until process exit. Large allocation-heavy programs may use
substantial memory. Structs, enums, string values, generics and host calls
remain unsupported in native builds.

## Native mobile controls

Generate an Android or iOS project from an app-contract Romeo file.

    node src/cli.js app examples/counter_app.romeo --target native-android -o android-app
    node src/cli.js app examples/counter_app.romeo --target native-ios -o ios-app

Android uses Kotlin views and iOS uses SwiftUI controls. A local WebView
executes the bundled Romeo Wasm module and exchanges app state with the
native controls. The generated projects provide title, label, buttons and
an optional input field. Android requires JDK 17, Gradle 8.9 and SDK 35.
iOS requires macOS, Xcode and XcodeGen. Native builds have not been verified
on this Linux machine.

## Optional GPU training

Install a PyTorch build appropriate for your machine, then run

    PYTHONPATH=integrations/python python3 integrations/python/examples/train_torch.py --device cuda

Use `--device mps` on supported Apple hardware or `--device cpu` for CPU
execution. The adapter supports PyTorch modules, optimizers and loss
functions. Romeo computes features through the Python bridge. Training runs
in PyTorch. GPU execution requires a working accelerator and was not tested
in this environment.

## Static registry hosting

Publish packages locally and export a static site.

    node tools/registry.mjs publish packages/math --registry local-registry
    node tools/registry.mjs export local-registry --out registry-site

Upload the contents of registry-site to a static web host. The directory
contains an index, package records and a browsable package list. Once hosted,
install with the site's base URL.

    node tools/registry.mjs add math@1.0.0 --registry https://YOUR-HOST/PATH --project my-project

A public URL requires an existing hosting account or server. No public
service has been deployed by this release.

## Verification

The JavaScript test suite and Python bridge tests were run on Linux.
Mobile platform builds, GPU training and a live public deployment remain
unverified.
