import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildPresentationTimeline,
  type PresentationCue,
  type SymbolChar,
} from './automata/dfaEngine';
import {
  voiceEngine,
  type VoiceSynthesisProgress,
} from './audio/voiceEngine';
import {
  AutomataScene3D,
  type ActiveTransitionVisual,
  type AutomataScene3DHandle,
} from './scene/AutomataScene3D';
import { LeftStageHud, RightDockedSidebar } from './components/HudOverlay';
import { CinemaMp4Exporter, type Mp4HudSnapshot } from './utils/mp4Exporter';

export default function App() {
  const timeline = useMemo<PresentationCue[]>(() => buildPresentationTimeline(), []);

  const [cueIndex, setCueIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [hasFinished, setHasFinished] = useState(false);
  const [muted, setMuted] = useState(false);
  const [prepProgress, setPrepProgress] = useState<VoiceSynthesisProgress | null>(null);
  const [isEncodingMp4, setIsEncodingMp4] = useState(false);
  const [subtitleRatio, setSubtitleRatio] = useState(0);
  const [transitionTriggerId, setTransitionTriggerId] = useState(0);

  const sceneRef = useRef<AutomataScene3DHandle | null>(null);
  const exporterRef = useRef<CinemaMp4Exporter | null>(null);
  const runTokenRef = useRef(0);
  const preSynthesizedRef = useRef(false);
  const subtitleRatioRef = useRef(0);

  const currentCue = timeline[cueIndex] ?? timeline[0];

  const activeTransition: ActiveTransitionVisual | null = useMemo(() => {
    if (!currentCue.activeTransition) return null;
    return {
      ...currentCue.activeTransition,
      triggerId: transitionTriggerId,
    };
  }, [currentCue, transitionTriggerId]);

  // Keep live snapshot ref synchronized at 60fps for crisp MP4 compositing
  const hudSnapshotRef = useRef<Mp4HudSnapshot>({
    sceneNumber: currentCue.sceneNumber,
    sceneTitle: currentCue.sceneTitle,
    cueIndex,
    totalCues: timeline.length,
    overlayCard: currentCue.overlayCard,
    activeState: currentCue.activeState,
    activeTransition: activeTransition
      ? {
          from: activeTransition.from,
          to: activeTransition.to,
          symbol: activeTransition.symbol,
        }
      : null,
    verdict: currentCue.verdict,
    subtitle: currentCue.subtitle,
    subtitleRatio: 0,
  });

  hudSnapshotRef.current = {
    sceneNumber: currentCue.sceneNumber,
    sceneTitle: currentCue.sceneTitle,
    cueIndex,
    totalCues: timeline.length,
    overlayCard: currentCue.overlayCard,
    activeState: currentCue.activeState,
    activeTransition: activeTransition
      ? {
          from: activeTransition.from,
          to: activeTransition.to,
          symbol: activeTransition.symbol,
        }
      : null,
    verdict: currentCue.verdict,
    subtitle: currentCue.subtitle,
    subtitleRatio: subtitleRatioRef.current,
  };

  // Frame-accurate karaoke subtitle sync driven directly by Web Audio playback progress
  useEffect(() => {
    let raf = 0;
    const syncProgress = () => {
      const p = voiceEngine.getPlaybackProgress();
      if (p.isPlaying) {
        subtitleRatioRef.current = p.ratio;
        setSubtitleRatio(p.ratio);
      }
      raf = requestAnimationFrame(syncProgress);
    };
    raf = requestAnimationFrame(syncProgress);
    return () => cancelAnimationFrame(raf);
  }, []);

  const stopPlayback = useCallback(() => {
    runTokenRef.current += 1;
    voiceEngine.stopAll();
    setIsPlaying(false);
  }, []);

  const ensureVoiceoverPrepared = useCallback(async () => {
    if (preSynthesizedRef.current) return;
    const spokenLines = timeline.map((c) => c.spokenText);
    await voiceEngine.preSynthesizeAll(spokenLines, (p) => {
      setPrepProgress(p);
    });
    preSynthesizedRef.current = true;
    setPrepProgress(null);
  }, [timeline]);

  // Run all 5 scenes continuously from start to finish with exact frame-locked audio sync
  const runPresentation = useCallback(
    async (onComplete?: () => Promise<void> | void) => {
      stopPlayback();
      const myToken = runTokenRef.current;
      voiceEngine.ensureAudioContext();

      setHasFinished(false);
      setCueIndex(0);
      subtitleRatioRef.current = 0;
      setSubtitleRatio(0);

      await ensureVoiceoverPrepared();
      if (runTokenRef.current !== myToken) return;

      setIsPlaying(true);

      for (let i = 0; i < timeline.length; i++) {
        if (runTokenRef.current !== myToken) return;

        const cue = timeline[i];
        setCueIndex(i);
        subtitleRatioRef.current = 0;
        setSubtitleRatio(0);

        if (cue.activeTransition) {
          setTransitionTriggerId((id) => id + 1);
        }

        if (cue.sfx !== 'none') {
          voiceEngine.playSfx(cue.sfx);
        }

        // Hold until BOTH the 3D transition animation AND the voiceover segment complete
        const result = await voiceEngine.speak(cue.spokenText, {
          minDurationMs: cue.minAnimationMs,
          paddingAfterMs: 350,
        });

        if (runTokenRef.current !== myToken || !result.completed) {
          return;
        }
        subtitleRatioRef.current = 1;
        setSubtitleRatio(1);
      }

      if (runTokenRef.current === myToken) {
        if (onComplete) {
          await onComplete();
        }
        setIsPlaying(false);
        setHasFinished(true);
      }
    },
    [ensureVoiceoverPrepared, stopPlayback, timeline]
  );

  // 1-Click 1080p MP4 Capture & Download (plays all 5 scenes cleanly, encodes H.264/AAC MP4, auto-downloads)
  const handleDownloadMp4 = useCallback(async () => {
    if (isPlaying || isEncodingMp4) return;

    // Ensure audio is unmuted so the exported MP4 includes the full studio voiceover & SFX
    if (voiceEngine.isMuted()) {
      voiceEngine.setMuted(false);
      setMuted(false);
    }
    voiceEngine.ensureAudioContext();

    // Pre-cache all voiceover clips before starting recording
    await ensureVoiceoverPrepared();

    if (!exporterRef.current) {
      exporterRef.current = new CinemaMp4Exporter();
    }

    exporterRef.current.start({
      getWebGLCanvas: () => sceneRef.current?.getCanvas() ?? null,
      audioStream: voiceEngine.getRecordingStream(),
      getHudSnapshot: () => hudSnapshotRef.current,
    });

    await runPresentation(async () => {
      // Brief 550ms cinema outro hold before finalizing MP4
      await new Promise((r) => window.setTimeout(r, 550));
      await exporterRef.current?.stopAndExportMp4({
        filename: 'dfa_3d_presentation.mp4',
        shouldDownload: true,
        onEncodingState: setIsEncodingMp4,
      });
    });
  }, [ensureVoiceoverPrepared, isEncodingMp4, isPlaying, runPresentation]);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      voiceEngine.setMuted(next);
      return next;
    });
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !isEncodingMp4) {
        e.preventDefault();
        if (isPlaying) {
          stopPlayback();
          void exporterRef.current?.stopAndExportMp4({ shouldDownload: false });
        } else {
          void runPresentation();
        }
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        handleToggleMute();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleToggleMute, isEncodingMp4, isPlaying, runPresentation, stopPlayback]);

  useEffect(() => {
    return () => {
      stopPlayback();
      void exporterRef.current?.stopAndExportMp4({ shouldDownload: false });
    };
  }, [stopPlayback]);

  return (
    <main className="flex h-screen w-screen overflow-hidden bg-[#05070D]">
      {/* ================= LEFT STAGE ZONE (width: 68%, height: 100%) ================= */}
      <section className="relative h-full w-[68%] shrink-0 overflow-hidden bg-[#05070D]">
        <AutomataScene3D
          ref={sceneRef}
          activeState={currentCue.activeState}
          activeTransition={activeTransition}
          tapeString={currentCue.testString}
          tapeIndex={currentCue.tapeIndex}
          consumedCount={currentCue.consumedCount}
          cameraFocus={currentCue.cameraFocus}
          verdict={
            currentCue.verdict
              ? {
                  accepted: currentCue.verdict.accepted,
                  finalState: currentCue.verdict.finalState,
                }
              : null
          }
        />

        <LeftStageHud
          isPlaying={isPlaying}
          hasFinished={hasFinished}
          onPlayOrReplay={() => void runPresentation()}
          onDownloadMp4={() => void handleDownloadMp4()}
          isEncodingMp4={isEncodingMp4}
          muted={muted}
          onToggleMute={handleToggleMute}
          sceneTitle={currentCue.sceneTitle}
          overlayCard={currentCue.overlayCard}
          verdict={currentCue.verdict}
          subtitle={currentCue.subtitle}
          subtitleRatio={subtitleRatio}
          prepProgress={prepProgress}
        />
      </section>

      {/* ================= RIGHT DOCKED SIDEBAR (width: 32%, height: 100%) ================= */}
      <RightDockedSidebar
        sceneNumber={currentCue.sceneNumber}
        sceneTitle={currentCue.sceneTitle}
        cueIndex={cueIndex}
        totalCues={timeline.length}
        activeState={currentCue.activeState}
        activeTransition={
          activeTransition
            ? {
                from: activeTransition.from,
                to: activeTransition.to,
                symbol: activeTransition.symbol as SymbolChar,
              }
            : null
        }
        verdict={currentCue.verdict}
      />
    </main>
  );
}
