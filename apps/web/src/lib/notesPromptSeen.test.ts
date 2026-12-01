import { beforeEach, describe, expect, it } from 'vitest';
import { dismissedNotesPrompts, dismissNotesPrompt } from './notesPromptSeen';

describe('notes banner dismissal', () => {
  beforeEach(() => localStorage.clear());

  it('remembers a month once', () => {
    dismissNotesPrompt('2026-12');
    dismissNotesPrompt('2026-12');
    expect(dismissedNotesPrompts()).toEqual(['2026-12']);
  });

  it('survives unreadable storage', () => {
    localStorage.setItem('rise.dismissedNotesPrompt', '{oops');
    expect(dismissedNotesPrompts()).toEqual([]);
  });
});
