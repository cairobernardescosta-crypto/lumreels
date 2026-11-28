# Third-party notices

LumReels' own source code is released under the [MIT License](LICENSE).
It depends on the third-party software below. These packages are **not bundled in this repository**: `npm install` / `pip install` downloads them, and each one stays under its own license.

| Package | Used for | License |
|---|---|---|
| [hyperframes](https://www.npmjs.com/package/hyperframes) | Headless Chrome frame capture and encoding | Apache-2.0 |
| [three](https://threejs.org) | 3D scenes | MIT |
| [gsap](https://gsap.com) | Timeline bridge required by HyperFrames | [GSAP Standard "No Charge" License](https://gsap.com/standard-license) (free, including commercial use; **not** an OSI open-source license) |
| [puppeteer-core](https://pptr.dev) | Browser control | Apache-2.0 |
| [@modelcontextprotocol/sdk](https://github.com/modelcontextprotocol/typescript-sdk) | MCP server | MIT |
| [@anthropic-ai/sdk](https://github.com/anthropics/anthropic-sdk-typescript) | Claude API mode | MIT |
| [zod](https://zod.dev) | Schema validation | MIT |
| [@fontsource/*](https://fontsource.org) (25 families) | Fonts copied into `engine/fonts` at install | SIL Open Font License 1.1 (fonts), MIT (packaging) |
| [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) via `pip install kokoro` | Optional English voices | Apache-2.0 |
| VieNeu via `pip install vieneu` | Optional Vietnamese voices | Apache-2.0 (package); model weights per their model card |
| [edge-tts](https://github.com/rany2/edge-tts) | Optional online voice fallback (uses Microsoft's online TTS service) | LGPL-3.0 (package); service subject to Microsoft's terms |
| ffmpeg, Google Chrome | Installed separately by the user | Their own licenses |

## Files in this repository that are not MIT

- `site/src/fonts/be-vietnam-pro-*.woff2`: Be Vietnam Pro, © The Be Vietnam Pro Project Authors, SIL Open Font License 1.1 (see `site/src/fonts/OFL.txt`).

## Content

- Style guidance files (`templates/guidance/*.md`) are original written descriptions of visual styles. They contain no third-party footage or images.
- Thumbnails (`templates/thumbs/`) and demo media are frames and renders produced by LumReels itself.
