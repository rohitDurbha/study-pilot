import type { FocusDecision, SuggestionReply } from './state-machine';

export interface PromptButton {
  label: string;
  action: string;
  content_type?: string;
}

export interface FocusPrompt {
  message: string;
  buttons: PromptButton[];
}

const SWITCH_LABELS: Record<string, string> = {
  flipcard: 'flashcards',
  quiz: 'a quick quiz',
  mindmap: 'a mind map',
  'mini-game': 'a game',
  text: 'reading',
};

/**
 * The card for a focus decision. Switch cards normally come from the backend,
 * which words them for the section, so this one is only used when that call
 * fails.
 */
export function focusPrompt(decision: FocusDecision): FocusPrompt {
  switch (decision.kind) {
    case 'check_in':
      return {
        message: 'Looks like you might be away from the screen. Still studying?',
        buttons: [
          { label: "I'm here", action: 'focus_here' },
          { label: 'Take a break', action: 'take_break' },
        ],
      };
    case 'break': {
      const message =
        decision.reason === 'long_session'
          ? `You have studied for ${decision.studiedMin} minutes. A five minute break helps the next stretch stick.`
          : decision.reason === 'break_helped'
            ? 'Short breaks have brought your focus back better than switching tools. Take five?'
            : 'Focus has dropped a long way. A short break may help more than another switch.';
      return {
        message,
        buttons: [
          { label: 'Take a break', action: 'take_break' },
          { label: 'Keep going', action: 'dismiss' },
        ],
      };
    }
    case 'switch': {
      const label = SWITCH_LABELS[decision.contentType] ?? 'something different';
      return {
        message: `Focus is slipping. Want to try ${label} for a bit?`,
        buttons: [
          { label: `Try ${label}`, action: 'switch_content', content_type: decision.contentType },
          { label: 'Keep going', action: 'dismiss' },
        ],
      };
    }
  }
}

/** How a click on an agent card answers an open focus suggestion. */
export function replyForAction(action: string): SuggestionReply {
  if (action === 'switch_content' || action === 'take_break') return 'accepted';
  if (action === 'dismiss') return 'dismissed';
  return 'neutral';
}
