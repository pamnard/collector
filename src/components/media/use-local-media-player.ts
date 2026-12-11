import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { errorMessage } from "../../services/runtime-error";

export const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
export type PlaybackRate = (typeof PLAYBACK_RATES)[number];

export type LocalMediaPlayerApi = {
  containerRef: RefObject<HTMLDivElement | null>;
  playing: boolean;
  muted: boolean;
  volume: number;
  currentTime: number;
  duration: number;
  rate: PlaybackRate;
  waiting: boolean;
  isFullscreen: boolean;
  controlsVisible: boolean;
  togglePlay: () => void;
  seekTo: (seconds: number) => void;
  skipBy: (delta: number) => void;
  setVolume: (volume: number) => void;
  toggleMute: () => void;
  setRate: (rate: PlaybackRate) => void;
  toggleFullscreen: () => void;
  revealControls: () => void;
  setMediaElement: (el: HTMLMediaElement | null) => void;
};

export function formatMediaTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return "0:00";
  }
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** True when `media.play()` was superseded (remount / second play) — not a real failure. */
export function isPlayAbortError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  if (error.name === "AbortError") {
    return true;
  }
  return /operation was aborted|play\(\) request was interrupted|media was removed/i.test(
    error.message,
  );
}

/**
 * Shared playback state for overlay and inline vault media (no native controls).
 */
export function useLocalMediaPlayer(options: {
  autoPlay?: boolean;
  onError?: (message: string) => void;
  onPlaying?: () => void;
}): LocalMediaPlayerApi {
  const mediaRef = useRef<HTMLMediaElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const onErrorRef = useRef(options.onError);
  onErrorRef.current = options.onError;
  const onPlayingRef = useRef(options.onPlaying);
  onPlayingRef.current = options.onPlaying;
  const autoPlay = options.autoPlay === true;
  const autoPlayStartedForRef = useRef<HTMLMediaElement | null>(null);
  const [mediaEpoch, setMediaEpoch] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolumeState] = useState(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [rate, setRateState] = useState<PlaybackRate>(1);
  const [waiting, setWaiting] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const revealControls = useCallback(() => {
    setControlsVisible((visible) => (visible ? visible : true));
    clearHideTimer();
    hideTimerRef.current = window.setTimeout(() => {
      if (mediaRef.current && !mediaRef.current.paused) {
        setControlsVisible(false);
      }
    }, 2500);
  }, [clearHideTimer]);

  const reportError = useCallback((message: string) => {
    setWaiting(false);
    setPlaying(false);
    onErrorRef.current?.(message);
  }, []);

  const playMedia = useCallback(
    (el: HTMLMediaElement) => {
      void el.play().catch((error: unknown) => {
        if (isPlayAbortError(error)) {
          return;
        }
        reportError(errorMessage(error));
      });
    },
    [reportError],
  );

  const togglePlay = useCallback(() => {
    const el = mediaRef.current;
    if (!el) {
      return;
    }
    if (el.paused) {
      playMedia(el);
    } else {
      el.pause();
    }
    revealControls();
  }, [playMedia, revealControls]);

  const seekTo = useCallback(
    (seconds: number) => {
      const el = mediaRef.current;
      if (!el || !Number.isFinite(seconds)) {
        return;
      }
      const max = Number.isFinite(el.duration) ? el.duration : seconds;
      el.currentTime = Math.min(Math.max(0, seconds), max);
      setCurrentTime(el.currentTime);
      revealControls();
    },
    [revealControls],
  );

  const skipBy = useCallback(
    (delta: number) => {
      const el = mediaRef.current;
      if (!el) {
        return;
      }
      seekTo(el.currentTime + delta);
    },
    [seekTo],
  );

  const setVolume = useCallback(
    (next: number) => {
      const el = mediaRef.current;
      const clamped = Math.min(1, Math.max(0, next));
      setVolumeState(clamped);
      if (el) {
        el.volume = clamped;
        if (clamped > 0 && el.muted) {
          el.muted = false;
          setMuted(false);
        }
      }
      revealControls();
    },
    [revealControls],
  );

  const toggleMute = useCallback(() => {
    const el = mediaRef.current;
    if (!el) {
      return;
    }
    el.muted = !el.muted;
    setMuted(el.muted);
    revealControls();
  }, [revealControls]);

  const setRate = useCallback(
    (next: PlaybackRate) => {
      const el = mediaRef.current;
      setRateState(next);
      if (el) {
        el.playbackRate = next;
      }
      revealControls();
    },
    [revealControls],
  );

  const toggleFullscreen = useCallback(() => {
    const node = containerRef.current;
    if (!node) {
      return;
    }
    if (document.fullscreenElement === node) {
      void document.exitFullscreen();
    } else {
      void node.requestFullscreen();
    }
    revealControls();
  }, [revealControls]);

  const setMediaElement = useCallback((el: HTMLMediaElement | null) => {
    if (mediaRef.current === el) {
      return;
    }
    mediaRef.current = el;
    if (el === null) {
      autoPlayStartedForRef.current = null;
    }
    setMediaEpoch((value) => value + 1);
  }, []);

  useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullscreen(document.fullscreenElement === containerRef.current);
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", onFullscreenChange);
    };
  }, []);

  useEffect(() => {
    const el = mediaRef.current;
    if (!el) {
      return;
    }

    el.volume = volume;
    el.muted = muted;
    el.playbackRate = rate;

    const onPlay = () => {
      setPlaying(true);
      setWaiting(false);
      onPlayingRef.current?.();
      revealControls();
    };
    const onPause = () => {
      setPlaying(false);
      setControlsVisible(true);
      clearHideTimer();
    };
    const onTimeUpdate = () => {
      const next = Math.floor(el.currentTime);
      setCurrentTime((prev) => (Math.floor(prev) === next ? prev : el.currentTime));
    };
    const onLoadedMetadata = () => {
      setDuration(Number.isFinite(el.duration) ? el.duration : 0);
    };
    const onWaiting = () => setWaiting(true);
    const onPlaying = () => setWaiting(false);
    const onError = () => {
      const mediaError = el.error;
      const message =
        mediaError?.message?.trim() ||
        (mediaError?.code === 4
          ? "Формат файла не поддерживается"
          : "Не удалось воспроизвести файл");
      reportError(message);
    };
    const onVolumeChange = () => {
      setVolumeState(el.volume);
      setMuted(el.muted);
    };

    el.addEventListener("play", onPlay);
    el.addEventListener("pause", onPause);
    el.addEventListener("timeupdate", onTimeUpdate);
    el.addEventListener("loadedmetadata", onLoadedMetadata);
    el.addEventListener("waiting", onWaiting);
    el.addEventListener("playing", onPlaying);
    el.addEventListener("error", onError);
    el.addEventListener("volumechange", onVolumeChange);

    let onCanPlay: (() => void) | null = null;
    if (autoPlay && autoPlayStartedForRef.current !== el) {
      autoPlayStartedForRef.current = el;
      onCanPlay = () => {
        playMedia(el);
      };
      if (el.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        onCanPlay();
        onCanPlay = null;
      } else {
        el.addEventListener("canplay", onCanPlay, { once: true });
      }
    }

    return () => {
      el.removeEventListener("play", onPlay);
      el.removeEventListener("pause", onPause);
      el.removeEventListener("timeupdate", onTimeUpdate);
      el.removeEventListener("loadedmetadata", onLoadedMetadata);
      el.removeEventListener("waiting", onWaiting);
      el.removeEventListener("playing", onPlaying);
      el.removeEventListener("error", onError);
      el.removeEventListener("volumechange", onVolumeChange);
      if (onCanPlay) {
        el.removeEventListener("canplay", onCanPlay);
      }
    };
    // volume/muted/rate applied on bind; mediaEpoch rebinds when element changes
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: only rebind on element change
  }, [
    autoPlay,
    clearHideTimer,
    mediaEpoch,
    playMedia,
    reportError,
    revealControls,
  ]);

  useEffect(() => {
    return () => {
      clearHideTimer();
    };
  }, [clearHideTimer]);

  return {
    containerRef,
    playing,
    muted,
    volume,
    currentTime,
    duration,
    rate,
    waiting,
    isFullscreen,
    controlsVisible,
    togglePlay,
    seekTo,
    skipBy,
    setVolume,
    toggleMute,
    setRate,
    toggleFullscreen,
    revealControls,
    setMediaElement,
  };
}
