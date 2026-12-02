/*!
 * DSH Voice Plugin — DeepSeek Harness 语音播报模块
 * 依赖：无。浏览器原生 speechSynthesis + Web Audio。
 * 用法：
 *   const voice = DSHVoice.create({ rate: 1.02, sfxVolume: 0.75 });
 *   voice.arm();                       // 必须在用户点击里调用一次
 *   voice.streamStart(); voice.feed(delta); voice.streamEnd();
 *   或 voice.say('整段文本'); voice.play('success'); voice.interrupt();
 */
(function (global, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else global.DSHVoice = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var DEFAULTS = {
    ttsOn: true,          // 是否朗读文本（false 只出文字与音效）
    lang: 'zh-CN',
    voiceURI: '',
    rate: 1.02,
    pitch: 1.0,
    volume: 0.92,
    follow: true,          // true: 边生成边播；false: 结束后整段播
    skipCode: true,        // 跳过 ``` 代码块
    persist: true,         // 是否把配置写入 localStorage
    storageKey: 'dsh.voice.settings.v1',
    sfx: {
      on: true,
      volume: 0.75,
      ev: { boot: true, think: true, replyStart: true, replyEnd: true, success: true, error: true, interrupt: true }
    }
  };

  function merge(base, patch) {
    var out = {}, k;
    for (k in base) {
      if (base[k] && typeof base[k] === 'object' && !Array.isArray(base[k])) {
        out[k] = merge(base[k], (patch && patch[k]) || {});
      } else {
        out[k] = (patch && patch[k] !== undefined) ? patch[k] : base[k];
      }
    }
    if (patch) for (k in patch) { if (!(k in out)) out[k] = patch[k]; }
    return out;
  }

  /* ---------------- 文本处理 ---------------- */
  var HARD = { '。': 1, '！': 1, '？': 1, '!': 1, '?': 1, '；': 1, ';': 1, '…': 1, '\n': 1 };
  var SOFT = { '，': 1, ',': 1, '、': 1, '：': 1, ':': 1 };
  var CLOSERS = { '”': 1, '’': 1, '"': 1, "'": 1, '）': 1, ')': 1, '】': 1, ']': 1, '》': 1, '」': 1, '』': 1 };

  function findCut(buf) {
    var cut = -1, i, j, c, hard;
    for (i = 0; i < buf.length; i++) {
      c = buf[i];
      hard = !!HARD[c];
      if (c === '.' && !/\d/.test(buf[i - 1] || '')) {
        hard = (i + 1 >= buf.length) || /\s/.test(buf[i + 1]);
      }
      if (!hard) continue;
      j = i + 1;
      while (j < buf.length && CLOSERS[buf[j]]) j++;
      cut = j;
      break;
    }
    if (cut < 0 && buf.length >= 56) {
      var k = -1;
      for (i = buf.length - 1; i >= 12; i--) {
        if (SOFT[buf[i]]) { k = i + 1; break; }
      }
      if (k > 0) cut = k;
      else if (buf.length >= 68) cut = 68;
    }
    return cut;
  }

  function speechText(s, skipCode) {
    var t = String(s);
    if (skipCode) {
      t = t.replace(/```[\s\S]*?```/g, ' 。代码已省略。 ');
      t = t.replace(/`[^`]*`/g, ' ');
    } else {
      t = t.replace(/```/g, '');
    }
    t = t.replace(/!\[[^\]]*\]\([^)]*\)/g, '');
    t = t.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
    t = t.replace(/[*_#>~]/g, '');
    t = t.replace(/^\s*[-•·]\s*/gm, '');
    t = t.replace(/\s+/g, ' ');
    return t.trim();
  }

  function splitSentences(text, skipCode) {
    var out = [], buf = String(text || ''), guard = 0, cut, piece, sp;
    while (buf.length && guard++ < 400) {
      cut = findCut(buf);
      if (cut <= 0) cut = buf.length;
      piece = buf.slice(0, cut);
      buf = buf.slice(cut);
      sp = speechText(piece, skipCode);
      if (sp) out.push(sp);
    }
    if (!out.length) {
      sp = speechText(text, skipCode);
      if (sp) out.push(sp);
    }
    return out;
  }

  /* ---------------- Web Audio 音效 ---------------- */
  function SfxEngine(host) {
    this.host = host;
    this.ctx = null;
    this.master = null;
    this.noiseBuf = null;
    this.custom = {};
    this.thinkStop = null;
    this.levels = null;
  }

  SfxEngine.prototype.arm = function () {
    if (!this.ctx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.host.cfg.sfx.volume;
      this.levels = this.ctx.createAnalyser();
      this.levels.fftSize = 256;
      this.master.connect(this.levels);
      this.levels.connect(this.ctx.destination);
      var b = this.ctx.createBuffer(1, this.ctx.sampleRate * 2, this.ctx.sampleRate);
      var d = b.getChannelData(0);
      for (var i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * 0.9;
      this.noiseBuf = b;
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    return true;
  };

  SfxEngine.prototype.volume = function (v) {
    if (this.master) this.master.gain.value = v;
  };

  SfxEngine.prototype.tone = function (o) {
    if (!this.ctx) return;
    var c = this.ctx, t = c.currentTime + (o.at || 0), dur = o.dur || 0.3;
    var osc = c.createOscillator();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(o.freq, t);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.to), t + (o.slide || dur));
    var g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, o.gain || 0.1), t + (o.attack || 0.012));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    var node = osc;
    if (o.lp) {
      var f = c.createBiquadFilter();
      f.type = 'lowpass'; f.frequency.value = o.lp;
      node.connect(f); node = f;
    }
    node.connect(g); g.connect(this.master);
    osc.start(t); osc.stop(t + dur + 0.06);
  };

  SfxEngine.prototype.noise = function (o) {
    if (!this.ctx) return;
    var c = this.ctx, t = c.currentTime + (o.at || 0), dur = o.dur || 0.2;
    var src = c.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    var f = c.createBiquadFilter();
    f.type = o.filter || 'bandpass';
    f.frequency.setValueAtTime(o.freq || 900, t);
    f.Q.value = o.q || 1.2;
    if (o.to) f.frequency.exponentialRampToValueAtTime(Math.max(40, o.to), t + dur);
    var g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, o.gain || 0.1), t + (o.attack || 0.05));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(this.master);
    src.start(t); src.stop(t + dur + 0.05);
  };

  SfxEngine.prototype.boot = function () {
    var self = this;
    // 低频下潜
    self.tone({ freq: 118, to: 26, type: 'sine', dur: 2.3, gain: 0.5, attack: 0.45, slide: 1.7, lp: 280 });
    // 金属高频
    self.tone({ freq: 1560, type: 'triangle', dur: 0.95, gain: 0.11, at: 0.22, attack: 0.005 });
    self.tone({ freq: 2340, type: 'sine', dur: 0.72, gain: 0.055, at: 0.30, attack: 0.004 });
    self.tone({ freq: 3920, type: 'sine', dur: 0.4, gain: 0.03, at: 0.44, attack: 0.004 });
    // 频谱扫描
    self.noise({ dur: 3.0, freq: 150, to: 5600, q: 7, gain: 0.2, at: 0.4, attack: 1.1 });
    // 数字颗粒
    for (var i = 0; i < 13; i++) {
      self.noise({
        dur: 0.04 + Math.random() * 0.07,
        freq: 2200 + Math.random() * 4200,
        q: 3, gain: 0.042,
        at: 1.0 + Math.random() * 1.6
      });
    }
    // 锁定 + 确认
    self.tone({ freq: 900, to: 430, type: 'square', dur: 0.07, gain: 0.13, at: 2.78, lp: 2400 });
    self.noise({ dur: 0.1, freq: 2400, q: 0.7, gain: 0.07, at: 2.78, filter: 'highpass' });
    self.tone({ freq: 1046, type: 'sine', dur: 0.16, gain: 0.13, at: 3.0 });
    self.tone({ freq: 1568, type: 'sine', dur: 0.24, gain: 0.11, at: 3.22 });
    // 余韵
    self.tone({ freq: 55, type: 'sine', dur: 2.6, gain: 0.09, at: 3.16, attack: 0.55 });
    self.tone({ freq: 82.5, type: 'sine', dur: 2.6, gain: 0.045, at: 3.16, attack: 0.55 });
    return 5.8;
  };

  SfxEngine.prototype.startThink = function () {
    var self = this;
    if (!self.ctx) return;
    self.stopThink();
    var c = self.ctx, t = c.currentTime;
    var g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.085, t + 0.5);
    g.connect(self.master);

    var o1 = c.createOscillator(); o1.type = 'sine'; o1.frequency.value = 196;
    var o2 = c.createOscillator(); o2.type = 'sine'; o2.frequency.value = 98;
    var o2g = c.createGain(); o2g.gain.value = 0.5;

    var lfo = c.createOscillator(); lfo.type = 'sine'; lfo.frequency.value = 2.4;
    var lg = c.createGain(); lg.gain.value = 0.035;
    lfo.connect(lg); lg.connect(g.gain);

    var trem = c.createOscillator(); trem.type = 'sine'; trem.frequency.value = 0.7;
    var tg = c.createGain(); tg.gain.value = 0.4;
    trem.connect(tg); tg.connect(o2g.gain);

    o1.connect(g); o2.connect(o2g); o2g.connect(g);
    o1.start(); o2.start(); lfo.start(); trem.start();

    self.thinkStop = function () {
      try {
        g.gain.cancelScheduledValues(c.currentTime);
        g.gain.setTargetAtTime(0.0001, c.currentTime, 0.12);
        setTimeout(function () {
          try { o1.stop(); o2.stop(); lfo.stop(); trem.stop(); } catch (e) {}
          try { g.disconnect(); } catch (e) {}
        }, 480);
      } catch (e) {}
    };
  };

  SfxEngine.prototype.stopThink = function () {
    if (this.thinkStop) {
      try { this.thinkStop(); } catch (e) {}
      this.thinkStop = null;
    }
  };

  SfxEngine.prototype.play = function (id) {
    var h = this.host;
    if (!h.cfg.sfx.on || !h.cfg.sfx.ev[id]) return;
    if (!this.ctx && !this.arm()) return;
    if (this.ctx.state === 'suspended') this.ctx.resume();

    if (this.custom[id]) {
      try {
        this.custom[id].volume = Math.min(1, h.cfg.sfx.volume * 1.15);
        this.custom[id].currentTime = 0;
        var p = this.custom[id].play();
        if (p && p.catch) p.catch(function () {});
        return;
      } catch (e) {}
    }
    switch (id) {
      case 'boot': this.boot(); break;
      case 'think': this.startThink(); break;
      case 'replyStart':
        this.tone({ freq: 1240, type: 'sine', dur: 0.09, gain: 0.075, attack: 0.006 });
        this.noise({ dur: 0.05, freq: 5200, gain: 0.028, filter: 'highpass', attack: 0.006 });
        break;
      case 'replyEnd':
        this.tone({ freq: 720, type: 'sine', dur: 0.1, gain: 0.055 });
        this.tone({ freq: 540, type: 'sine', dur: 0.12, gain: 0.045, at: 0.075 });
        break;
      case 'success':
        this.tone({ freq: 880, type: 'sine', dur: 0.14, gain: 0.13 });
        this.tone({ freq: 1318, type: 'sine', dur: 0.28, gain: 0.12, at: 0.15 });
        this.noise({ dur: 0.04, freq: 4400, gain: 0.045, at: 0.15, filter: 'highpass' });
        break;
      case 'error':
        this.tone({ freq: 340, to: 110, type: 'sawtooth', dur: 0.36, gain: 0.11, lp: 900 });
        this.tone({ freq: 220, to: 88, type: 'square', dur: 0.4, gain: 0.045, at: 0.05, lp: 700 });
        break;
      case 'interrupt':
        this.noise({ dur: 0.18, freq: 6200, q: 0.6, gain: 0.13, filter: 'highpass', attack: 0.005 });
        this.tone({ freq: 960, to: 230, type: 'square', dur: 0.15, gain: 0.085, lp: 2600 });
        break;
      default: break;
    }
  };

  /* ---------------- 语音队列 ---------------- */
  function Voice(opts) {
    this.cfg = merge(DEFAULTS, opts || {});
    this.events = {};
    this.queue = [];
    this.busy = false;
    this.cur = null;
    this.guard = 0;
    this.streaming = false;
    this.buf = '';
    this.speakingTotal = 0;

    this.supported = typeof window !== 'undefined' &&
      'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;

    this.sfx = new SfxEngine(this);

    if (this.cfg.persist) this._load();
    if (this.supported) {
      var self = this;
      this._loadVoices();
      try {
        window.speechSynthesis.onvoiceschanged = function () { self._loadVoices(); };
      } catch (e) {}
    }
  }

  Voice.prototype._load = function () {
    try {
      var raw = localStorage.getItem(this.cfg.storageKey);
      if (raw) this.cfg = merge(DEFAULTS, JSON.parse(raw));
    } catch (e) {}
  };

  Voice.prototype._save = function () {
    if (!this.cfg.persist) return;
    try { localStorage.setItem(this.cfg.storageKey, JSON.stringify(this.cfg)); } catch (e) {}
  };

  Voice.prototype._loadVoices = function () {
    try { this.voices = window.speechSynthesis.getVoices() || []; } catch (e) { this.voices = []; }
    return this.voices;
  };

  Voice.prototype._pickVoice = function () {
    var list = this.voices || this._loadVoices() || [];
    if (this.cfg.voiceURI) {
      for (var i = 0; i < list.length; i++) {
        if (list[i].voiceURI === this.cfg.voiceURI) return list[i];
      }
    }
    var lang = (this.cfg.lang || 'zh-CN').toLowerCase();
    var pref = null;
    for (var j = 0; j < list.length; j++) {
      var v = list[j];
      if (pref === null && String(v.lang || '').toLowerCase().indexOf(lang.slice(0, 2)) === 0) pref = v;
    }
    return pref || list[0] || null;
  };

  Voice.prototype.on = function (name, fn) {
    (this.events[name] = this.events[name] || []).push(fn);
    return this;
  };
  Voice.prototype.off = function (name, fn) {
    var arr = this.events[name] || [];
    var i = arr.indexOf(fn);
    if (i >= 0) arr.splice(i, 1);
    return this;
  };
  Voice.prototype._emit = function (name, payload) {
    var arr = this.events[name] || [];
    for (var i = 0; i < arr.length; i++) {
      try { arr[i](payload); } catch (e) {}
    }
  };

  Voice.prototype.arm = function () {
    var ok = this.sfx.arm();
    if (ok) this.sfx.volume(this.cfg.sfx.on ? this.cfg.sfx.volume : 0);
    return ok;
  };

  Voice.prototype.play = function (id) {
    if (id === 'think') {
      if (this.cfg.sfx.on && this.cfg.sfx.ev.think) this.sfx.startThink();
      return this;
    }
    this.sfx.play(id);
    return this;
  };

  Voice.prototype.boot = function () {
    this._emit('state', { state: 'boot' });
    this.sfx.play('boot');
    var self = this;
    setTimeout(function () {
      if (!self.busy && !self.streaming) self._emit('state', { state: 'idle' });
    }, 3600);
    return this;
  };

  Voice.prototype._pump = function () {
    if (this.busy || !this.queue.length) {
      if (!this.busy && !this.queue.length) this._onIdle();
      return;
    }
    if (!this.cfg.ttsOn) { this.queue.length = 0; return; }
    if (!this.supported) { this.queue.length = 0; return; }

    var text = this.queue.shift();
    this.busy = true;
    var self = this;
    var u = new SpeechSynthesisUtterance(text);
    var v = this._pickVoice();
    if (v) { u.voice = v; u.lang = v.lang; } else { u.lang = this.cfg.lang || 'zh-CN'; }
    u.rate = this.cfg.rate;
    u.pitch = this.cfg.pitch;
    u.volume = this.cfg.volume;
    this.cur = u;

    this.guard = setTimeout(function () {
      if (self.cur === u) {
        self.busy = false; self.cur = null; self._pump();
      }
    }, Math.max(4000, text.length * 460 / Math.max(0.5, self.cfg.rate)));

    u.onstart = function () {
      self._emit('state', { state: 'speaking' });
      self._emit('segment', { text: text, queue: self.queue.length });
    };
    u.onend = function () {
      clearTimeout(self.guard);
      self.busy = false; self.cur = null;
      if (self.queue.length) self._pump();
      else self._onIdle();
    };
    u.onerror = function (e) {
      clearTimeout(self.guard);
      if (e && (e.error === 'interrupted' || e.error === 'canceled')) {
        self.busy = false; self.cur = null;
        return;
      }
      self.busy = false; self.cur = null;
      self._pump();
    };

    try { window.speechSynthesis.speak(u); }
    catch (e) {
      clearTimeout(this.guard);
      this.busy = false; this.cur = null; this._pump();
    }
  };

  Voice.prototype._onIdle = function () {
    if (this.busy || this.queue.length) return;
    if (this.streaming) {
      this._emit('state', { state: 'thinking' });
      return;
    }
    if (this.speakingTotal) {
      this.speakingTotal = 0;
      this.sfx.play('replyEnd');
    }
    this._emit('state', { state: 'idle' });
  };

  Voice.prototype._enqueue = function (text) {
    var sp = speechText(text, this.cfg.skipCode);
    if (!sp) return;
    this.speakingTotal++;
    this.queue.push(sp);
    this._pump();
  };

  Voice.prototype._cancel = function () {
    this.queue.length = 0;
    clearTimeout(this.guard);
    if (this.supported) {
      try { window.speechSynthesis.cancel(); } catch (e) {}
    }
    this.busy = false;
    this.cur = null;
    this.buf = '';
  };

  Voice.prototype.streamStart = function () {
    this._cancel();
    this.streaming = true;
    this.speakingTotal = 0;
    this.sfx.play('replyStart');
    if (this.cfg.sfx.on && this.cfg.sfx.ev.think) this.sfx.startThink();
    this._emit('state', { state: 'thinking' });
    return this;
  };

  Voice.prototype.feed = function (delta) {
    var text = String(delta == null ? '' : delta);
    this.buf += text;
    this._emit('delta', { text: text });
    var cut, piece, n = 0;
    while ((cut = findCut(this.buf)) > 0) {
      piece = this.buf.slice(0, cut);
      this.buf = this.buf.slice(cut);
      var sp = speechText(piece, this.cfg.skipCode);
      if (!sp) continue;
      this._emit('sentence', { text: sp, raw: piece, index: n++ });
      if (this.cfg.follow) this._enqueue(sp);
      else (this._pending = this._pending || []).push(sp);
    }
    return this;
  };

  Voice.prototype.streamEnd = function () {
    var rest = this.buf;
    this.buf = '';
    var sp = speechText(rest, this.cfg.skipCode);
    if (sp) {
      this._emit('sentence', { text: sp, raw: rest, index: 9999 });
      if (this.cfg.follow) this._enqueue(sp);
      else (this._pending = this._pending || []).push(sp);
    }
    if (!this.cfg.follow && this._pending && this._pending.length) {
      var list = this._pending;
      this._pending = [];
      for (var i = 0; i < list.length; i++) this._enqueue(list[i]);
    }
    this.streaming = false;
    this.sfx.stopThink();
    this._emit('state', { state: this.busy || this.queue.length ? 'speaking' : 'idle' });
    this.sfx.play('success');
    return this;
  };

  Voice.prototype.say = function (text) {
    this._cancel();
    this.streaming = false;
    this.speakingTotal = 1;
    this.sfx.stopThink();
    this.sfx.play('replyStart');
    var list = splitSentences(text, this.cfg.skipCode);
    for (var i = 0; i < list.length; i++) this._enqueue(list[i]);
    return this;
  };

  Voice.prototype.interrupt = function () {
    this._cancel();
    this.streaming = false;
    this.sfx.stopThink();
    this.sfx.play('interrupt');
    this._emit('state', { state: 'interrupted' });
    return this;
  };

  /** 替换某个事件音效；url 可为 dataURL / blobURL / http 地址；传 null 还原 */
  Voice.prototype.setSfx = function (id, url) {
    if (!url) { delete this.sfx.custom[id]; return this; }
    var el = new Audio();
    el.src = url;
    el.preload = 'auto';
    this.sfx.custom[id] = el;
    return this;
  };

  Voice.prototype.setConfig = function (patch) {
    this.cfg = merge(this.cfg, patch || {});
    this.sfx.volume(this.cfg.sfx.on ? this.cfg.sfx.volume : 0);
    this._save();
    return this;
  };

  Voice.prototype.config = function () { return this.cfg; };

  Voice.prototype.destroy = function () {
    this.interrupt();
    try { this.sfx.stopThink(); } catch (e) {}
    try { if (this.sfx.ctx) this.sfx.ctx.close(); } catch (e) {}
    this.events = {};
  };

  var DSHVoice = {
    create: function (opts) { return new Voice(opts); },
    splitSentences: function (text, skipCode) { return splitSentences(text, skipCode !== false); },
    supported: function () {
      return typeof window !== 'undefined' && 'speechSynthesis' in window;
    }
  };

  return DSHVoice;
});
