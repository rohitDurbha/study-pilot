export type LearningState =
  | 'READING'     // Text-based content
  | 'VISUAL'      // Mind maps, diagrams
  | 'RECALL'      // Flashcards
  | 'TESTING'     // Quizzes
  | 'GAME'        // Mini-games
  | 'BREAK';      // A break away from the material

// Maps learning states to content types used by the frontend
export const STATE_TO_CONTENT_TYPE: Record<LearningState, string> = {
  READING: 'text',
  VISUAL: 'mindmap',
  RECALL: 'flipcard',
  TESTING: 'quiz',
  GAME: 'mini-game',
  BREAK: 'break',
};

export const CONTENT_TYPE_TO_STATE: Record<string, LearningState> = {
  text: 'READING',
  mindmap: 'VISUAL',
  flipcard: 'RECALL',
  quiz: 'TESTING',
  'mini-game': 'GAME',
  react: 'GAME',
  break: 'BREAK',
};

/** The states a focus drop can switch to, in the order they are tried when nothing is known yet. */
export const SWITCH_ORDER: LearningState[] = ['VISUAL', 'RECALL', 'TESTING', 'GAME', 'READING'];

export interface TransitionRecord {
  fromState: LearningState;
  toState: LearningState;
  focusBefore: number; // avg focus in the 30s before the switch
  focusAfter: number;  // avg focus in the 30s after it
  delta: number;       // focusAfter - focusBefore
  timestamp: number;
}

/** What one kind of switch has done for this student so far. */
export interface SwitchStats {
  tries: number;
  totalDelta: number;
}

export type EffectivenessMemory = Partial<Record<LearningState, SwitchStats>>;

export interface StateMachineConfig {
  // Minimum time (ms) in a study tool before a switch is suggested
  minDwellTimeMs: number;

  // Quiet time (ms) after any suggestion before the next one
  suggestionCooldownMs: number;

  // Quiet time (ms) after the first dismissed suggestion. It doubles with
  // every dismissal in a row, up to maxDismissBackoffMs.
  dismissBackoffMs: number;
  maxDismissBackoffMs: number;

  // Max suggestions in any 30 minutes
  maxSuggestionsPerWindow: number;

  // Focus thresholds
  lowFocusThreshold: number;      // Below this for sustainedDuration = suggest a switch
  sustainedLowDurationMs: number; // How long focus must be low to trigger

  // Break suggestion
  breakSuggestAfterMs: number;    // Suggest a break after this much continuous study
  veryLowFocusThreshold: number;  // Below this, a break rather than a switch
  veryLowMinStudyMs: number;      // ...once the study block has run this long

  // Effectiveness memory
  measureAfterMs: number;         // Focus is compared this long after a switch
  acceptWindowMs: number;         // A switch this soon after a suggestion counts as following it
  pendingExpiryMs: number;        // An unanswered suggestion stops blocking after this
}

export const DEFAULT_STATE_MACHINE_CONFIG: StateMachineConfig = {
  minDwellTimeMs: 30_000,
  suggestionCooldownMs: 90_000,
  dismissBackoffMs: 2 * 60_000,
  maxDismissBackoffMs: 16 * 60_000,
  maxSuggestionsPerWindow: 4,
  lowFocusThreshold: 35,
  sustainedLowDurationMs: 10_000,
  breakSuggestAfterMs: 25 * 60_000,
  veryLowFocusThreshold: 10,
  veryLowMinStudyMs: 5 * 60_000,
  measureAfterMs: 30_000,
  acceptWindowMs: 60_000,
  pendingExpiryMs: 2 * 60_000,
};
