# DSH Voice Plugin

DeepSeek Harness 的语音播报模块：把 AI 流式输出的文字拆句朗读，并带一整套可替换的事件音效（含出场用的 MOSS 风格启动序列）。零依赖，不需要构建。

## 在线体验

- GitHub Pages：<https://like6666666666.github.io/dsh-voice-plugin/>
- 豆包应用：<https://4mmr32q3pyjwr.doubao.link/app/app_17k6ftkabrz>

## 文件

| 文件 | 用途 |
| --- | --- |
| `dsh-voice-plugin.js` | 插件本体，UMD，可 `require` 也可直接 `<script>` 引入挂到 `window.DSHVoice` |
| `deepseek-harness-voice-plugin.html` | 自包含工作台：调试音色 / 试听音效 / 替换自定义音频 / 模拟流式播报，单文件可直接跑 |

## 30 秒接入

```js
const voice = DSHVoice.create({ rate: 1.02, sfxVolume: 0.75 });

// AudioContext 必须在用户手势里解一次锁
document.addEventListener('click', () => voice.arm(), { once: true });

// 接上 Harness 的流式事件
harness.on('assistant.stream.start', () => {
  voice.boot();          // 出场音效，可选
  voice.streamStart();   // 清空队列 + 思考低频
});
harness.on('assistant.stream.delta', e => voice.feed(e.text));
harness.on('assistant.stream.end',   () => voice.streamEnd());
harness.on('assistant.error',        () => voice.play('error'));

stopBtn.onclick = () => voice.interrupt();
```

## API

| 方法 | 说明 |
| --- | --- |
| `create(opts)` | 创建实例，opts 覆盖 `rate / pitch / volume / voiceURI / follow / sfxVolume` |
| `arm()` | 解锁 Web Audio，必须在用户点击里调用一次 |
| `boot()` | 播放 MOSS 风格启动序列（约 4 秒） |
| `streamStart()` | 开始一轮：清队列、起思考低频、状态 `thinking` |
| `feed(text)` | 喂增量文本；自动按标点拆句并优先开口 |
| `streamEnd()` | 收尾：flush 残余、停低频、`success` 音 |
| `say(text)` | 整段直接播报（非流式） |
| `play(id)` | `boot / think / replyStart / replyEnd / success / error / interrupt` |
| `interrupt()` | 立即掐断并播打断音 |
| `setSfx(id, url)` | 运行时替换单个音效，支持 dataURL / blobURL / http；传 `null` 还原 |
| `setConfig(patch)` | 热更新配置 |
| `on(event, fn)` | `state` / `delta` / `sentence` / `segment` |
| `destroy()` | 释放音频上下文 |

## 音效自定义

1. 打开工作台 → 音效 → 对应事件点「替换」，上传 mp3 / wav / ogg。
2. 600KB 以内的文件会随配置写进 `localStorage`，下次打开仍在；更大的文件只在本次会话生效。
3. 代码里也可以直接 `voice.setSfx('boot', blobUrl)`。

## 说明

- 启动序列是按「低频下潜 + 金属高频 + 数字颗粒」的听感**原创合成**的，不含《流浪地球》影片原声。想用原声请自行准备音频文件后替换。
- 朗读走浏览器 `speechSynthesis`，可用音色取决于系统；Chrome / Edge / Safari 均支持，首次发声需要一次用户点击。
- 长句会自动切短，规避部分内核 15 秒截断的问题；单句仍建议控制在 60 字以内。
