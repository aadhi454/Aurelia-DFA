# Aurelia DFA Studio

**Cinema-grade 3D Deterministic Finite Automaton presentation engine with zero-echo studio narration, frame-locked karaoke subtitles, and 1-click 1080p MP4 export.**

Built with **React 19**, **Three.js**, **TypeScript**, **Express**, and **FFmpeg**, Aurelia DFA Studio transforms formal automata theory into a luxury 16:9 spatial showcase — complete with obsidian-and-champagne-gold 3D hardware aesthetics, glowing comet energy pulses, a suspended 3D glass input tape, and broadcast-ready H.264/AAC video output.

---

## Highlights

- **Luxury 3D Spatial Stage (Three.js PBR):** Dark-chrome obsidian state spheres encased in beveled champagne-gold torus rings, a double-concentric emerald-gold accepting ring for $q_2$, three-point studio lighting, procedural environment reflections (`RoomEnvironment`), brushed-glass grid floor, and slow-drifting micro-particles.
- **Strict Non-Overlapping 16:9 Cinema Layout:** Dedicated **68% Left Stage Zone** (top 3D tape strip, auto-fitted 3D automaton graph, wrapped karaoke subtitle bar) paired with a flush **32% Right Docked Sidebar** displaying the live transition table $\delta$, step readout, and language specification.
- **Zero-Echo Studio Voiceover Engine:** Strict single-instance Web Audio playback lock (`AudioBufferSourceNode` through a dry `GainNode` → `DynamicsCompressorNode` chain) backed by server-side Gemini TTS (`Sulafat` / `Charon`) with pre-synthesis caching, clean pronunciation sanitization (`q_dead` → *"q dead"*, `Read a` → *"Reading symbol a"*), automatic browser speech fallback, and subtle synthesized spatial UI sound effects.
- **Frame-Locked 5-Scene Presentation:** Runs seamlessly from start to finish — holding every step until both the 3D comet transition and narration clip complete — with minimal auto-hiding top-left controls so playback looks like a pure rendered video.
- **1-Click 1080p 60fps MP4 Export:** Composites the live 3D WebGL stage, HUD, karaoke subtitles, and clean audio stream onto a 1920×1080 offscreen canvas and encodes a universally playable H.264 (`yuv420p`) + AAC `.mp4` (`+faststart`) via FFmpeg on the server.

---

## Formal Mathematical Specification

Aurelia DFA Studio simulates a 100% deterministic 4-state automaton recognizing the regular language:

$$L = \{ w \in \{a, b\}^* \mid w \text{ starts with } \texttt{'a'} \text{ and ends with } \texttt{'b'} \}$$

### 5-Tuple $M = (Q, \Sigma, \delta, q_0, F)$

| Component | Definition |
| :--- | :--- |
| **States ($Q$)** | $\{ q_0, q_1, q_2, q_{\text{dead}} \}$ |
| **Alphabet ($\Sigma$)** | $\{ a, b \}$ |
| **Start State** | $q_0$ |
| **Accepting Set ($F$)** | $\{ q_2 \}$ |

### Transition Function ($\delta: Q \times \Sigma \to Q$)

| State | Role | $\delta(q, a)$ | $\delta(q, b)$ |
| :---: | :--- | :---: | :---: |
| **`q0`** | Start | `q1` | `q_dead` |
| **`q1`** | Valid prefix ending in `a` | `q1` | `q2` |
| **`q2`** | **Accepting ($F$)** | `q1` | `q2` |
| **`q_dead`** | Irreversible Trap | `q_dead` | `q_dead` |

---

## 5-Scene Cinema Timeline

1. **Scene 1 — Formal Definition:** Introduces language $L$, the 5-tuple $M$, and the exact role of $q_0$, $q_1$, $q_2$, and $q_{\text{dead}}$.
2. **Scene 2 — Test Case 1 (`"aabb"` → `STRING ACCEPTED`):** Traces $q_0 \xrightarrow{a} q_1 \xrightarrow{a} q_1 \xrightarrow{b} q_2 \xrightarrow{b} q_2 \in F$.
3. **Scene 3 — Test Case 2 (`"abba"` → `STRING REJECTED`):** Demonstrates the backward transition $q_2 \xrightarrow{a} q_1 \notin F$.
4. **Scene 4 — Test Case 3 (`"bab"` → `STRING REJECTED`):** Demonstrates immediate entry and trapping in $q_{\text{dead}} \notin F$.
5. **Scene 5 — Summary:** Recaps DFA determinism, $O(n)$ single-pass time complexity, and $O(1)$ space complexity.

---

## Project Architecture

```text
├── server.ts                      # Express + Vite server with /api/tts & /api/convert-mp4 (FFmpeg)
├── src/
│   ├── automata/
│   │   └── dfaEngine.ts           # Deterministic 4-state DFA math, sanitizer & 5-scene timeline
│   ├── audio/
│   │   └── voiceEngine.ts         # Zero-echo single-instance Web Audio narration & spatial SFX
│   ├── scene/
│   │   └── AutomataScene3D.tsx    # Three.js PBR nodes, curved tubes, comet pulses & 3D input tape
│   ├── components/
│   │   └── HudOverlay.tsx         # Strict 68% Left Stage HUD & 32% Right Docked Sidebar
│   ├── utils/
│   │   └── mp4Exporter.ts         # 1920×1080 @ 60fps compositing canvas + MP4 download pipeline
│   └── App.tsx                    # Presentation timeline orchestrator & audio-visual sync loop
└── .env.example                   # Environment variable template
```

---

## Quick Start

### Prerequisites
- **Node.js** 20+
- **FFmpeg** installed on your system `PATH` (for 1-click MP4 transcoding)
- Optional: A `GEMINI_API_KEY` for studio-grade TTS narration (automatically falls back to browser speech synthesis if omitted)

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Environment
```bash
cp .env.example .env
# Add your GEMINI_API_KEY inside .env for studio voiceover
```

### 3. Run Locally
```bash
npm run dev
```
Open `http://localhost:3000`, click **Play** to watch the full 5-scene 3D presentation, or click **Download MP4** to render and save `dfa_3d_presentation.mp4`.

### 4. Production Build
```bash
npm run build
npm start
```

---

## Tech Stack

- **3D Graphics:** Three.js (`MeshPhysicalMaterial`, `RoomEnvironment`, `TubeGeometry`, `CatmullRomCurve3`, procedural high-DPI `CanvasTexture` badges)
- **Frontend:** React 19, TypeScript, Tailwind CSS v4, Lucide Icons
- **Audio:** Web Audio API (`DynamicsCompressorNode`, `MediaStreamAudioDestinationNode`), Gemini TTS (`@google/genai`)
- **Backend & Media:** Express, Vite, FFmpeg (`libx264` + `aac`)

---

## License

Apache-2.0
