/**
 * Zero-Echo Studio Voice & Spatial UI SFX Engine
 *
 * Guarantees:
 * 1. Strict monotonic playbackSessionId + single active AudioBufferSourceNode reference.
 * 2. Immediate .stop() + .disconnect() + timer cancellation + speechSynthesis.cancel() before any new audio.
 * 3. Dry studio audio chain: Source -> GainNode -> DynamicsCompressorNode -> destination & MediaStreamAudioDestinationNode.
 *    (Zero reverb, zero delay, zero stereo doubling.)
 * 4. Primary Studio Voice via /api/tts (Gemini TTS Sulafat / Charon) with pre-synthesis caching.
 * 5. Automatic clean fallback to window.speechSynthesis when no API key is configured.
 * 6. Frame-accurate playback progress (elapsed / duration) for karaoke subtitle highlighting.
 */

export type VoiceMode = 'gemini' | 'speech-synthesis' | 'muted';

export interface VoiceSynthesisProgress {
  completed: number;
  total: number;
  status: string;
}

export interface PlaybackProgress {
  elapsedSec: number;
  durationSec: number;
  ratio: number; // 0..1
  isPlaying: boolean;
}

export class StudioVoiceEngine {
  private audioCtx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private mediaDest: MediaStreamAudioDestinationNode | null = null;

  private activeSource: AudioBufferSourceNode | null = null;
  private activeTimer: number | null = null;
  private playbackSessionId = 0;

  private bufferCache = new Map<string, AudioBuffer>();
  private geminiAvailable: boolean | null = null;
  private voiceMode: VoiceMode = 'gemini';
  private muted = false;

  // Frame-accurate progress tracking for karaoke subtitles
  private playbackStartCtxTime = 0;
  private playbackStartWallTime = 0;
  private playbackDurationSec = 0;
  private isCurrentlySpeaking = false;
  private usingAudioBufferNow = false;

  /**
   * Lazily initialize or resume the Web Audio graph (must be invoked from user gesture or before playback).
   */
  public ensureAudioContext(): AudioContext {
    if (!this.audioCtx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      this.audioCtx = new AudioCtx();

      this.masterGain = this.audioCtx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 1.0;

      // Clean broadcast compressor (dry studio chain — zero delay, zero reverb)
      this.compressor = this.audioCtx.createDynamicsCompressor();
      this.compressor.threshold.value = -14;
      this.compressor.knee.value = 18;
      this.compressor.ratio.value = 3.5;
      this.compressor.attack.value = 0.005;
      this.compressor.release.value = 0.14;

      this.mediaDest = this.audioCtx.createMediaStreamDestination();

      this.masterGain.connect(this.compressor);
      this.compressor.connect(this.audioCtx.destination);
      this.compressor.connect(this.mediaDest);
    }

    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume();
    }

    return this.audioCtx;
  }

  public getRecordingStream(): MediaStream {
    this.ensureAudioContext();
    return this.mediaDest!.stream;
  }

  public getVoiceMode(): VoiceMode {
    return this.muted ? 'muted' : this.voiceMode;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.audioCtx) {
      this.masterGain.gain.setTargetAtTime(
        muted ? 0 : 1.0,
        this.audioCtx.currentTime,
        0.02
      );
    }
    if (muted && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  /**
   * Immediately halts all narration, disconnects any active source node,
   * clears timers, and cancels any browser speechSynthesis utterances.
   * Zero possibility of overlapping or echoing voice lines.
   */
  public stopAll(): void {
    this.playbackSessionId += 1;
    this.isCurrentlySpeaking = false;
    this.usingAudioBufferNow = false;

    if (this.activeTimer !== null) {
      window.clearTimeout(this.activeTimer);
      this.activeTimer = null;
    }

    if (this.activeSource) {
      try {
        this.activeSource.onended = null;
        this.activeSource.stop();
      } catch {
        // Already stopped
      }
      try {
        this.activeSource.disconnect();
      } catch {
        // Already disconnected
      }
      this.activeSource = null;
    }

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore browser quirks
      }
    }
  }

  /**
   * Returns exact current narration progress (0..1) for frame-accurate karaoke subtitles.
   */
  public getPlaybackProgress(): PlaybackProgress {
    if (!this.isCurrentlySpeaking || this.playbackDurationSec <= 0) {
      return {
        elapsedSec: this.playbackDurationSec,
        durationSec: this.playbackDurationSec,
        ratio: this.playbackDurationSec > 0 ? 1 : 0,
        isPlaying: false,
      };
    }

    let elapsed = 0;
    if (this.usingAudioBufferNow && this.audioCtx) {
      elapsed = Math.max(0, this.audioCtx.currentTime - this.playbackStartCtxTime);
    } else {
      elapsed = Math.max(0, (performance.now() - this.playbackStartWallTime) / 1000);
    }

    const ratio = Math.min(1, elapsed / this.playbackDurationSec);
    return {
      elapsedSec: elapsed,
      durationSec: this.playbackDurationSec,
      ratio,
      isPlaying: true,
    };
  }

  /**
   * Checks server /api/health to know whether Gemini TTS is configured.
   */
  private async checkServerTtsAvailability(): Promise<boolean> {
    if (this.geminiAvailable !== null) {
      return this.geminiAvailable;
    }
    try {
      const resp = await fetch('/api/health');
      if (!resp.ok) {
        this.geminiAvailable = false;
        this.voiceMode = 'speech-synthesis';
        return false;
      }
      const data = (await resp.json()) as { ttsAvailable?: boolean };
      this.geminiAvailable = Boolean(data.ttsAvailable);
      this.voiceMode = this.geminiAvailable ? 'gemini' : 'speech-synthesis';
      return this.geminiAvailable;
    } catch {
      this.geminiAvailable = false;
      this.voiceMode = 'speech-synthesis';
      return false;
    }
  }

  /**
   * Decodes either a WAV file (audio/wav) or raw 16-bit LE PCM (audio/L16) into a clean mono AudioBuffer.
   */
  private async decodeTtsAudio(
    base64: string,
    mimeType: string
  ): Promise<AudioBuffer> {
    const ctx = this.ensureAudioContext();
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }

    const lowerMime = mimeType.toLowerCase();
    const isRiffWav =
      bytes.length >= 4 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46;

    if (isRiffWav || lowerMime.includes('wav')) {
      const decoded = await ctx.decodeAudioData(bytes.buffer.slice(0));
      // Guarantee clean mono buffer (no stereo phase issues)
      if (decoded.numberOfChannels === 1) {
        return decoded;
      }
      const mono = ctx.createBuffer(1, decoded.length, decoded.sampleRate);
      mono.copyToChannel(decoded.getChannelData(0), 0);
      return mono;
    }

    // Raw PCM 16-bit little-endian (24kHz default for Gemini TTS)
    const rateMatch = lowerMime.match(/rate=(\d+)/);
    const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
    const sampleCount = Math.floor(bytes.byteLength / 2);
    const monoBuffer = ctx.createBuffer(1, sampleCount, sampleRate);
    const channelData = monoBuffer.getChannelData(0);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 0; i < sampleCount; i++) {
      channelData[i] = view.getInt16(i * 2, true) / 32768;
    }
    return monoBuffer;
  }

  /**
   * Fetches and caches a single spoken segment from /api/tts.
   * Returns null if Gemini TTS is unavailable or errors out.
   */
  public async synthesizeSegment(spokenText: string): Promise<AudioBuffer | null> {
    const key = spokenText.trim();
    if (!key) return null;

    const existing = this.bufferCache.get(key);
    if (existing) return existing;

    const available = await this.checkServerTtsAvailability();
    if (!available) return null;

    try {
      const response = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: key,
          voiceName: 'Sulafat',
          style:
            'Warm, poised, crystal-clear documentary narrator with calm academic authority and crisp pacing',
        }),
      });

      if (!response.ok) {
        if (response.status === 503 || response.status === 401 || response.status === 403) {
          this.geminiAvailable = false;
          this.voiceMode = 'speech-synthesis';
        }
        return null;
      }

      const payload = (await response.json()) as {
        audioBase64?: string;
        mimeType?: string;
      };

      if (!payload.audioBase64) return null;

      const audioBuffer = await this.decodeTtsAudio(
        payload.audioBase64,
        payload.mimeType || 'audio/wav'
      );
      this.bufferCache.set(key, audioBuffer);
      this.voiceMode = 'gemini';
      return audioBuffer;
    } catch {
      return null;
    }
  }

  /**
   * Pre-synthesizes all narration cues before playback starts so there is zero mid-scene network stutter.
   */
  public async preSynthesizeAll(
    spokenTexts: string[],
    onProgress?: (progress: VoiceSynthesisProgress) => void
  ): Promise<{ mode: VoiceMode; cachedCount: number }> {
    this.ensureAudioContext();
    const uniqueTexts = Array.from(new Set(spokenTexts.map((t) => t.trim()).filter(Boolean)));
    const total = uniqueTexts.length;

    const available = await this.checkServerTtsAvailability();
    if (!available) {
      onProgress?.({
        completed: total,
        total,
        status: 'Studio narration ready (local speech fallback)',
      });
      return { mode: 'speech-synthesis', cachedCount: 0 };
    }

    let completed = 0;
    let cachedCount = 0;
    const concurrency = 3;
    let cursor = 0;

    onProgress?.({
      completed: 0,
      total,
      status: 'Preparing Studio Voiceover...',
    });

    const worker = async () => {
      while (cursor < uniqueTexts.length) {
        const idx = cursor++;
        const text = uniqueTexts[idx];
        const buf = await this.synthesizeSegment(text);
        if (buf) cachedCount += 1;
        completed += 1;
        onProgress?.({
          completed,
          total,
          status: 'Preparing Studio Voiceover...',
        });
        // If server disabled Gemini mid-flight (e.g. quota), exit cleanly to fallback
        if (this.geminiAvailable === false) {
          break;
        }
      }
    };

    await Promise.all(Array.from({ length: Math.min(concurrency, uniqueTexts.length) }, () => worker()));

    if (cachedCount === 0) {
      this.voiceMode = 'speech-synthesis';
    }

    onProgress?.({
      completed: total,
      total,
      status:
        cachedCount > 0
          ? 'Studio Voiceover Ready'
          : 'Voiceover Ready (System Speech)',
    });

    return { mode: this.voiceMode, cachedCount };
  }

  /**
   * Selects the clearest natural English voice for offline/no-key speechSynthesis fallback.
   */
  private pickBestBrowserVoice(): SpeechSynthesisVoice | null {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
    const voices = window.speechSynthesis.getVoices();
    if (!voices.length) return null;

    const preferredNames = [
      'Google US English',
      'Google UK English Female',
      'Samantha',
      'Daniel',
      'Karen',
      'Aria',
      'Jenny',
      'Natural',
    ];

    for (const pref of preferredNames) {
      const match = voices.find(
        (v) => v.lang.startsWith('en') && v.name.includes(pref)
      );
      if (match) return match;
    }

    return voices.find((v) => v.lang.startsWith('en-US')) || voices.find((v) => v.lang.startsWith('en')) || voices[0];
  }

  /**
   * Speaks a narration segment with strict single-instance locking.
   * Resolves with the actual duration in ms once the narration finishes (or immediately if cancelled).
   */
  public async speak(
    spokenText: string,
    options?: { minDurationMs?: number; paddingAfterMs?: number }
  ): Promise<{ completed: boolean; durationMs: number }> {
    // 1. Always stop any previous audio immediately to eliminate echo/overlap
    this.stopAll();
    const mySession = this.playbackSessionId;

    const minDurationMs = options?.minDurationMs ?? 1200;
    const paddingAfterMs = options?.paddingAfterMs ?? 350;
    const trimmed = spokenText.trim();

    if (!trimmed) {
      return new Promise((resolve) => {
        this.activeTimer = window.setTimeout(() => {
          resolve({ completed: mySession === this.playbackSessionId, durationMs: minDurationMs });
        }, minDurationMs);
      });
    }

    const ctx = this.ensureAudioContext();

    // 2. Try cached or live Gemini Studio AudioBuffer first
    let buffer: AudioBuffer | null = this.bufferCache.get(trimmed) ?? null;
    if (!buffer && this.geminiAvailable !== false) {
      buffer = await this.synthesizeSegment(trimmed);
      if (mySession !== this.playbackSessionId) {
        return { completed: false, durationMs: 0 };
      }
    }

    if (buffer && this.masterGain) {
      return new Promise((resolve) => {
        if (mySession !== this.playbackSessionId) {
          resolve({ completed: false, durationMs: 0 });
          return;
        }

        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(this.masterGain!);
        this.activeSource = source;

        const durationSec = buffer.duration;
        const voiceDurationMs = Math.ceil(durationSec * 1000);
        const totalWaitMs = Math.max(minDurationMs, voiceDurationMs + paddingAfterMs);

        this.playbackStartCtxTime = ctx.currentTime;
        this.playbackDurationSec = durationSec;
        this.isCurrentlySpeaking = true;
        this.usingAudioBufferNow = true;

        source.onended = () => {
          if (this.activeSource === source) {
            try {
              source.disconnect();
            } catch {
              // ignore
            }
            this.activeSource = null;
          }
          if (mySession === this.playbackSessionId) {
            this.isCurrentlySpeaking = false;
          }
        };

        source.start(0);

        this.activeTimer = window.setTimeout(() => {
          this.activeTimer = null;
          if (mySession === this.playbackSessionId) {
            this.isCurrentlySpeaking = false;
            resolve({ completed: true, durationMs: totalWaitMs });
          } else {
            resolve({ completed: false, durationMs: 0 });
          }
        }, totalWaitMs);
      });
    }

    // 3. Clean Offline / No-Key Fallback via window.speechSynthesis (strict single utterance)
    const words = trimmed.split(/\s+/).filter(Boolean).length;
    const estDurationSec = Math.max(1.4, words / 2.6);
    const estDurationMs = Math.ceil(estDurationSec * 1000);

    this.playbackStartWallTime = performance.now();
    this.playbackDurationSec = estDurationSec;
    this.isCurrentlySpeaking = true;
    this.usingAudioBufferNow = false;

    if (
      this.muted ||
      typeof window === 'undefined' ||
      !('speechSynthesis' in window)
    ) {
      const waitMs = Math.max(minDurationMs, estDurationMs + paddingAfterMs);
      return new Promise((resolve) => {
        this.activeTimer = window.setTimeout(() => {
          this.activeTimer = null;
          this.isCurrentlySpeaking = false;
          resolve({ completed: mySession === this.playbackSessionId, durationMs: waitMs });
        }, waitMs);
      });
    }

    return new Promise((resolve) => {
      if (mySession !== this.playbackSessionId) {
        resolve({ completed: false, durationMs: 0 });
        return;
      }

      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(trimmed);
      const voice = this.pickBestBrowserVoice();
      if (voice) utterance.voice = voice;
      utterance.lang = 'en-US';
      utterance.rate = 0.96;
      utterance.pitch = 1.0;
      utterance.volume = this.muted ? 0 : 0.95;

      const startedAt = performance.now();
      let settled = false;

      const finish = () => {
        if (settled) return;
        settled = true;
        const elapsed = performance.now() - startedAt;
        const remaining = Math.max(paddingAfterMs, minDurationMs - elapsed);
        this.activeTimer = window.setTimeout(() => {
          this.activeTimer = null;
          this.isCurrentlySpeaking = false;
          resolve({
            completed: mySession === this.playbackSessionId,
            durationMs: elapsed + remaining,
          });
        }, remaining);
      };

      utterance.onend = () => {
        if (mySession === this.playbackSessionId) {
          finish();
        }
      };

      utterance.onerror = () => {
        if (mySession === this.playbackSessionId) {
          finish();
        }
      };

      // Safety fallback timeout in case browser speechSynthesis stalls without firing onend
      this.activeTimer = window.setTimeout(() => {
        if (mySession === this.playbackSessionId && !settled) {
          finish();
        }
      }, Math.max(minDurationMs + 1500, estDurationMs + 2800));

      window.speechSynthesis.speak(utterance);
    });
  }

  /**
   * Subtle Spatial UI Sound Effects (synthesized cleanly via Web Audio API,
   * routed through the exact same masterGain -> compressor -> destination & MediaStreamAudioDestinationNode).
   */
  public playSfx(kind: 'none' | 'tick' | 'accept' | 'reject'): void {
    if (kind === 'none' || this.muted) return;
    const ctx = this.ensureAudioContext();
    if (!this.masterGain) return;

    const now = ctx.currentTime;

    if (kind === 'tick') {
      // Soft, crisp glass tick on tape advance (~ -22 dB = 0.08 amplitude)
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1480, now);
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.055);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.08, now + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.095);
      return;
    }

    if (kind === 'accept') {
      // Warm harmonic major triad chime (~ -16 dB = 0.16 peak)
      const freqs = [523.25, 659.25, 783.99, 1046.5]; // C5, E5, G5, C6
      freqs.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const onset = now + idx * 0.055;
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, onset);

        const peak = idx === 3 ? 0.075 : 0.09;
        gain.gain.setValueAtTime(0.0001, onset);
        gain.gain.linearRampToValueAtTime(peak, onset + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, onset + 0.85);

        osc.connect(gain);
        gain.connect(this.masterGain!);
        osc.start(onset);
        osc.stop(onset + 0.9);
      });
      return;
    }

    if (kind === 'reject') {
      // Clean muted low pulse (~ -16 dB = 0.15 peak)
      const freqs = [196.0, 146.83]; // G3 -> D3 muted double-pulse
      freqs.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const onset = now + idx * 0.11;
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, onset);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.86, onset + 0.24);

        gain.gain.setValueAtTime(0.0001, onset);
        gain.gain.linearRampToValueAtTime(0.13, onset + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, onset + 0.28);

        osc.connect(gain);
        gain.connect(this.masterGain!);
        osc.start(onset);
        osc.stop(onset + 0.3);
      });
    }
  }

  public dispose(): void {
    this.stopAll();
    if (this.audioCtx) {
      void this.audioCtx.close();
      this.audioCtx = null;
    }
  }
}

export const voiceEngine = new StudioVoiceEngine();
