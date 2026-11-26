declare global {
  interface Window {
    readonly webkitAudioContext?: typeof AudioContext;
  }
}

let sharedAudioContext: AudioContext | null = null;

function resolveAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === "undefined") {
    return null;
  }
  if (typeof window.AudioContext === "function") {
    return window.AudioContext;
  }
  return typeof window.webkitAudioContext === "function"
    ? window.webkitAudioContext
    : null;
}

function getOrCreateAudioContext(): AudioContext | null {
  const AudioCtx = resolveAudioContextConstructor();
  if (!AudioCtx) {
    return null;
  }
  if (!sharedAudioContext || sharedAudioContext.state === "closed") {
    sharedAudioContext = new AudioCtx();
  }
  if (sharedAudioContext.state === "suspended") {
    void sharedAudioContext.resume().catch(() => undefined);
  }
  return sharedAudioContext;
}

function playTone(options: {
  readonly frequencyHz: number;
  readonly endFrequencyHz?: number;
  readonly durationSec: number;
  readonly type: OscillatorType;
  readonly gainPeak: number;
}): boolean {
  try {
    const ctx = getOrCreateAudioContext();
    if (!ctx) {
      return false;
    }

    const now = ctx.currentTime;
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();

    oscillator.type = options.type;
    oscillator.frequency.setValueAtTime(options.frequencyHz, now);
    if (options.endFrequencyHz !== undefined) {
      oscillator.frequency.linearRampToValueAtTime(
        options.endFrequencyHz,
        now + options.durationSec,
      );
    }

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(options.gainPeak, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + options.durationSec);

    oscillator.connect(gain);
    gain.connect(ctx.destination);

    oscillator.start(now);
    oscillator.stop(now + options.durationSec);
    return true;
  } catch {
    return false;
  }
}

export function playPackingConfirmSound(enabled: boolean): boolean {
  if (!enabled) {
    return false;
  }
  return playTone({
    frequencyHz: 880,
    endFrequencyHz: 1174.66,
    durationSec: 0.14,
    type: "sine",
    gainPeak: 0.12,
  });
}

export function playPackingErrorSound(enabled: boolean): boolean {
  if (!enabled) {
    return false;
  }
  return playTone({
    frequencyHz: 220,
    endFrequencyHz: 165,
    durationSec: 0.24,
    type: "sawtooth",
    gainPeak: 0.14,
  });
}

export function resetAudioContextForTests(): void {
  sharedAudioContext = null;
}
