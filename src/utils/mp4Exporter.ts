/**
 * 16:9 Cinema MP4 Video Exporter (1920×1080 @ 60fps, H.264 + AAC)
 *
 * Strictly mirrors the non-overlapping 68% Left Stage / 32% Right Docked Sidebar layout:
 * - Left 68% (1306×1080): Live 3D Three.js stage + Top Title/Intro/Summary + Verdict Banner + Wrapped Karaoke Subtitles
 * - Right 32% (614×1080): Formal Transition Table (δ) with glowing firing cell + Live Step Readout + Language Rule
 * - Audio: Zero-echo MediaStreamAudioDestinationNode (studio voiceover + subtle spatial UI SFX)
 * - Transcodes via server /api/convert-mp4 (FFmpeg libx264 yuv420p + AAC +faststart) for universal MP4 playback.
 */

import {
  ALPHABET,
  FORMAL_LANGUAGE_EXPR,
  FORMAL_TUPLE_EXPR,
  STATE_METADATA,
  STATES,
  TRANSITION_TABLE,
  type StateId,
  type SymbolChar,
} from '../automata/dfaEngine';

export interface Mp4HudSnapshot {
  sceneNumber: number;
  sceneTitle: string;
  cueIndex: number;
  totalCues: number;
  overlayCard: 'intro' | 'summary' | null;
  activeState: StateId | null;
  activeTransition: { from: StateId; to: StateId; symbol: SymbolChar } | null;
  verdict: { accepted: boolean; reason: string; finalState: StateId } | null;
  subtitle: string;
  subtitleRatio: number;
}

function pickSupportedRecorderMime(): string {
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4',
    'video/webm',
  ];
  for (const mime of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return '';
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const candidate = line ? `${line} ${w}` : w;
    if (ctx.measureText(candidate).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function drawCinemaFrame(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  glCanvas: HTMLCanvasElement | null,
  hud: Mp4HudSnapshot
) {
  const leftW = Math.round(W * 0.68); // 1306px
  const rightX = leftW;
  const rightW = W - leftW; // 614px

  // Clear entire 1920x1080 frame
  ctx.fillStyle = '#05070D';
  ctx.fillRect(0, 0, W, H);

  // ================= 1. LEFT 68% STAGE: 3D WEBGL CANVAS =================
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, leftW, H);
  ctx.clip();

  if (glCanvas && glCanvas.width > 0 && glCanvas.height > 0) {
    const srcAspect = glCanvas.width / glCanvas.height;
    const dstAspect = leftW / H;
    let dw = leftW;
    let dh = H;
    let dx = 0;
    let dy = 0;
    if (srcAspect > dstAspect) {
      dh = H;
      dw = dh * srcAspect;
      dx = (leftW - dw) / 2;
    } else {
      dw = leftW;
      dh = dw / srcAspect;
      dy = (H - dh) / 2;
    }
    ctx.drawImage(glCanvas, dx, dy, dw, dh);
  }

  // Top Title Strip inside Left 68% Stage (no buttons visible in video!)
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#F4EFE4';
  ctx.font = '600 28px "Cormorant Garamond", Georgia, serif';
  ctx.fillText('Aurelia DFA', 34, 38);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#C8C0B0';
  ctx.font = '500 16px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(hud.sceneTitle, leftW - 34, 38);

  // Non-occluding Intro / Summary Header Ribbon inside Top 16% Band
  if (hud.overlayCard === 'intro') {
    const rw = 740;
    const rh = 76;
    const rx = (leftW - rw) / 2;
    const ry = 76;
    roundRectPath(ctx, rx, ry, rw, rh, 14);
    ctx.fillStyle = 'rgba(7, 11, 22, 0.92)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(217, 184, 114, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.fillStyle = '#F6F2E8';
    ctx.font = '600 28px "Cormorant Garamond", Georgia, serif';
    ctx.fillText('Deterministic Finite Automaton', leftW / 2, ry + 26);

    ctx.fillStyle = '#79F0FF';
    ctx.font = '500 15px "JetBrains Mono", monospace';
    ctx.fillText(
      `${FORMAL_TUPLE_EXPR} · Q = {q0, q1, q2, q_dead} · F = {q2}`,
      leftW / 2,
      ry + 55
    );
  } else if (hud.overlayCard === 'summary') {
    const rw = 820;
    const rh = 52;
    const rx = (leftW - rw) / 2;
    const ry = 82;
    roundRectPath(ctx, rx, ry, rw, rh, 14);
    ctx.fillStyle = 'rgba(7, 11, 22, 0.92)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(217, 184, 114, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.font = '500 16px "JetBrains Mono", monospace';
    ctx.fillStyle = '#E6DEC8';
    ctx.fillText(
      '"aabb" Accepted  ·  "abba" Rejected  ·  "bab" Rejected  ·  O(n) Time · O(1) Space',
      leftW / 2,
      ry + 27
    );
  }

  // Verdict Banner centered cleanly inside Left 68% Stage right above Bottom 16% Subtitle Zone
  if (hud.verdict) {
    const bw = Math.min(820, leftW - 96);
    const bh = 86;
    const bx = (leftW - bw) / 2;
    const by = H - Math.round(H * 0.16) - bh - 14;

    roundRectPath(ctx, bx, by, bw, bh, 14);
    ctx.fillStyle = hud.verdict.accepted
      ? 'rgba(7, 29, 23, 0.95)'
      : 'rgba(34, 9, 17, 0.95)';
    ctx.fill();
    ctx.strokeStyle = hud.verdict.accepted
      ? 'rgba(62, 230, 168, 0.8)'
      : 'rgba(240, 82, 107, 0.8)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.fillStyle = hud.verdict.accepted ? '#3EE6A8' : '#F0526B';
    ctx.font = '700 22px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(
      hud.verdict.accepted ? 'STRING ACCEPTED' : 'STRING REJECTED',
      leftW / 2,
      by + 30
    );

    ctx.fillStyle = hud.verdict.accepted ? '#D8FFF0' : '#FFE0E6';
    ctx.font = '500 15px "JetBrains Mono", monospace';
    ctx.fillText(hud.verdict.reason, leftW / 2, by + 60);
  }

  // Bottom Subtitle Zone (16% height, 92% width centered strictly inside Left 68% Stage)
  if (hud.subtitle.trim()) {
    const words = hud.subtitle.trim().split(/\s+/).filter(Boolean);
    const activeWordIdx =
      hud.subtitleRatio >= 0.995
        ? words.length
        : Math.min(
            words.length - 1,
            Math.floor(Math.max(0, hud.subtitleRatio) * words.length)
          );

    const boxW = Math.round(leftW * 0.92);
    const boxX = (leftW - boxW) / 2;
    const padX = 36;
    const maxLineW = boxW - padX * 2;

    ctx.font = '500 22px "Plus Jakarta Sans", sans-serif';
    const spaceW = ctx.measureText(' ').width;
    const lines: Array<Array<{ text: string; idx: number; width: number }>> = [];
    let currentLine: Array<{ text: string; idx: number; width: number }> = [];
    let currentW = 0;

    words.forEach((w, idx) => {
      const ww = ctx.measureText(w).width;
      if (currentLine.length > 0 && currentW + spaceW + ww > maxLineW) {
        lines.push(currentLine);
        currentLine = [{ text: w, idx, width: ww }];
        currentW = ww;
      } else {
        currentLine.push({ text: w, idx, width: ww });
        currentW += (currentLine.length > 1 ? spaceW : 0) + ww;
      }
    });
    if (currentLine.length > 0) lines.push(currentLine);

    const lineH = 34;
    const boxH = Math.max(76, lines.length * lineH + 34);
    const subZoneTop = H - Math.round(H * 0.16);
    const boxY = subZoneTop + (Math.round(H * 0.16) - boxH) / 2 - 8;

    roundRectPath(ctx, boxX, boxY, boxW, boxH, 16);
    ctx.fillStyle = 'rgba(6, 9, 18, 0.94)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(217, 184, 114, 0.32)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    lines.forEach((line, lineIdx) => {
      const totalLineW =
        line.reduce((acc, item) => acc + item.width, 0) +
        Math.max(0, line.length - 1) * spaceW;
      let drawX = leftW / 2 - totalLineW / 2;
      const drawY = boxY + (boxH - lines.length * lineH) / 2 + lineIdx * lineH + lineH / 2;

      line.forEach((item) => {
        const isCurrent = item.idx === activeWordIdx;
        const isSpoken = item.idx < activeWordIdx;
        ctx.font = isCurrent
          ? '700 22px "Plus Jakarta Sans", sans-serif'
          : '500 22px "Plus Jakarta Sans", sans-serif';
        ctx.fillStyle = isCurrent
          ? '#38E8FF'
          : isSpoken
            ? '#F5F0E4'
            : '#8C96AA';
        ctx.fillText(item.text, drawX, drawY);
        drawX += item.width + spaceW;
      });
    });
  }

  ctx.restore();

  // ================= 2. RIGHT 32% DOCKED SIDEBAR =================
  ctx.fillStyle = '#070B16';
  ctx.fillRect(rightX, 0, rightW, H);

  ctx.strokeStyle = 'rgba(217, 184, 114, 0.28)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(rightX, 0);
  ctx.lineTo(rightX, H);
  ctx.stroke();

  const pad = 40;
  const rx = rightX + pad;
  const rw = rightW - pad * 2;

  // Sidebar Header & Progress Bar
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#F6F2E8';
  ctx.font = '600 34px "Cormorant Garamond", Georgia, serif';
  ctx.fillText('Formal Specification', rx, 56);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#D9B872';
  ctx.font = '500 16px "JetBrains Mono", monospace';
  ctx.fillText(`Scene ${hud.sceneNumber} / 5`, rx + rw, 56);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#A8B1C4';
  ctx.font = '500 16px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(hud.sceneTitle, rx, 94);

  const progressPct =
    hud.totalCues > 1 ? Math.min(1, hud.cueIndex / (hud.totalCues - 1)) : 0;
  roundRectPath(ctx, rx, 122, rw, 6, 3);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
  ctx.fill();
  if (progressPct > 0) {
    roundRectPath(ctx, rx, 122, Math.max(8, rw * progressPct), 6, 3);
    ctx.fillStyle = '#D9B872';
    ctx.fill();
  }

  // Transition Table (δ)
  const tableTop = 186;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#E6DEC8';
  ctx.font = '600 16px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Transition Function (δ)', rx, tableTop);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#D9B872';
  ctx.font = '500 15px "JetBrains Mono", monospace';
  ctx.fillText('Q × Σ → Q', rx + rw, tableTop);

  ctx.strokeStyle = 'rgba(217, 184, 114, 0.22)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(rx, tableTop + 24);
  ctx.lineTo(rx + rw, tableTop + 24);
  ctx.stroke();

  const colStateX = rx + 14;
  const colAX = rx + rw * 0.54;
  const colBX = rx + rw * 0.84;

  ctx.textAlign = 'left';
  ctx.fillStyle = '#9AA3B5';
  ctx.font = '500 15px "JetBrains Mono", monospace';
  ctx.fillText('State', colStateX, tableTop + 56);
  ctx.textAlign = 'center';
  ctx.fillText('δ(q, a)', colAX, tableTop + 56);
  ctx.fillText('δ(q, b)', colBX, tableTop + 56);

  const firingFrom = hud.activeTransition?.from ?? null;
  const firingSymbol = hud.activeTransition?.symbol ?? null;

  STATES.forEach((st, idx) => {
    const ry = tableTop + 114 + idx * 72;
    const meta = STATE_METADATA[st];
    const isRowActive = hud.activeState === st || firingFrom === st;

    if (isRowActive) {
      roundRectPath(ctx, rx, ry - 30, rw, 60, 10);
      ctx.fillStyle = 'rgba(18, 29, 53, 0.92)';
      ctx.fill();
    }

    ctx.textAlign = 'left';
    ctx.fillStyle = '#F4EFE4';
    ctx.font = '600 18px "JetBrains Mono", monospace';
    ctx.fillText(meta.label, colStateX, ry - 8);

    ctx.fillStyle = meta.isAccepting
      ? '#3EE6A8'
      : meta.isDead
        ? '#F0526B'
        : 'rgba(217, 184, 114, 0.82)';
    ctx.font = '500 13px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(meta.role, colStateX, ry + 14);

    ALPHABET.forEach((sym, cIdx) => {
      const cx = cIdx === 0 ? colAX : colBX;
      const target = TRANSITION_TABLE[st][sym];
      const isFiring = firingFrom === st && firingSymbol === sym;
      if (isFiring) {
        roundRectPath(ctx, cx - 64, ry - 20, 128, 40, 8);
        ctx.fillStyle = 'rgba(56, 232, 255, 0.24)';
        ctx.fill();
        ctx.strokeStyle = '#38E8FF';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.textAlign = 'center';
      ctx.fillStyle = isFiring ? '#FFFFFF' : '#C2CADB';
      ctx.font = isFiring
        ? '600 17px "JetBrains Mono", monospace'
        : '400 17px "JetBrains Mono", monospace';
      ctx.fillText(target, cx, ry);
    });
  });

  // Live Step Readout
  const readoutTop = 588;
  ctx.strokeStyle = 'rgba(217, 184, 114, 0.22)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(rx, readoutTop);
  ctx.lineTo(rx + rw, readoutTop);
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = '#E6DEC8';
  ctx.font = '600 16px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Live Step Readout', rx, readoutTop + 34);

  const curSt: StateId = hud.activeState ?? 'q0';
  const nextSt: StateId = hud.activeTransition ? hud.activeTransition.to : curSt;
  const symDisp = hud.activeTransition
    ? `'${hud.activeTransition.symbol}'`
    : hud.verdict
      ? 'ε (END)'
      : '—';

  const readoutRows: Array<[string, string, string]> = [
    ['Current State', curSt, '#F4EFE4'],
    ['Symbol Read', symDisp, '#38E8FF'],
    [
      'Next State',
      nextSt,
      nextSt === 'q2' ? '#3EE6A8' : nextSt === 'q_dead' ? '#F0526B' : '#D9B872',
    ],
  ];

  readoutRows.forEach(([label, val, col], idx) => {
    const iy = readoutTop + 80 + idx * 42;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#9AA3B5';
    ctx.font = '500 16px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(label, rx, iy);
    ctx.textAlign = 'right';
    ctx.fillStyle = col;
    ctx.font = '600 20px "JetBrains Mono", monospace';
    ctx.fillText(val, rx + rw, iy);
  });

  const activeDesc = STATE_METADATA[curSt].description;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#A8B1C4';
  ctx.font = '400 15px "Plus Jakarta Sans", sans-serif';
  const descLines = wrapTextLines(ctx, activeDesc, rw);
  descLines.forEach((line, idx) => {
    ctx.fillText(line, rx, readoutTop + 216 + idx * 24);
  });

  // Language Rule (Bottom Section)
  const langTop = 890;
  ctx.strokeStyle = 'rgba(217, 184, 114, 0.22)';
  ctx.beginPath();
  ctx.moveTo(rx, langTop);
  ctx.lineTo(rx + rw, langTop);
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = '#D9B872';
  ctx.font = '600 15px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Language Rule', rx, langTop + 32);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#9AA3B5';
  ctx.font = '500 15px "JetBrains Mono", monospace';
  ctx.fillText(FORMAL_TUPLE_EXPR, rx + rw, langTop + 32);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#F4EFE4';
  ctx.font = '500 16px "JetBrains Mono", monospace';
  const langLines = wrapTextLines(ctx, FORMAL_LANGUAGE_EXPR, rw);
  langLines.forEach((line, idx) => {
    ctx.fillText(line, rx, langTop + 72 + idx * 26);
  });
}

function triggerBrowserDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 6000);
}

export class CinemaMp4Exporter {
  private exportCanvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private rafId = 0;
  private isRecording = false;
  private readonly width = 1920;
  private readonly height = 1080;

  constructor() {
    this.exportCanvas = document.createElement('canvas');
    this.exportCanvas.width = this.width;
    this.exportCanvas.height = this.height;
    this.ctx = this.exportCanvas.getContext('2d')!;
  }

  public start(options: {
    getWebGLCanvas: () => HTMLCanvasElement | null;
    audioStream: MediaStream;
    getHudSnapshot: () => Mp4HudSnapshot;
  }): void {
    if (this.isRecording) return;
    this.chunks = [];
    this.isRecording = true;

    const { getWebGLCanvas, audioStream, getHudSnapshot } = options;

    const renderFrame = () => {
      if (!this.isRecording) return;
      drawCinemaFrame(
        this.ctx,
        this.width,
        this.height,
        getWebGLCanvas(),
        getHudSnapshot()
      );
      this.rafId = requestAnimationFrame(renderFrame);
    };
    renderFrame();

    const videoStream = this.exportCanvas.captureStream(60);
    const combinedTracks: MediaStreamTrack[] = [
      ...videoStream.getVideoTracks(),
      ...audioStream.getAudioTracks(),
    ];
    const combinedStream = new MediaStream(combinedTracks);

    const mimeType = pickSupportedRecorderMime();
    const recorderOpts: MediaRecorderOptions = {
      videoBitsPerSecond: 8_000_000,
      audioBitsPerSecond: 192_000,
    };
    if (mimeType) {
      recorderOpts.mimeType = mimeType;
    }

    this.recorder = new MediaRecorder(combinedStream, recorderOpts);
    this.recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        this.chunks.push(ev.data);
      }
    };
    this.recorder.start(250);
  }

  public async stopAndExportMp4(options?: {
    filename?: string;
    shouldDownload?: boolean;
    onEncodingState?: (encoding: boolean) => void;
  }): Promise<void> {
    const filename = options?.filename ?? 'dfa_3d_presentation.mp4';
    const shouldDownload = options?.shouldDownload ?? true;

    const rawBlob = await new Promise<Blob | null>((resolve) => {
      if (!this.isRecording || !this.recorder) {
        resolve(null);
        return;
      }

      this.isRecording = false;
      cancelAnimationFrame(this.rafId);

      const rec = this.recorder;
      rec.onstop = () => {
        const blob =
          this.chunks.length > 0
            ? new Blob(this.chunks, { type: rec.mimeType || 'video/webm' })
            : null;
        this.chunks = [];
        this.recorder = null;
        resolve(blob);
      };

      if (rec.state !== 'inactive') {
        rec.stop();
      } else {
        this.recorder = null;
        resolve(null);
      }
    });

    if (!shouldDownload || !rawBlob) return;

    options?.onEncodingState?.(true);
    try {
      // Convert on server via FFmpeg to guaranteed universal H.264 + AAC .mp4
      const resp = await fetch('/api/convert-mp4', {
        method: 'POST',
        headers: { 'Content-Type': rawBlob.type || 'application/octet-stream' },
        body: rawBlob,
      });

      if (!resp.ok) {
        throw new Error(`MP4 conversion returned HTTP ${resp.status}`);
      }

      const mp4Blob = await resp.blob();
      triggerBrowserDownload(mp4Blob, filename);
    } catch {
      // Fallback: download browser-recorded blob directly if server conversion fails
      const isAlreadyMp4 = rawBlob.type.toLowerCase().includes('mp4');
      triggerBrowserDownload(
        rawBlob,
        isAlreadyMp4 ? filename : filename.replace(/\.mp4$/i, '.webm')
      );
    } finally {
      options?.onEncodingState?.(false);
    }
  }
}
