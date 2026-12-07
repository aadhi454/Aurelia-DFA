import React, { useMemo } from 'react';
import {
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
  Download,
  CheckCircle2,
  XCircle,
} from 'lucide-react';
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
import type { VoiceSynthesisProgress } from '../audio/voiceEngine';

export interface LeftStageHudProps {
  isPlaying: boolean;
  hasFinished: boolean;
  onPlayOrReplay: () => void;
  onDownloadMp4: () => void;
  isEncodingMp4: boolean;
  muted: boolean;
  onToggleMute: () => void;
  sceneTitle: string;
  overlayCard: 'intro' | 'summary' | null;
  verdict: { accepted: boolean; reason: string; finalState: StateId } | null;
  subtitle: string;
  subtitleRatio: number;
  prepProgress: VoiceSynthesisProgress | null;
}

export interface RightSidebarProps {
  sceneNumber: number;
  sceneTitle: string;
  cueIndex: number;
  totalCues: number;
  activeState: StateId | null;
  activeTransition: { from: StateId; to: StateId; symbol: SymbolChar } | null;
  verdict: { accepted: boolean; reason: string; finalState: StateId } | null;
}

/**
 * Overlay strictly confined to the Left 68% Stage Zone.
 * Divided into 3 non-overlapping vertical bands:
 * - Top Tape Strip (16%)
 * - Center 3D Automaton Graph (68%)
 * - Bottom Subtitle Zone (16%, 92% width centered)
 */
export const LeftStageHud: React.FC<LeftStageHudProps> = ({
  isPlaying,
  hasFinished,
  onPlayOrReplay,
  onDownloadMp4,
  isEncodingMp4,
  muted,
  onToggleMute,
  sceneTitle,
  overlayCard,
  verdict,
  subtitle,
  subtitleRatio,
  prepProgress,
}) => {
  const subtitleWords = useMemo(
    () => subtitle.trim().split(/\s+/).filter(Boolean),
    [subtitle]
  );

  const activeWordIndex = useMemo(() => {
    if (!subtitleWords.length) return -1;
    if (subtitleRatio >= 0.995) return subtitleWords.length;
    return Math.min(
      subtitleWords.length - 1,
      Math.floor(Math.max(0, subtitleRatio) * subtitleWords.length)
    );
  }, [subtitleWords, subtitleRatio]);

  return (
    <div className="pointer-events-none absolute inset-0 z-10 flex h-full w-full flex-col overflow-hidden">
      {/* ================= TOP TAPE STRIP ZONE (16% height) ================= */}
      <div className="relative flex h-[16%] w-full flex-col justify-start px-5 pt-3.5">
        <div className="flex items-center justify-between gap-4">
          {/* Minimal Floating Play / Replay + Mute controls (auto-fade & hide while playing) */}
          <div className="flex items-center gap-3 min-w-0">
            <span
              className="text-lg font-semibold tracking-wide text-[#F4EFE4] whitespace-nowrap shrink-0"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Aurelia DFA
            </span>

            <div
              className={`flex items-center gap-2 transition-opacity duration-500 ${
                isPlaying
                  ? 'opacity-0 pointer-events-none'
                  : 'opacity-100 pointer-events-auto'
              }`}
            >
              <button
                type="button"
                onClick={onPlayOrReplay}
                className="flex h-8 items-center gap-1.5 rounded-lg bg-[#D9B872] px-3.5 text-xs font-semibold text-[#05070D] hover:bg-[#EAD092] transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-lg"
              >
                {hasFinished ? (
                  <RotateCcw className="h-3.5 w-3.5" />
                ) : (
                  <Play className="h-3.5 w-3.5 fill-current" />
                )}
                <span>{hasFinished ? 'Replay' : 'Play'}</span>
              </button>

              <button
                type="button"
                onClick={onDownloadMp4}
                className="flex h-8 items-center gap-1.5 rounded-lg border border-[#38E8FF]/45 bg-[#0A1826]/92 px-3 text-xs font-semibold text-[#C8F8FF] hover:border-[#38E8FF] hover:bg-[#10253A] transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-lg"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download MP4</span>
              </button>

              <button
                type="button"
                onClick={onToggleMute}
                aria-label={muted ? 'Unmute narration' : 'Mute narration'}
                title={muted ? 'Unmute narration' : 'Mute narration'}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#D9B872]/30 bg-[#0A0F1D]/90 text-[#E6DEC8] hover:border-[#D9B872]/70 hover:text-white transition-colors cursor-pointer"
              >
                {muted ? (
                  <VolumeX className="h-3.5 w-3.5 text-[#F0526B]" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>

          <span className="text-xs font-medium text-[#C8C0B0] truncate max-w-[45%] text-right">
            {sceneTitle}
          </span>
        </div>

        {/* Non-occluding Intro / Summary Header Ribbon inside Top 16% Strip when no tape is shown */}
        {overlayCard === 'intro' && (
          <div className="mt-2 flex items-center justify-center">
            <div className="rounded-xl border border-[#D9B872]/30 bg-[#070B16]/90 px-5 py-2 text-center shadow-xl">
              <div
                className="text-xl font-semibold tracking-wide text-[#F6F2E8]"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Deterministic Finite Automaton
              </div>
              <div className="mt-0.5 font-mono text-xs text-[#79F0FF]">
                {FORMAL_TUPLE_EXPR} · Q = {'{q0, q1, q2, q_dead}'} · F = {'{q2}'}
              </div>
            </div>
          </div>
        )}

        {overlayCard === 'summary' && (
          <div className="mt-2 flex items-center justify-center">
            <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1 rounded-xl border border-[#D9B872]/30 bg-[#070B16]/92 px-5 py-2 text-xs shadow-xl">
              <span className="font-mono text-[#3EE6A8]">"aabb" Accepted</span>
              <span className="text-[#D9B872]/40" aria-hidden="true">·</span>
              <span className="font-mono text-[#F0526B]">"abba" Rejected</span>
              <span className="text-[#D9B872]/40" aria-hidden="true">·</span>
              <span className="font-mono text-[#F0526B]">"bab" Rejected</span>
              <span className="text-[#D9B872]/40" aria-hidden="true">·</span>
              <span className="font-mono text-[#38E8FF]">O(n) Time · O(1) Space</span>
            </div>
          </div>
        )}
      </div>

      {/* ================= CENTER 3D AUTOMATON GRAPH ZONE (68% height) ================= */}
      <div className="relative flex h-[68%] w-full flex-col items-center justify-end pb-2">
        {/* Verdict Banner centered cleanly inside Left 68% Stage right above Subtitles */}
        {verdict && (
          <div className="flex w-[92%] justify-center">
            <div
              className={`flex max-w-full items-center gap-3 rounded-xl border px-5 py-2.5 shadow-2xl ${
                verdict.accepted
                  ? 'border-[#3EE6A8]/75 bg-[#071D17]/95 text-[#D8FFF0]'
                  : 'border-[#F0526B]/75 bg-[#220911]/95 text-[#FFE0E6]'
              }`}
            >
              {verdict.accepted ? (
                <CheckCircle2 className="h-5 w-5 shrink-0 text-[#3EE6A8]" />
              ) : (
                <XCircle className="h-5 w-5 shrink-0 text-[#F0526B]" />
              )}
              <div className="min-w-0">
                <div className="text-sm font-bold tracking-[0.14em]">
                  {verdict.accepted ? 'STRING ACCEPTED' : 'STRING REJECTED'}
                </div>
                <div className="mt-0.5 font-mono text-xs opacity-90 whitespace-normal break-words">
                  {verdict.reason}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ================= BOTTOM SUBTITLE ZONE (16% height, 92% width centered) ================= */}
      <div className="flex h-[16%] w-full items-center justify-center px-[4%] pb-3">
        {subtitle && (
          <div
            className="w-full max-w-full rounded-xl border border-[#D9B872]/28 bg-[#060912]/94 px-5 py-3 shadow-2xl"
            aria-live="polite"
          >
            <p
              className="w-full max-w-full text-center text-sm sm:text-[15px] font-medium tracking-[0.01em]"
              style={{
                whiteSpace: 'normal',
                wordWrap: 'break-word',
                overflowWrap: 'break-word',
                lineHeight: 1.4,
              }}
            >
              {subtitleWords.map((word, idx) => {
                const isCurrent = idx === activeWordIndex;
                const isSpoken = idx < activeWordIndex;
                return (
                  <React.Fragment key={`${idx}-${word}`}>
                    <span
                      className={`transition-colors duration-100 ${
                        isCurrent
                          ? 'text-[#38E8FF] font-semibold'
                          : isSpoken
                            ? 'text-[#F5F0E4]'
                            : 'text-[#8C96AA]'
                      }`}
                    >
                      {word}
                    </span>
                    {idx < subtitleWords.length - 1 ? ' ' : ''}
                  </React.Fragment>
                );
              })}
            </p>
          </div>
        )}
      </div>

      {/* Pre-Synthesis Preparation Modal (scoped cleanly inside Left 68% Stage) */}
      {prepProgress && (
        <div className="pointer-events-auto absolute inset-0 z-30 flex items-center justify-center bg-[#05070D]/82 px-6">
          <div className="w-full max-w-sm rounded-xl border border-[#D9B872]/35 bg-[#090E1B] p-6 shadow-2xl">
            <h3
              className="text-2xl font-semibold text-[#F6F2E8]"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {prepProgress.status}
            </h3>
            <p className="mt-1.5 text-xs text-[#A8B1C4]">
              Preparing studio narration buffers for uninterrupted cinema playback.
            </p>
            <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full bg-[#D9B872] transition-all duration-200"
                style={{
                  width: `${
                    prepProgress.total > 0
                      ? Math.round((prepProgress.completed / prepProgress.total) * 100)
                      : 0
                  }%`,
                }}
              />
            </div>
            <div className="mt-2 flex items-center justify-between text-xs text-[#9AA3B5] tabular-nums">
              <span>Voice segments cached</span>
              <span>
                {prepProgress.completed} / {prepProgress.total}
              </span>
            </div>
          </div>
        </div>
      )}
      {/* MP4 Encoding Status Overlay (appears briefly after Scene 5 completes) */}
      {isEncodingMp4 && (
        <div className="pointer-events-auto absolute inset-0 z-30 flex items-center justify-center bg-[#05070D]/86 px-6">
          <div className="w-full max-w-sm rounded-xl border border-[#38E8FF]/40 bg-[#090E1B] p-6 shadow-2xl">
            <h3
              className="text-2xl font-semibold text-[#F6F2E8]"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Encoding MP4 Video...
            </h3>
            <p className="mt-1.5 text-xs text-[#A8B1C4]">
              Finalizing 1080p H.264 video with studio AAC audio. Your download will start automatically.
            </p>
          </div>
        </div>
      )}
    </div>
  );
};

/**
 * Right Docked Sidebar (width: 32%, height: 100%, flush to the right edge).
 * Solid dark-obsidian glass panel with:
 * 1. Formal Transition Table (δ) highlighting active firing cell
 * 2. Live Step Readout (Current State, Symbol Read, Next State)
 * 3. Language Rule
 */
export const RightDockedSidebar: React.FC<RightSidebarProps> = ({
  sceneNumber,
  sceneTitle,
  cueIndex,
  totalCues,
  activeState,
  activeTransition,
  verdict,
}) => {
  const firingFrom = activeTransition?.from ?? null;
  const firingSymbol = activeTransition?.symbol ?? null;
  const currentStateDisplay: StateId = activeState ?? 'q0';
  const nextStateDisplay: StateId = activeTransition
    ? activeTransition.to
    : activeState ?? 'q0';
  const activeMeta = STATE_METADATA[currentStateDisplay];
  const progressPct = totalCues > 1 ? Math.round((cueIndex / (totalCues - 1)) * 100) : 0;

  return (
    <aside className="flex h-full w-[32%] shrink-0 flex-col justify-between border-l border-[#D9B872]/25 bg-[#070B16] px-5 py-5 overflow-hidden">
      {/* Section 1: Header & Scene Progress */}
      <div>
        <div className="flex items-baseline justify-between gap-2">
          <h2
            className="text-2xl font-semibold tracking-wide text-[#F6F2E8]"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Formal Specification
          </h2>
          <span className="font-mono text-xs text-[#D9B872] tabular-nums">
            Scene {sceneNumber} / 5
          </span>
        </div>
        <p className="mt-1 text-xs text-[#A8B1C4] truncate">{sceneTitle}</p>
        <div className="mt-3 h-1 w-full overflow-hidden rounded-full bg-white/10">
          <div
            className="h-full bg-[#D9B872] transition-all duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      {/* Section 2: Formal Transition Table (δ) */}
      <div className="my-4 flex flex-col">
        <div className="flex items-baseline justify-between border-b border-[#D9B872]/20 pb-2">
          <h3 className="text-xs font-semibold tracking-wider text-[#E6DEC8]">
            Transition Function (δ)
          </h3>
          <span className="font-mono text-[11px] text-[#D9B872]">Q × Σ → Q</span>
        </div>

        <table className="mt-2.5 w-full border-collapse text-left font-mono text-xs tabular-nums">
          <thead>
            <tr className="border-b border-white/10 text-[#9AA3B5]">
              <th className="py-2 pl-2 font-medium">State</th>
              {ALPHABET.map((sym) => (
                <th key={sym} className="py-2 text-center font-medium">
                  δ(q, {sym})
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {STATES.map((st) => {
              const meta = STATE_METADATA[st];
              const isRowActive = activeState === st || firingFrom === st;
              return (
                <tr
                  key={st}
                  className={`border-b border-white/5 transition-colors ${
                    isRowActive ? 'bg-[#121D35]/90' : ''
                  }`}
                >
                  <td className="py-2.5 pl-2">
                    <div className="font-semibold text-[#F4EFE4]">{meta.label}</div>
                    <div
                      className={`font-sans text-[10px] ${
                        meta.isAccepting
                          ? 'text-[#3EE6A8]'
                          : meta.isDead
                            ? 'text-[#F0526B]'
                            : 'text-[#D9B872]/80'
                      }`}
                    >
                      {meta.role}
                    </div>
                  </td>
                  {ALPHABET.map((sym) => {
                    const target = TRANSITION_TABLE[st][sym];
                    const isFiringCell = firingFrom === st && firingSymbol === sym;
                    return (
                      <td key={sym} className="p-1.5 text-center">
                        <div
                          className={`rounded-md py-1.5 transition-colors ${
                            isFiringCell
                              ? 'border border-[#38E8FF] bg-[#38E8FF]/22 font-semibold text-white shadow-[0_0_16px_rgba(56,232,255,0.28)]'
                              : 'text-[#C2CADB]'
                          }`}
                        >
                          {target}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Section 3: Live Step Readout */}
      <div className="border-t border-[#D9B872]/20 pt-4">
        <h3 className="text-xs font-semibold tracking-wider text-[#E6DEC8]">
          Live Step Readout
        </h3>

        <div className="mt-3 space-y-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#9AA3B5]">Current State</span>
            <span className="font-mono text-sm font-semibold text-[#F4EFE4]">
              {currentStateDisplay}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#9AA3B5]">Symbol Read</span>
            <span className="font-mono text-sm font-semibold text-[#38E8FF]">
              {activeTransition
                ? `'${activeTransition.symbol}'`
                : verdict
                  ? 'ε (END)'
                  : '—'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#9AA3B5]">Next State</span>
            <span
              className={`font-mono text-sm font-semibold ${
                nextStateDisplay === 'q2'
                  ? 'text-[#3EE6A8]'
                  : nextStateDisplay === 'q_dead'
                    ? 'text-[#F0526B]'
                    : 'text-[#D9B872]'
              }`}
            >
              {nextStateDisplay}
            </span>
          </div>
        </div>

        <p className="mt-3 text-[11px] leading-relaxed text-[#A8B1C4] whitespace-normal break-words">
          {activeMeta.description}
        </p>
      </div>

      {/* Section 4: Formal Language Rule */}
      <div className="mt-4 border-t border-[#D9B872]/20 pt-3.5">
        <div className="flex items-center justify-between text-[11px] text-[#9AA3B5]">
          <span className="font-semibold text-[#D9B872]">Language Rule</span>
          <span className="font-mono">{FORMAL_TUPLE_EXPR}</span>
        </div>
        <p className="mt-1.5 font-mono text-xs leading-relaxed text-[#F4EFE4] whitespace-normal break-words">
          {FORMAL_LANGUAGE_EXPR}
        </p>
      </div>
    </aside>
  );
};
