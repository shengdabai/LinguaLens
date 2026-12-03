# LinguaLens · 语言透镜

[English](#lingualens--语言透镜) · [中文](#中文说明)

LinguaLens is a bring-your-own-key toolkit for learning Chinese with your own material. Read and annotate text, translate, capture an image, practice speaking or roleplay, then review saved vocabulary with spaced repetition. The same React app runs on the web and inside the checked-in Capacitor iOS project.

## Try the web app

Use Node.js 24 and npm. From a fresh checkout:

```sh
git clone https://github.com/shengdabai/LinguaLens.git
cd LinguaLens
npm ci --ignore-scripts --no-audit --no-fund
npm run dev -- --host 127.0.0.1 --strictPort
```

Open <http://127.0.0.1:3000>. The dashboard, Settings, and local review interface can open without an API key. AI features need a compatible provider key. To inspect the production bundle locally, run:

```sh
npm run build
npm run preview -- --host 127.0.0.1 --strictPort
```

The preview serves `dist/`, normally at <http://127.0.0.1:4173>. It does not deploy the app.

## Choose a provider and know what leaves your device

| Feature | Current provider routing |
| --- | --- |
| Text analysis and some image workflows | Choose Gemini or OpenAI under **Settings → Primary Analysis Provider**, and enter your own key. |
| Live conversation, AI text-to-speech, and pronunciation evaluation | These use Gemini even when another primary provider is selected. |
| Anthropic | Settings shows an Anthropic entry, but the checked-in client disables direct Anthropic requests. Entering a key does not enable it. This repository does not ship a proxy. |

Requests go to the provider used by the feature and can contain your text, images, or audio. The **Test connection** button also makes a real request for a supported provider. Provider terms and charges apply. Do not enter sensitive material unless you are allowed to send it to that provider. The app does not implement a paid plan or a key-free hosted provider.

Settings, including any keys you enter, and learning records are stored locally by the app. The web app uses browser `localStorage`; the iOS wrapper uses Capacitor Preferences, **not Keychain**. This storage does not make AI calls offline or guarantee that providers do not retain inputs. Do not add real keys to the repository, browser bundles, screenshots, or issue reports. See [SECURITY.md](SECURITY.md) for reporting.

## iOS development entry

The native wrapper lives in [ios/App](ios/App/) and uses [Capacitor](capacitor.config.ts) with the same web build. On macOS with Xcode and CocoaPods installed, install the locked npm dependencies as above, then run:

```sh
npm run ios:sync
npm run ios:open
```

`ios:sync` builds `dist/`, copies it into the existing Capacitor project, and updates native dependencies. It writes native build inputs; use an isolated checkout for a verification run. `ios:open` opens [the workspace](ios/App/App.xcworkspace/contents.xcworkspacedata) in Xcode. Choose a simulator there, or configure your own signing and a test device for hardware validation. Do not use `cap add ios` on this checkout because the project already exists. The Podfile declares iOS 16.0 while the tracked Xcode project still declares 13.0; verify resolved deployment targets before distributing. A web build or a mocked test does not verify signing, device install, microphone/camera permissions, or App Store readiness.

## Project map and local checks

- [src/features](src/features/) contains the learning interfaces, including reading, translation, audio, camera, roleplay, and review.
- [src/services](src/services/) and [src/store](src/store/) handle provider calls, recording, settings and learning persistence.
- [tests/README.md](tests/README.md) explains fixture scope and the optional browser-audio runner. The [iOS migration design](docs/2026-05-08-ios-migration-design.md) is historical and does not replace the current commands above.

```sh
npm run typecheck
npm test
npm run build
```

`npm test` runs Vitest and the Node regression suite. They exercise synthetic data and provider/browser/native doubles, not live AI calls or real iOS hardware. The optional browser-audio suite uses a local fixture and does not verify real microphone codecs or provider responses. Review screenshots and exports before sharing them.

## 中文说明

- **先试 Web。** 用 Node.js 24 按上方命令锁定安装，在 `127.0.0.1:3000` 打开，先看首页、设置、词卡复习。生产包先构建再本地预览，不会部署。
- **AI 功能会发送输入。** 文字分析等可选 Gemini 或 OpenAI，实时会话、AI 朗读及发音评估固定用 Gemini。Anthropic 有设置项，但当前客户端禁用直连。服务商可能计费或按其条款保留输入，连接测试也会发请求。
- **数据和 iOS。** Web 把设置和学习记录放在浏览器 `localStorage`，iOS 用 Capacitor Preferences，不是 Keychain。iOS 已带项目，Mac 上用 Xcode 和 CocoaPods，先 `npm run ios:sync` 再 `npm run ios:open`。本地检查不等于真机或发布验收。

## About and license

Built by [Tony (Sheng)](https://github.com/shengdabai), a Chinese-language teacher building tools in public. Other projects include [chinese-mission](https://github.com/shengdabai/chinese-mission), [hsk-prep-platform](https://github.com/shengdabai/hsk-prep-platform), and [ChineseThinking](https://github.com/shengdabai/ChineseThinking).

[MIT License](LICENSE) © [shengdabai](https://github.com/shengdabai).
