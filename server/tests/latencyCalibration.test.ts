import { describe, expect, it } from 'vitest';
import {
  calibrateClockOffset,
  computeDeliveryLatencyStats,
  evaluateBenchmarkVerdict,
  type ClockSample,
} from '../src/scripts/latencyCalibration';

function makeSample(
  phase: 'pre' | 'mid' | 'post',
  clientSendMs: number,
  uplinkMs: number,
  downlinkMs: number,
  trueOffsetMs: number,
): ClockSample {
  const serverTimeMs = Math.round(clientSendMs + uplinkMs + trueOffsetMs);
  const clientReceiveMs = clientSendMs + uplinkMs + downlinkMs;
  return { phase, clientSendMs, clientReceiveMs, serverTimeMs };
}

describe('latencyCalibration', () => {
  it('bounds a positive clock offset accurately without assuming symmetric RTT', () => {
    const trueOffset = 1250; // server is 1250ms ahead of client
    const samples: ClockSample[] = [
      // Heavily asymmetric: uplink 180ms, downlink 20ms
      makeSample('pre', 1_000_000, 180, 20, trueOffset),
      makeSample('pre', 1_000_500, 20, 180, trueOffset),
      makeSample('mid', 1_010_000, 90, 90, trueOffset),
      makeSample('post', 1_020_000, 160, 40, trueOffset),
    ];

    const cal = calibrateClockOffset(samples);
    expect(cal.valid).toBe(true);
    expect(cal.offsetLowerMs).toBeLessThanOrEqual(trueOffset);
    expect(cal.offsetUpperMs).toBeGreaterThanOrEqual(trueOffset);
    expect(cal.uncertaintyMs).toBeLessThanOrEqual(60);
  });

  it('bounds a negative clock offset accurately', () => {
    const trueOffset = -840; // server is 840ms behind client
    const samples: ClockSample[] = [
      makeSample('pre', 2_000_000, 40, 60, trueOffset),
      makeSample('mid', 2_010_000, 50, 50, trueOffset),
      makeSample('post', 2_020_000, 60, 40, trueOffset),
    ];

    const cal = calibrateClockOffset(samples);
    expect(cal.valid).toBe(true);
    expect(cal.offsetLowerMs).toBeLessThanOrEqual(trueOffset);
    expect(cal.offsetUpperMs).toBeGreaterThanOrEqual(trueOffset);
  });

  it('detects inconsistent calibration intersection after a sudden clock jump', () => {
    const samples: ClockSample[] = [
      makeSample('pre', 1_000_000, 20, 20, 100),
      makeSample('post', 1_010_000, 20, 20, 900), // 800ms jump
    ];

    const cal = calibrateClockOffset(samples);
    expect(cal.valid).toBe(false);
    expect(cal.reason).toMatch(/inconsistent calibration intersection/i);
  });

  it('detects excessive clock drift across benchmark phases', () => {
    const samples: ClockSample[] = [
      makeSample('pre', 1_000_000, 20, 20, 100),
      makeSample('post', 1_010_000, 20, 20, 450),
    ];

    const cal = calibrateClockOffset(samples, { maxDriftMs: 200 });
    expect(cal.valid).toBe(false);
  });

  it('rejects negative-RTT and invalid serverTimeMs samples safely', () => {
    const cal = calibrateClockOffset([
      { phase: 'pre', clientSendMs: 5000, clientReceiveMs: 4990, serverTimeMs: 5100 },
      { phase: 'pre', clientSendMs: 5000, clientReceiveMs: 5050, serverTimeMs: -1 },
      makeSample('pre', 6000, 25, 25, 100),
    ]);

    expect(cal.valid).toBe(true);
    expect(cal.rejectedSamples).toHaveLength(2);
    expect(cal.acceptedSamples).toHaveLength(1);
  });

  it('returns PASS when all messages are reliable and conservative upper bounds are <= 1000ms', () => {
    const trueOffset = 1000;
    const cal = calibrateClockOffset([
      makeSample('pre', 100_000, 30, 30, trueOffset),
      makeSample('post', 120_000, 30, 30, trueOffset),
    ]);
    const stats = computeDeliveryLatencyStats(
      [
        { publishedAtMs: 105_000, clientReceiveMs: 104_180 }, // true latency 180ms
        { publishedAtMs: 107_000, clientReceiveMs: 106_320 }, // true latency 320ms
      ],
      cal,
      1000,
    );

    const verdict = evaluateBenchmarkVerdict({
      calibration: cal,
      expectedMessages: 2,
      receivedMessages: 2,
      missingMessages: 0,
      duplicateMessages: 0,
      outOfOrderMessages: 0,
      replayPassed: true,
      latencyStats: stats,
      thresholdMs: 1000,
    });
    expect(verdict.verdict).toBe('PASS');
  });

  it('returns FAIL when a delivery demonstrably exceeds 1000ms even at optimistic lower bound', () => {
    const trueOffset = 0;
    const cal = calibrateClockOffset([
      makeSample('pre', 100_000, 20, 20, trueOffset),
      makeSample('post', 120_000, 20, 20, trueOffset),
    ]);
    const stats = computeDeliveryLatencyStats(
      [{ publishedAtMs: 105_000, clientReceiveMs: 106_250 }],
      cal,
      1000,
    );

    const verdict = evaluateBenchmarkVerdict({
      calibration: cal,
      expectedMessages: 1,
      receivedMessages: 1,
      missingMessages: 0,
      duplicateMessages: 0,
      outOfOrderMessages: 0,
      replayPassed: true,
      latencyStats: stats,
      thresholdMs: 1000,
    });
    expect(verdict.verdict).toBe('FAIL');
  });

  it('returns INCONCLUSIVE when uncertainty straddles 1000ms threshold', () => {
    const cal = calibrateClockOffset(
      [
        { phase: 'pre', clientSendMs: 100_000, clientReceiveMs: 100_400, serverTimeMs: 100_200 },
        { phase: 'post', clientSendMs: 120_000, clientReceiveMs: 120_400, serverTimeMs: 120_200 },
      ],
      { maxUncertaintyMs: 600 },
    );
    const stats = computeDeliveryLatencyStats(
      [{ publishedAtMs: 105_000, clientReceiveMs: 105_950 }],
      cal,
      1000,
    );

    const verdict = evaluateBenchmarkVerdict({
      calibration: cal,
      expectedMessages: 1,
      receivedMessages: 1,
      missingMessages: 0,
      duplicateMessages: 0,
      outOfOrderMessages: 0,
      replayPassed: true,
      latencyStats: stats,
      thresholdMs: 1000,
    });
    expect(verdict.verdict).toBe('INCONCLUSIVE');
  });
});
