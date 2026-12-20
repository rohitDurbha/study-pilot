export {
  AdaptiveStateMachine,
  SWITCH_MEMORY_KEY,
  expectedGain,
  parseMemory,
  readMemory,
} from './state-machine';
export type { DecisionReason, FocusDecision, FocusInput, SuggestionReply } from './state-machine';
export type {
  EffectivenessMemory,
  LearningState,
  StateMachineConfig,
  SwitchStats,
  TransitionRecord,
} from './types';
export {
  CONTENT_TYPE_TO_STATE,
  DEFAULT_STATE_MACHINE_CONFIG,
  STATE_TO_CONTENT_TYPE,
  SWITCH_ORDER,
} from './types';
