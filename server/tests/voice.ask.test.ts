import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  formatTextForSpeech,
  getSpeechRecognitionConstructor,
  isSpeechSynthesisSupported,
  mapSpeechErrorToMessage,
  shouldShowOfflineOverUnavailable,
} from '../../client/src/utils/voiceSpeech';

describe('Phase 11D — Voice Ask the Match & Offline Current Over', () => {
  it('detects standard SpeechRecognition, webkitSpeechRecognition, and unsupported browsers', () => {
    class MockStd {}
    class MockWebkit {}

    expect(getSpeechRecognitionConstructor({ SpeechRecognition: MockStd })).toBe(MockStd);
    expect(getSpeechRecognitionConstructor({ webkitSpeechRecognition: MockWebkit })).toBe(
      MockWebkit,
    );
    expect(getSpeechRecognitionConstructor({})).toBeNull();
    expect(getSpeechRecognitionConstructor(undefined)).toBeNull();
  });

  it('detects speechSynthesis support safely', () => {
    class MockUtterance {}
    expect(
      isSpeechSynthesisSupported({
        speechSynthesis: { speak: () => undefined, cancel: () => undefined },
        SpeechSynthesisUtterance: MockUtterance,
      }),
    ).toBe(true);
    expect(isSpeechSynthesisSupported({ speechSynthesis: null })).toBe(false);
    expect(isSpeechSynthesisSupported({})).toBe(false);
  });

  it('improves cricket score pronunciation without modifying facts', () => {
    expect(formatTextForSpeech('Chennai Strikers are 142/4 in 15.4 overs.')).toBe(
      'Chennai Strikers are 142 for 4 in 15 point 4 overs.',
    );
    expect(formatTextForSpeech('CRR is 9.06, RRR is 10.50, out LBW.')).toBe(
      'current run rate is 9.06, required run rate is 10.50, out L B W.',
    );
  });

  it('maps speech recognition errors to helpful accessible guidance', () => {
    expect(mapSpeechErrorToMessage('aborted')).toBeNull();
    expect(mapSpeechErrorToMessage('not-allowed')).toContain('permission');
    expect(mapSpeechErrorToMessage('service-not-allowed')).toContain('permission');
    expect(mapSpeechErrorToMessage('no-speech')).toContain('No speech');
    expect(mapSpeechErrorToMessage('audio-capture')).toContain('No microphone');
    expect(mapSpeechErrorToMessage('network')).toContain('internet');
    expect(mapSpeechErrorToMessage('unknown-code')).toContain('type your question');
  });

  it('shows honest offline-unavailable message for CurrentOver only when mid-innings and offline with no balls', () => {
    // Offline mid-innings (11.5 overs = 71 legal balls) with 0 balls loaded -> show honest offline message.
    expect(shouldShowOfflineOverUnavailable(true, 0, 71)).toBe(true);
    // Offline at very start of innings (0 balls bowled) -> normal waiting state.
    expect(shouldShowOfflineOverUnavailable(true, 0, 0)).toBe(false);
    // Offline with cached balls present -> show the cached balls.
    expect(shouldShowOfflineOverUnavailable(true, 3, 71)).toBe(false);
    // Online with 0 balls -> normal waiting state.
    expect(shouldShowOfflineOverUnavailable(false, 0, 71)).toBe(false);
  });

  it('keeps voice/Ask responses strictly excluded from service worker caching', () => {
    const swSource = fs.readFileSync(
      path.resolve(__dirname, '../../client/public/sw.js'),
      'utf8',
    );
    expect(swSource).toContain('ask');
    expect(swSource).toContain("if (request.method !== 'GET') return;");
  });
});
