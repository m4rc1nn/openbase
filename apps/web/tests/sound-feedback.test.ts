import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  playPackingConfirmSound,
  playPackingErrorSound,
  resetAudioContextForTests,
} from "@/features/packing/sound-feedback";

describe("Packing Station acoustic feedback", () => {
  beforeEach(() => {
    resetAudioContextForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    Reflect.deleteProperty(window, "AudioContext");
  });

  it("does not play audio when soundEnabled is false", () => {
    const ctor = vi.fn();
    Object.defineProperty(window, "AudioContext", {
      configurable: true,
      writable: true,
      value: ctor,
    });

    expect(playPackingConfirmSound(false)).toBe(false);
    expect(playPackingErrorSound(false)).toBe(false);
    expect(ctor).not.toHaveBeenCalled();
  });

  it("plays confirm and error tones when AudioContext is available", () => {
    const start = vi.fn();
    const stop = vi.fn();
    const connect = vi.fn();

    class MockAudioContext {
      state = "running";
      currentTime = 0;
      destination = {};
      resume = vi.fn().mockResolvedValue(undefined);
      createOscillator() {
        return {
          type: "sine",
          frequency: {
            setValueAtTime: vi.fn(),
            linearRampToValueAtTime: vi.fn(),
          },
          connect,
          start,
          stop,
        };
      }
      createGain() {
        return {
          gain: {
            setValueAtTime: vi.fn(),
            exponentialRampToValueAtTime: vi.fn(),
          },
          connect,
        };
      }
    }

    Object.defineProperty(window, "AudioContext", {
      configurable: true,
      writable: true,
      value: MockAudioContext,
    });

    expect(playPackingConfirmSound(true)).toBe(true);
    expect(playPackingErrorSound(true)).toBe(true);
    expect(start).toHaveBeenCalledTimes(2);
    expect(stop).toHaveBeenCalledTimes(2);
  });

  it("handles missing or failing AudioContext gracefully without throwing", () => {
    expect(playPackingConfirmSound(true)).toBe(false);

    function BrokenAudioContext() {
      throw new Error("AudioContext blocked by autoplay policy");
    }

    Object.defineProperty(window, "AudioContext", {
      configurable: true,
      writable: true,
      value: BrokenAudioContext,
    });

    expect(() => playPackingConfirmSound(true)).not.toThrow();
    expect(playPackingConfirmSound(true)).toBe(false);
    expect(() => playPackingErrorSound(true)).not.toThrow();
    expect(playPackingErrorSound(true)).toBe(false);
  });
});
