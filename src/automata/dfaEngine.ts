/**
 * Deterministic Finite Automaton (DFA) Mathematical Engine
 * Language: L = { w ∈ {a, b}* | w starts with 'a' and ends with 'b' }
 * 5-Tuple: M = (Q, Σ, δ, q0, F)
 */

export type StateId = 'q0' | 'q1' | 'q2' | 'q_dead';
export type SymbolChar = 'a' | 'b';

export interface StateMeta {
  id: StateId;
  label: string;
  role: string;
  description: string;
  isStart: boolean;
  isAccepting: boolean;
  isDead: boolean;
  position: [number, number, number];
}

export interface TransitionEdge {
  id: string;
  from: StateId;
  to: StateId;
  symbols: SymbolChar[];
  label: string;
  isSelfLoop: boolean;
}

export interface DfaTraceStep {
  stepIndex: number; // 0 = initial state before reading, 1..n = after symbol i, n+1 = verdict at ε
  kind: 'start' | 'transition' | 'verdict';
  fromState: StateId;
  toState: StateId;
  symbol: SymbolChar | null; // null on start & verdict
  tapeIndex: number; // -1 before start, 0..n-1 on symbols, n on ε
  consumedCount: number;
  accepted: boolean | null;
  verdictReason: string | null;
  subtitle: string;
  spokenText: string;
}

export type SceneType = 'intro' | 'testcase' | 'summary';

export interface PresentationCue {
  id: string;
  sceneNumber: 1 | 2 | 3 | 4 | 5;
  sceneTitle: string;
  sceneType: SceneType;
  testString: string;
  tapeIndex: number; // -1 = none/overview, 0..n-1 = active char, n = ε
  consumedCount: number;
  activeState: StateId | null;
  activeTransition: {
    from: StateId;
    to: StateId;
    symbol: SymbolChar;
    edgeId: string;
  } | null;
  verdict: {
    accepted: boolean;
    reason: string;
    finalState: StateId;
  } | null;
  subtitle: string;
  spokenText: string;
  cameraFocus: 'overview' | StateId | 'transition' | 'tape';
  minAnimationMs: number;
  overlayCard: 'intro' | 'summary' | null;
  sfx: 'none' | 'tick' | 'accept' | 'reject';
}

export const STATES: readonly StateId[] = ['q0', 'q1', 'q2', 'q_dead'] as const;
export const ALPHABET: readonly SymbolChar[] = ['a', 'b'] as const;
export const START_STATE: StateId = 'q0';
export const ACCEPTING_STATES: ReadonlySet<StateId> = new Set<StateId>(['q2']);

export const FORMAL_LANGUAGE_EXPR = "L = { w ∈ {a, b}* | w starts with 'a' and ends with 'b' }";
export const FORMAL_TUPLE_EXPR = 'M = (Q, Σ, δ, q0, F)';

export const STATE_METADATA: Record<StateId, StateMeta> = {
  q0: {
    id: 'q0',
    label: 'q0',
    role: 'Start',
    description: 'Initial state awaiting the first input symbol.',
    isStart: true,
    isAccepting: false,
    isDead: false,
    position: [-4.5, 0.35, 0],
  },
  q1: {
    id: 'q1',
    label: 'q1',
    role: 'Ends in a',
    description: "Valid prefix starting with 'a'; most recent symbol was 'a'.",
    isStart: false,
    isAccepting: false,
    isDead: false,
    position: [0, 1.55, 0],
  },
  q2: {
    id: 'q2',
    label: 'q2',
    role: 'Accept',
    description: "Accepting state (F): started with 'a' and currently ends in 'b'.",
    isStart: false,
    isAccepting: true,
    isDead: false,
    position: [4.5, 0.35, 0],
  },
  q_dead: {
    id: 'q_dead',
    label: 'q_dead',
    role: 'Trap',
    description: "Irreversible trap state entered when input starts with 'b'.",
    isStart: false,
    isAccepting: false,
    isDead: true,
    position: [0, -1.45, 0],
  },
};

/**
 * Exact 100% deterministic transition table δ: Q × Σ → Q
 */
export const TRANSITION_TABLE: Record<StateId, Record<SymbolChar, StateId>> = {
  q0: { a: 'q1', b: 'q_dead' },
  q1: { a: 'q1', b: 'q2' },
  q2: { a: 'q1', b: 'q2' },
  q_dead: { a: 'q_dead', b: 'q_dead' },
};

/**
 * Visual 3D graph edges (combining q_dead self-loops into a single 'a, b' arch)
 */
export const TRANSITION_EDGES: readonly TransitionEdge[] = [
  { id: 'q0->q1:a', from: 'q0', to: 'q1', symbols: ['a'], label: 'a', isSelfLoop: false },
  { id: 'q0->q_dead:b', from: 'q0', to: 'q_dead', symbols: ['b'], label: 'b', isSelfLoop: false },
  { id: 'q1->q1:a', from: 'q1', to: 'q1', symbols: ['a'], label: 'a', isSelfLoop: true },
  { id: 'q1->q2:b', from: 'q1', to: 'q2', symbols: ['b'], label: 'b', isSelfLoop: false },
  { id: 'q2->q1:a', from: 'q2', to: 'q1', symbols: ['a'], label: 'a', isSelfLoop: false },
  { id: 'q2->q2:b', from: 'q2', to: 'q2', symbols: ['b'], label: 'b', isSelfLoop: true },
  { id: 'q_dead->q_dead:ab', from: 'q_dead', to: 'q_dead', symbols: ['a', 'b'], label: 'a, b', isSelfLoop: true },
] as const;

export function delta(state: StateId, symbol: SymbolChar): StateId {
  return TRANSITION_TABLE[state][symbol];
}

export function getEdgeId(from: StateId, symbol: SymbolChar): string {
  const to = delta(from, symbol);
  const edge = TRANSITION_EDGES.find(
    (e) => e.from === from && e.to === to && e.symbols.includes(symbol)
  );
  return edge ? edge.id : `${from}->${to}:${symbol}`;
}

export function isAcceptingState(state: StateId): boolean {
  return ACCEPTING_STATES.has(state);
}

export function validateInputString(raw: string): {
  valid: boolean;
  cleaned: string;
  error: string | null;
} {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.length > 14) {
    return {
      valid: false,
      cleaned: trimmed,
      error: 'Maximum tape length is 14 symbols for clear 3D framing.',
    };
  }
  if (!/^[ab]*$/.test(trimmed)) {
    return {
      valid: false,
      cleaned: trimmed,
      error: "Input alphabet Σ allows only 'a' and 'b' characters.",
    };
  }
  return { valid: true, cleaned: trimmed, error: null };
}

/**
 * Pronunciation sanitizer for studio TTS.
 * Keeps on-screen notation exact ('q_dead', 'Read a') while ensuring clean studio articulation.
 */
export function sanitizeForSpeech(text: string): string {
  return text
    .replace(/\bq_dead\b/gi, 'q dead')
    .replace(/\bq0\b/g, 'q zero')
    .replace(/\bq1\b/g, 'q one')
    .replace(/\bq2\b/g, 'q two')
    .replace(/\bRead\s+'?a'?\b/gi, 'Reading symbol a')
    .replace(/\bRead\s+'?b'?\b/gi, 'Reading symbol b')
    .replace(/\b"aabb"\b/g, 'a, a, b, b')
    .replace(/\b"abba"\b/g, 'a, b, b, a')
    .replace(/\b"bab"\b/g, 'b, a, b')
    .replace(/δ/g, 'delta')
    .replace(/Σ/g, 'sigma')
    .replace(/ε/g, 'epsilon')
    .replace(/∈/g, 'is in')
    .replace(/∉/g, 'is not in')
    .replace(/→/g, 'to')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function spellStringForSpeech(w: string): string {
  if (!w) return 'the empty string epsilon';
  return w.split('').join(', ');
}

function getVerdictReason(input: string, finalState: StateId): string {
  if (finalState === 'q2') {
    return `Final state q2 ∈ F — "${input}" starts with 'a' and ends with 'b'.`;
  }
  if (input.length === 0) {
    return `Final state q0 ∉ F — empty string ε does not start with 'a' or end with 'b'.`;
  }
  if (finalState === 'q1') {
    return `Final state q1 ∉ F — "${input}" ends with 'a' rather than 'b'.`;
  }
  if (finalState === 'q_dead') {
    return `Final state q_dead ∉ F — "${input}" started with 'b' and remained trapped.`;
  }
  return `Final state ${finalState} ∉ F.`;
}

/**
 * Generates a full deterministic trace for Interactive Viva Sandbox mode.
 */
export function computeDfaTrace(input: string): DfaTraceStep[] {
  const steps: DfaTraceStep[] = [];
  const chars = input.split('') as SymbolChar[];
  let current: StateId = START_STATE;

  const displayWord = input.length > 0 ? `"${input}"` : 'ε (empty)';

  steps.push({
    stepIndex: 0,
    kind: 'start',
    fromState: START_STATE,
    toState: START_STATE,
    symbol: null,
    tapeIndex: -1,
    consumedCount: 0,
    accepted: null,
    verdictReason: null,
    subtitle: `Initialized at start state q0 with input ${displayWord}.`,
    spokenText: sanitizeForSpeech(
      `Initialized at start state q zero, with input string ${spellStringForSpeech(input)}.`
    ),
  });

  chars.forEach((symbol, idx) => {
    const next = delta(current, symbol);
    const isLoop = current === next;
    const subtitle = isLoop
      ? `Read ${symbol} at ${current}: self-loop δ(${current}, ${symbol}) = ${next}.`
      : `Read ${symbol} at ${current}: transition δ(${current}, ${symbol}) = ${next}.`;

    const spokenText = isLoop
      ? sanitizeForSpeech(
          `Reading symbol ${symbol} from ${current}. Self-loop keeps the automaton in ${next}.`
        )
      : sanitizeForSpeech(
          `Reading symbol ${symbol} from ${current}. Transitioning to ${next}.`
        );

    steps.push({
      stepIndex: idx + 1,
      kind: 'transition',
      fromState: current,
      toState: next,
      symbol,
      tapeIndex: idx,
      consumedCount: idx + 1,
      accepted: null,
      verdictReason: null,
      subtitle,
      spokenText,
    });

    current = next;
  });

  const accepted = isAcceptingState(current);
  const verdictReason = getVerdictReason(input, current);

  steps.push({
    stepIndex: chars.length + 1,
    kind: 'verdict',
    fromState: current,
    toState: current,
    symbol: null,
    tapeIndex: chars.length,
    consumedCount: chars.length,
    accepted,
    verdictReason,
    subtitle: accepted
      ? `End of tape ε reached in q2 ∈ F. STRING ACCEPTED.`
      : `End of tape ε reached in ${current} ∉ F. STRING REJECTED.`,
    spokenText: accepted
      ? sanitizeForSpeech(
          `End of tape reached in accepting state q two. String ${spellStringForSpeech(input)} is accepted.`
        )
      : sanitizeForSpeech(
          `End of tape reached in non-accepting state ${current}. String ${spellStringForSpeech(input)} is rejected.`
        ),
  });

  return steps;
}

/**
 * Complete 5-Scene Cinema Presentation Timeline (~85 seconds total)
 * Scene 1: Introduction & Formal Definition
 * Scene 2: Test Case 1 — "aabb" → STRING ACCEPTED
 * Scene 3: Test Case 2 — "abba" → STRING REJECTED (backward transition)
 * Scene 4: Test Case 3 — "bab" → STRING REJECTED (trap state)
 * Scene 5: Summary — Determinism & O(n) single-pass evaluation
 */
export function buildPresentationTimeline(): PresentationCue[] {
  const cues: PresentationCue[] = [
    // ================= SCENE 1: INTRODUCTION =================
    {
      id: 's1-title',
      sceneNumber: 1,
      sceneTitle: 'Scene 1 · Formal Definition',
      sceneType: 'intro',
      testString: '',
      tapeIndex: -1,
      consumedCount: 0,
      activeState: 'q0',
      activeTransition: null,
      verdict: null,
      subtitle:
        "Welcome. This Deterministic Finite Automaton recognizes all strings over {a, b} that start with 'a' and end with 'b'.",
      spokenText:
        'Welcome. This Deterministic Finite Automaton recognizes every string over the alphabet a and b, that starts with a, and ends with b.',
      cameraFocus: 'overview',
      minAnimationMs: 5200,
      overlayCard: 'intro',
      sfx: 'none',
    },
    {
      id: 's1-states-start',
      sceneNumber: 1,
      sceneTitle: 'Scene 1 · State Architecture',
      sceneType: 'intro',
      testString: '',
      tapeIndex: -1,
      consumedCount: 0,
      activeState: 'q0',
      activeTransition: null,
      verdict: null,
      subtitle:
        'Our five-tuple M = (Q, Σ, δ, q0, F) uses four states. Computation always begins at start state q0.',
      spokenText:
        'Our five-tuple M uses exactly four states. Every computation begins at the start state, q zero.',
      cameraFocus: 'q0',
      minAnimationMs: 4400,
      overlayCard: null,
      sfx: 'none',
    },
    {
      id: 's1-states-q1-q2',
      sceneNumber: 1,
      sceneTitle: 'Scene 1 · Valid Prefix & Accepting State',
      sceneType: 'intro',
      testString: '',
      tapeIndex: -1,
      consumedCount: 0,
      activeState: 'q2',
      activeTransition: { from: 'q1', to: 'q2', symbol: 'b', edgeId: 'q1->q2:b' },
      verdict: null,
      subtitle:
        "State q1 tracks valid prefixes ending in 'a'. State q2, marked with a double ring, is our sole accepting state F.",
      spokenText:
        'State q one tracks valid prefixes currently ending in a. State q two, marked with a double ring, is our sole accepting state.',
      cameraFocus: 'q2',
      minAnimationMs: 4800,
      overlayCard: null,
      sfx: 'none',
    },
    {
      id: 's1-states-dead',
      sceneNumber: 1,
      sceneTitle: 'Scene 1 · Trap State',
      sceneType: 'intro',
      testString: '',
      tapeIndex: -1,
      consumedCount: 0,
      activeState: 'q_dead',
      activeTransition: { from: 'q0', to: 'q_dead', symbol: 'b', edgeId: 'q0->q_dead:b' },
      verdict: null,
      subtitle:
        "If an input starts with 'b', the machine enters trap state q_dead and cannot escape on any remaining symbol.",
      spokenText:
        'If an input starts with b, the machine enters trap state q dead, and cannot escape on any remaining symbol.',
      cameraFocus: 'q_dead',
      minAnimationMs: 4500,
      overlayCard: null,
      sfx: 'none',
    },

    // ================= SCENE 2: TEST CASE 1 ("aabb" → ACCEPTED) =================
    {
      id: 's2-setup',
      sceneNumber: 2,
      sceneTitle: 'Scene 2 · Test Case 1: "aabb"',
      sceneType: 'testcase',
      testString: 'aabb',
      tapeIndex: -1,
      consumedCount: 0,
      activeState: 'q0',
      activeTransition: null,
      verdict: null,
      subtitle:
        'Test Case 1: Evaluate input "aabb". The scanner loads onto the tape while the automaton starts at q0.',
      spokenText:
        'Test case one. Let us evaluate the input string a, a, b, b. The scanner loads onto the tape while the automaton begins at q zero.',
      cameraFocus: 'tape',
      minAnimationMs: 3600,
      overlayCard: null,
      sfx: 'none',
    },
    {
      id: 's2-step1',
      sceneNumber: 2,
      sceneTitle: 'Scene 2 · Test Case 1: "aabb"',
      sceneType: 'testcase',
      testString: 'aabb',
      tapeIndex: 0,
      consumedCount: 1,
      activeState: 'q1',
      activeTransition: { from: 'q0', to: 'q1', symbol: 'a', edgeId: 'q0->q1:a' },
      verdict: null,
      subtitle: 'Read a: δ(q0, a) = q1. The required opening symbol is satisfied.',
      spokenText: 'Reading symbol a from q zero. We move to q one, satisfying the opening requirement.',
      cameraFocus: 'transition',
      minAnimationMs: 2600,
      overlayCard: null,
      sfx: 'tick',
    },
    {
      id: 's2-step2',
      sceneNumber: 2,
      sceneTitle: 'Scene 2 · Test Case 1: "aabb"',
      sceneType: 'testcase',
      testString: 'aabb',
      tapeIndex: 1,
      consumedCount: 2,
      activeState: 'q1',
      activeTransition: { from: 'q1', to: 'q1', symbol: 'a', edgeId: 'q1->q1:a' },
      verdict: null,
      subtitle: 'Read a: δ(q1, a) = q1. The self-loop holds state q1 while consecutive a symbols arrive.',
      spokenText: 'Reading symbol a again. The self-loop keeps us in state q one.',
      cameraFocus: 'q1',
      minAnimationMs: 2600,
      overlayCard: null,
      sfx: 'tick',
    },
    {
      id: 's2-step3',
      sceneNumber: 2,
      sceneTitle: 'Scene 2 · Test Case 1: "aabb"',
      sceneType: 'testcase',
      testString: 'aabb',
      tapeIndex: 2,
      consumedCount: 3,
      activeState: 'q2',
      activeTransition: { from: 'q1', to: 'q2', symbol: 'b', edgeId: 'q1->q2:b' },
      verdict: null,
      subtitle: 'Read b: δ(q1, b) = q2. The automaton advances into accepting state q2.',
      spokenText: 'Reading symbol b from q one. The automaton advances into accepting state q two.',
      cameraFocus: 'transition',
      minAnimationMs: 2600,
      overlayCard: null,
      sfx: 'tick',
    },
    {
      id: 's2-step4',
      sceneNumber: 2,
      sceneTitle: 'Scene 2 · Test Case 1: "aabb"',
      sceneType: 'testcase',
      testString: 'aabb',
      tapeIndex: 3,
      consumedCount: 4,
      activeState: 'q2',
      activeTransition: { from: 'q2', to: 'q2', symbol: 'b', edgeId: 'q2->q2:b' },
      verdict: null,
      subtitle: 'Read b: δ(q2, b) = q2. Another trailing b loops cleanly inside accepting state q2.',
      spokenText: 'Reading the final symbol b. The self-loop preserves accepting state q two.',
      cameraFocus: 'q2',
      minAnimationMs: 2600,
      overlayCard: null,
      sfx: 'tick',
    },
    {
      id: 's2-verdict',
      sceneNumber: 2,
      sceneTitle: 'Scene 2 · Verdict: "aabb"',
      sceneType: 'testcase',
      testString: 'aabb',
      tapeIndex: 4,
      consumedCount: 4,
      activeState: 'q2',
      activeTransition: null,
      verdict: {
        accepted: true,
        finalState: 'q2',
        reason: `Final state q2 ∈ F — "aabb" starts with 'a' and ends with 'b'.`,
      },
      subtitle: 'End of tape ε reached in q2 ∈ F. Verdict: STRING ACCEPTED.',
      spokenText:
        'End of tape reached in q two, which belongs to F. Therefore, the string a, a, b, b is accepted.',
      cameraFocus: 'overview',
      minAnimationMs: 3600,
      overlayCard: null,
      sfx: 'accept',
    },

    // ================= SCENE 3: TEST CASE 2 ("abba" → REJECTED) =================
    {
      id: 's3-setup',
      sceneNumber: 3,
      sceneTitle: 'Scene 3 · Test Case 2: "abba"',
      sceneType: 'testcase',
      testString: 'abba',
      tapeIndex: -1,
      consumedCount: 0,
      activeState: 'q0',
      activeTransition: null,
      verdict: null,
      subtitle:
        'Test Case 2: Evaluate input "abba". Watch how a final symbol can pull the machine back out of q2.',
      spokenText:
        'Test case two. Let us evaluate a, b, b, a. Watch how the final symbol pulls the machine back out of q two.',
      cameraFocus: 'tape',
      minAnimationMs: 3600,
      overlayCard: null,
      sfx: 'none',
    },
    {
      id: 's3-step1',
      sceneNumber: 3,
      sceneTitle: 'Scene 3 · Test Case 2: "abba"',
      sceneType: 'testcase',
      testString: 'abba',
      tapeIndex: 0,
      consumedCount: 1,
      activeState: 'q1',
      activeTransition: { from: 'q0', to: 'q1', symbol: 'a', edgeId: 'q0->q1:a' },
      verdict: null,
      subtitle: 'Read a: δ(q0, a) = q1. Valid opening symbol detected.',
      spokenText: 'Reading symbol a from q zero transitions to q one.',
      cameraFocus: 'transition',
      minAnimationMs: 2400,
      overlayCard: null,
      sfx: 'tick',
    },
    {
      id: 's3-step2',
      sceneNumber: 3,
      sceneTitle: 'Scene 3 · Test Case 2: "abba"',
      sceneType: 'testcase',
      testString: 'abba',
      tapeIndex: 1,
      consumedCount: 2,
      activeState: 'q2',
      activeTransition: { from: 'q1', to: 'q2', symbol: 'b', edgeId: 'q1->q2:b' },
      verdict: null,
      subtitle: 'Read b: δ(q1, b) = q2. The prefix "ab" momentarily reaches accepting state q2.',
      spokenText: 'Reading symbol b moves from q one into accepting state q two.',
      cameraFocus: 'transition',
      minAnimationMs: 2400,
      overlayCard: null,
      sfx: 'tick',
    },
    {
      id: 's3-step3',
      sceneNumber: 3,
      sceneTitle: 'Scene 3 · Test Case 2: "abba"',
      sceneType: 'testcase',
      testString: 'abba',
      tapeIndex: 2,
      consumedCount: 3,
      activeState: 'q2',
      activeTransition: { from: 'q2', to: 'q2', symbol: 'b', edgeId: 'q2->q2:b' },
      verdict: null,
      subtitle: 'Read b: δ(q2, b) = q2. The automaton stays in q2 for prefix "abb".',
      spokenText: 'Reading symbol b keeps the automaton in q two.',
      cameraFocus: 'q2',
      minAnimationMs: 2400,
      overlayCard: null,
      sfx: 'tick',
    },
    {
      id: 's3-step4',
      sceneNumber: 3,
      sceneTitle: 'Scene 3 · Test Case 2: "abba"',
      sceneType: 'testcase',
      testString: 'abba',
      tapeIndex: 3,
      consumedCount: 4,
      activeState: 'q1',
      activeTransition: { from: 'q2', to: 'q1', symbol: 'a', edgeId: 'q2->q1:a' },
      verdict: null,
      subtitle:
        'Read a: δ(q2, a) = q1. The trailing a fires the backward transition out of the accepting state.',
      spokenText:
        'Reading the final symbol a triggers the backward transition from q two back to q one.',
      cameraFocus: 'transition',
      minAnimationMs: 2800,
      overlayCard: null,
      sfx: 'tick',
    },
    {
      id: 's3-verdict',
      sceneNumber: 3,
      sceneTitle: 'Scene 3 · Verdict: "abba"',
      sceneType: 'testcase',
      testString: 'abba',
      tapeIndex: 4,
      consumedCount: 4,
      activeState: 'q1',
      activeTransition: null,
      verdict: {
        accepted: false,
        finalState: 'q1',
        reason: `Final state q1 ∉ F — "abba" ends with 'a' instead of 'b'.`,
      },
      subtitle: 'End of tape ε reached in non-accepting state q1 ∉ F. Verdict: STRING REJECTED.',
      spokenText:
        'Input terminates in q one, which is not an accepting state. Therefore, a, b, b, a is rejected.',
      cameraFocus: 'overview',
      minAnimationMs: 3600,
      overlayCard: null,
      sfx: 'reject',
    },

    // ================= SCENE 4: TEST CASE 3 ("bab" → REJECTED / TRAP) =================
    {
      id: 's4-setup',
      sceneNumber: 4,
      sceneTitle: 'Scene 4 · Test Case 3: "bab"',
      sceneType: 'testcase',
      testString: 'bab',
      tapeIndex: -1,
      consumedCount: 0,
      activeState: 'q0',
      activeTransition: null,
      verdict: null,
      subtitle:
        'Test Case 3: Evaluate input "bab". Even though it ends in b, its opening symbol violates the language rule.',
      spokenText:
        'Test case three. Consider the string b, a, b. Although it ends in b, its opening symbol violates the language rule.',
      cameraFocus: 'tape',
      minAnimationMs: 3600,
      overlayCard: null,
      sfx: 'none',
    },
    {
      id: 's4-step1',
      sceneNumber: 4,
      sceneTitle: 'Scene 4 · Test Case 3: "bab"',
      sceneType: 'testcase',
      testString: 'bab',
      tapeIndex: 0,
      consumedCount: 1,
      activeState: 'q_dead',
      activeTransition: { from: 'q0', to: 'q_dead', symbol: 'b', edgeId: 'q0->q_dead:b' },
      verdict: null,
      subtitle: 'Read b: δ(q0, b) = q_dead. Starting with b sends the automaton immediately into the trap state.',
      spokenText:
        'Reading symbol b from q zero sends the automaton straight into trap state q dead.',
      cameraFocus: 'transition',
      minAnimationMs: 2800,
      overlayCard: null,
      sfx: 'tick',
    },
    {
      id: 's4-step2',
      sceneNumber: 4,
      sceneTitle: 'Scene 4 · Test Case 3: "bab"',
      sceneType: 'testcase',
      testString: 'bab',
      tapeIndex: 1,
      consumedCount: 2,
      activeState: 'q_dead',
      activeTransition: { from: 'q_dead', to: 'q_dead', symbol: 'a', edgeId: 'q_dead->q_dead:ab' },
      verdict: null,
      subtitle: 'Read a: δ(q_dead, a) = q_dead. The trap self-loop absorbs symbol a.',
      spokenText: 'Reading symbol a loops back into q dead.',
      cameraFocus: 'q_dead',
      minAnimationMs: 2200,
      overlayCard: null,
      sfx: 'tick',
    },
    {
      id: 's4-step3',
      sceneNumber: 4,
      sceneTitle: 'Scene 4 · Test Case 3: "bab"',
      sceneType: 'testcase',
      testString: 'bab',
      tapeIndex: 2,
      consumedCount: 3,
      activeState: 'q_dead',
      activeTransition: { from: 'q_dead', to: 'q_dead', symbol: 'b', edgeId: 'q_dead->q_dead:ab' },
      verdict: null,
      subtitle: 'Read b: δ(q_dead, b) = q_dead. Symbol b is also trapped permanently.',
      spokenText: 'Reading symbol b also loops permanently inside q dead.',
      cameraFocus: 'q_dead',
      minAnimationMs: 2400,
      overlayCard: null,
      sfx: 'tick',
    },
    {
      id: 's4-verdict',
      sceneNumber: 4,
      sceneTitle: 'Scene 4 · Verdict: "bab"',
      sceneType: 'testcase',
      testString: 'bab',
      tapeIndex: 3,
      consumedCount: 3,
      activeState: 'q_dead',
      activeTransition: null,
      verdict: {
        accepted: false,
        finalState: 'q_dead',
        reason: `Final state q_dead ∉ F — "bab" began with 'b' and remained trapped.`,
      },
      subtitle: 'End of tape ε reached in q_dead ∉ F. Verdict: STRING REJECTED.',
      spokenText:
        'The tape ends in trap state q dead, which is not in F. Thus, b, a, b is rejected.',
      cameraFocus: 'overview',
      minAnimationMs: 3600,
      overlayCard: null,
      sfx: 'reject',
    },

    // ================= SCENE 5: SUMMARY =================
    {
      id: 's5-summary',
      sceneNumber: 5,
      sceneTitle: 'Scene 5 · Determinism & Complexity',
      sceneType: 'summary',
      testString: '',
      tapeIndex: -1,
      consumedCount: 0,
      activeState: 'q2',
      activeTransition: null,
      verdict: null,
      subtitle:
        'Summary: Every state-symbol pair defines exactly one next state, guaranteeing O(n) single-pass recognition with constant memory.',
      spokenText:
        'In summary, because every state and input symbol defines exactly one transition, this Deterministic Finite Automaton decides language membership in linear O of n time, with constant memory, and zero backtracking.',
      cameraFocus: 'overview',
      minAnimationMs: 6500,
      overlayCard: 'summary',
      sfx: 'none',
    },
  ];

  return cues;
}
