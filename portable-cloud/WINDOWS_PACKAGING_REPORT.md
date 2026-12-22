# Portable Cloud Windows packaging report

**Version 1.0.0 · Windows x64 · 22 December 2026**

The distribution artifact is `release/PortableCloud-Setup.exe`, produced with the NSIS assisted installer. The release candidate is intended for 64-bit Windows 10 and 11. The acceptance tests described below were run on the existing Windows 11 development workstation with isolated application and browser profiles.

## Build

From the `portable-cloud` directory on the Windows build machine:

```powershell
npm ci
npm run build:win
```

The build requires the existing public production configuration in `.env.production` and the build-machine FFmpeg and FFprobe distribution, including its `LICENSE.txt`. The packaging hook downloads the pinned official Python 3.14.4 embeddable ZIP if it is absent from the local cache and verifies its SHA-256 before extraction. The installed application uses these bundled tools directly. No separate Node.js, Python, FFmpeg or developer-tool installation is expected on the user's machine.

## Size audit

MiB refers to 1,048,576 bytes. The baseline is the existing `dist/` build measured before the changes.

| Component | Previous | New |
| --- | ---: | ---: |
| Unpacked application | 693.52 MiB | 640.43 MiB |
| Electron executable and core files | — | 281.45 MiB |
| Application ASAR | 33.48 MiB | 1.74 MiB |
| Electron locale packs | 44.18 MiB | 1.02 MiB |
| FFmpeg, FFprobe and license | 334.30 MiB | 334.30 MiB |
| Embeddable Python | — | 21.81 MiB |
| Compressed installer | 171.26 MiB | 156.69 MiB |

The final single-file installer is 164,306,233 bytes, down from 179,575,485 bytes (an 8.50% reduction).

SHA-256:

```text
3753bd9f3361fa6afb65cd676be54caeea07ea1e87830e31572b3c6a8bb3df48
```

The largest components are the Electron runtime and the two full-codec FFmpeg tools. Renderer-only dependencies are compiled into the production React bundle, and their redundant unbundled copies are omitted. The release includes English Electron locales, the current icons, runtime modules and required third-party license notices. Source maps, environment files and the identified unused dependency test file are excluded.

## Bundled dependencies

- Electron 39.8.10 with its Node.js and Chromium runtimes.
- Production React renderer and its generated third-party license notices.
- Main-process dependencies including `@electron-toolkit/utils`, `yauzl`, and the required transitive modules.
- FFmpeg and FFprobe `N-121271-g74115b017c-20250930`, with the existing GPLv3 license. The media executables are unchanged, preserving the existing codec support. The [upstream binary release](https://github.com/yt-dlp/FFmpeg-Builds/releases/tag/autobuild-2025-09-30-14-30) identifies the distribution used.
- Official [Python 3.14.4 Windows x64 embeddable runtime](https://www.python.org/downloads/release/python-3144/), its included runtime DLLs and standard library, and the existing device scanner. The scanner uses only the Python standard library. The packaged application runs the bundled interpreter in isolated mode, allowing the scanner to identify removable drives and fixed USB storage using Windows storage descriptors.

## Installer behavior and public configuration

The installer uses the Portable Cloud name, existing ICO asset, version metadata, standard install-location selection, an optional desktop shortcut, Start Menu registration and an NSIS uninstaller. The existing application ID remains `com.portablecloud.desktop`, preserving update identity and the existing application-data location. Normal uninstall/update behavior retains application data.

The production renderer was inspected and contains the configured HTTPS signaling endpoint and public viewer URL. Both returned HTTP 200. The build validates the names of exposed Vite variables, and the packaged ASAR contains no `.env` files or source maps. The private `ROOM_SECRET` variable name is absent from the production renderer.

## Acceptance results

| Check | Result |
| --- | --- |
| TypeScript and production compilation | Passed |
| Existing automated tests | 12/12 passed |
| Bundled FFmpeg and FFprobe version checks with restricted PATH | Passed |
| Bundled Python scanner execution with restricted PATH | Passed, no physical USB drive attached |
| Packaged application launch using a fresh profile | Passed |
| Local fixture browsing and text preview | Passed |
| Photo and video thumbnails | Passed |
| HEVC codec detection and generated video preview playback | Passed |
| Real LIVE session and production Cloudflare signaling | Passed |
| Sharing code and public viewer link | Passed |
| Actual public browser viewer connection and remote file listing | Passed |
| Browser download, content compared to fixture | Passed |
| NSIS assisted installer compilation and version metadata | Passed |
| Extract embedded offline installer archive and verify all 63 files against the packaged application by SHA-256 | Passed |
| Clean Windows installation, relaunch, uninstall and reinstall | Pending, clean Windows system unavailable |
| Physical removable USB and fixed USB SSD/HDD detection | Pending, no physical test device available |

The packaged smoke test uses an isolated profile, a synthetic media fixture and a PATH limited to Windows system tools. Its `--live` option shares only the synthetic fixture through the real production service, opens the public viewer in an isolated Edge profile and verifies downloaded content. Run it from `portable-cloud` after packaging:

```powershell
node tests/packaged-smoke.cjs release/win-unpacked --live
```

## Remaining public-release checks

The required clean-machine and physical USB acceptance tests remain pending. The existing workstation already has an installation and development dependencies, so the isolated packaged smoke results cannot certify clean-machine installation or uninstallation.

The Windows binaries are unsigned. Public distribution of the GPL-enabled FFmpeg binaries also requires arranging corresponding source availability for the distributed version. See [FFmpeg licensing guidance](https://ffmpeg.org/legal.html). The existing FFmpeg license is bundled, and no hosting or deployment has been performed.
