# Xverse air-gap verifier

Standalone decoding and hash reconstruction for Xverse verification codes. It supports invoke v3, deploy-account v3, SNIP-9 v2 outside execution, SNIP-12 messages and vault private key approval. Decoding and hashing require no network or extension installation.

## Set up the downloaded verifier

1. On a second trusted device, open the [official Xverse verifier releases page](https://github.com/secretkeylabs/xverse-airgap-verifier/releases) and choose a release. Its description lists the full 64-character SHA-256 of that release's `index.html`. Read the checksum on this device, separate from the signing computer: a compromised computer could replace both the file and the checksum displayed on it. The checksum guards against a tampered download or a compromised computer, not against a compromised release: the file and its checksum come from the same release page.
2. Download that release's `index.html` asset and move it to the offline desktop.
3. Before opening the file, compute its SHA-256 on the offline desktop. Open a terminal in the folder containing `index.html` and run the command for your OS:

   | OS | Command | Standard tool |
   | --- | --- | --- |
   | macOS | `shasum -a 256 index.html` | `shasum` |
   | Linux | `sha256sum index.html` | GNU Coreutils |
   | Windows PowerShell | `Get-FileHash -Algorithm SHA256 -LiteralPath .\index.html` | PowerShell `Get-FileHash` |

4. Compare the computed hash with the published value read on the second device. Compare every character; uppercase and lowercase hex mean the same value. If the release has no checksum, or the computed checksum differs from it, **stop, delete the file, and try again later or [contact Xverse support](https://support.xverse.app/hc/en-us)**. Setup is incomplete until the computed hash matches the published one.
5. Disconnect networking using the operating system, then open the checked `index.html` directly in current desktop Chrome, Firefox or Safari, using a `file://` URL. Allow camera access in the browser and OS when prompted. Point the camera at the verification QR code on the signing computer. Compare every hash character with your Ledger before signing.

The page never verifies itself and displays no checksum of its own file. Its version identifies the release; it does not prove authenticity. Repeat the download and checksum steps for every update or retried download. An older file continues to support its existing payload versions.

The "Online" or "Offline" pill in the header is only the browser's network-status hint; its visually hidden text makes screen readers announce "Offline (as reported by this browser)". It proves neither network isolation nor file integrity. Verification works in either reported state. The released HTML makes no network requests, including for fonts, and uses no analytics or persistent storage. It holds no keys and never asks for a seed phrase, private key or other secret.

## Build and check a release

Normal installation, tests and builds use only this repository and its locked npm dependencies. No sibling checkout or core package build is required. Install dependencies while online, before moving the HTML file to an offline device.

For a release rebuild, use the intended release tag's source and unchanged `package-lock.json`. The verified build toolchain is Node **24.21.0** and npm **11.19.0**. Keep the toolchain and platform the same when comparing builds. The package also permits Node 24.14 or newer with npm 11 for development.

```sh
npm ci --dangerously-allow-all-scripts
npm run typecheck
npx vitest run
npm run build
npx playwright install chromium
npm run test:artifact
sha256sum dist/index.html
```

The only build output is `dist/index.html`. JavaScript, CSS, token icons and the Inter font are embedded. The build injects a Content Security Policy before scripts and styles. It denies network destinations, connections, workers, objects, forms and base URLs, permitting inline scripts/styles, fonts embedded as data URLs, and only local data/blob images and blob media. Inline code permissions are needed for the single-file app. The policy follows the [CSP source and fallback rules](https://www.w3.org/TR/CSP/).

`tests/release.test.ts` builds twice and checks the output files, resource references, CSP, matching SHA-256 values and the development-server distinction. `npm run test:artifact` opens the built file with networking disabled in headless Chromium, feeds a known QR through the real decoder, checks the displayed hash, exercises Raw data and Scan another, and checks for network requests, console errors and storage after scanning and reloading. The PNG fixture in `tests/fixtures/invokeV3-sepolia.png` encodes the vendored `invokeV3-sepolia` vector. Playwright's browser installation is for testing only; users need only the HTML and a supported browser.

To compare two normal release builds on Linux with the same installed inputs:

```sh
npm run build
verifier_first_checksum="$(mktemp)"
sha256sum dist/index.html > "$verifier_first_checksum"
npm run build
sha256sum --check "$verifier_first_checksum"
```

Require `dist/index.html: OK`. Any difference blocks publication; investigate the source, lockfile, toolchain and platform before rebuilding.

Before publishing, open the exact artifact offline in current desktop Chrome, Firefox and Safari and scan a known vector. Check camera permissions and scan/reload behavior in each browser. The automated smoke covers Chromium; Firefox and Safari need separate release checks.

Publish a release on the [releases page](https://github.com/secretkeylabs/xverse-airgap-verifier/releases) from the release tag, with the exact `index.html` as its only asset. Its description gives the release version, the full SHA-256, the source tag and commit, the toolchain versions and a link to [these setup instructions](#set-up-the-downloaded-verifier). Download the asset back from the published release and run the OS checksum command on it. The download and a rebuild of the tag must match the published value. Do not edit or reformat the HTML after hashing. Do not announce a release while its checksum, download or browser check is missing or disagrees. Have someone outside the release team follow the setup instructions before release.

## Embedded font

`src/fonts/inter-{400,500,700}.woff2` are Inter 4.1 (SIL Open Font License 1.1, `src/fonts/OFL.txt`) from the official [rsms/inter v4.1 release](https://github.com/rsms/inter/releases/tag/v4.1) (`Inter-4.1.zip`, SHA-256 `9883fdd4a49d4fb66bd8177ba6625ef9a64aa45899767dde3d36aa425756b11e`), trimmed to the characters this page uses with fontTools 4.69.1:

```sh
pyftsubset extras/ttf/Inter-Regular.ttf \
  --unicodes='U+0020-007E,U+00A0,U+00B7,U+2013,U+2014,U+2018,U+2019,U+201C,U+201D,U+2022,U+2026' \
  --layout-features='kern,tnum' --no-hinting --desubroutinize --name-IDs='*' \
  --flavor=woff2 --output-file=src/fonts/inter-400.woff2
```

Repeat with `Inter-Medium.ttf` → `inter-500.woff2` and `Inter-Bold.ttf` → `inter-700.woff2`. The files are committed, so builds need neither Python nor a network connection. Add a character to the `--unicodes` list before using it in the page.

## Development server

```sh
npm run dev -- --host 127.0.0.1
```

Use the localhost URL printed by Vite. Its hot reload and module requests need a server; it does not carry the strict release CSP. Use the built file for offline verification and release testing. A plain HTTP LAN address may prevent camera access because the browser does not treat it as a secure page.

## Local API

Import from `src/airgap.ts`. `verifyAirGapCode(scanned)` returns `{ payload, hash }`, with a discriminated `AirGapPayload` and a zero-padded lowercase `0x` hash. Invalid or unsupported input throws `AirGapDecodeError` with its original `code`. This module also exports the shared decoder, encoders, per-kind hash functions and types, plus `hashAirGapPayload(payload)`.

## Pinned source and synchronization

`vendor/core` is generated from core commit `e4c9a1a62686c9acb9d2205da4bb4b03919f7c68`. No sibling checkout is used for installation, tests or bundling. All `airgap` sources and the complete `vectors.json` corpus are copied byte-for-byte. The corpus is consumed by the verifier's tests through its local decoder/hash entry point.

The sync script follows relative imports from `airgap` and copies the required leaf modules byte-for-byte, including type-only dependencies. No declarations or imports are rewritten. Round trips and all shared valid, tampered and refusal cases exercise these copies.

Only maintainers checking or regenerating the vendored source need a core clone. Supply any clone containing the pinned commit; its location, checked-out branch and local edits do not affect the result:

```sh
npm run vendor:check -- --core /absolute/path/to/core
npm run vendor:sync -- --core /absolute/path/to/core
```

The script reads files with `git show` at the full pinned commit, records SHA-256 input hashes in `vendor/core/manifest.json`, and compares every generated byte when checking. Missing, changed or unexpected vendored files fail the check. Synchronization removes stale generated files only inside `vendor/core` and rejects symlinks. It never writes to the core clone. To update the pin, change the commit in the script, regenerate, inspect the delta and rerun the shared corpus and build.

Hash dependencies are pinned to `starknet@10.5.0`, `@scure/starknet@1.1.0`, `@scure/base@1.2.4` and `fflate@0.8.2`. Update them deliberately together with known-answer verification.

## License

The verifier's own code is under the MIT license in [`LICENSE`](LICENSE). The files in `vendor/core/` are copied from the private Xverse core repository and are not covered by it; they remain under Secret Key Labs Limited's terms, stated in [`vendor/core/LICENSE`](vendor/core/LICENSE).
