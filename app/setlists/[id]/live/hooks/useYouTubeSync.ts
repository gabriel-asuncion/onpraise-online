import { useState, useEffect, useRef, type MutableRefObject } from "react";
import type { SongRecord } from "../types/setlist";
import { getPublicEmbedOrigin } from "../../../../../lib/app-url";

interface UseYouTubeSyncProps {
  activeSong: SongRecord | null;
  setlistSongs?: Array<SongRecord | null | undefined>;
  youtubeVolumeRef: MutableRefObject<number>;
  isYoutubeSyncEnabled: boolean;
  onPlaybackStarted?: (currentTimeSeconds: number, videoId?: string) => void;
  onPlaybackError?: () => void;
}

type YouTubePlayer = {
  cueVideoById?: (videoId: string) => void;
  destroy?: () => void;
  getCurrentTime?: () => number;
  getDuration?: () => number;
  getPlayerState?: () => number;
  getVideoData?: () => { video_id?: string };
  mute?: () => void;
  pauseVideo?: () => void;
  playVideo?: () => void;
  seekTo?: (seconds: number, allowSeekAhead: boolean) => void;
  setVolume?: (volume: number) => void;
  unMute?: () => void;
};

type PooledPlayerEntry = {
  player: YouTubePlayer;
  ready: boolean;
  container: HTMLDivElement;
};

const YOUTUBE_ID_REGEX = /^.*(youtu.be\/|v\/|u\/\w\/|embed\/|watch\?v=|&v=)([^#&?]*).*/;

export function extractYoutubeVideoId(url?: string | null): string | null {
  const match = url?.match(YOUTUBE_ID_REGEX);
  return match?.[2]?.length === 11 ? match[2] : null;
}

export function useYouTubeSync({
  activeSong,
  setlistSongs,
  youtubeVolumeRef,
  isYoutubeSyncEnabled,
  onPlaybackStarted,
  onPlaybackError,
}: UseYouTubeSyncProps) {
  const [isYtBuffering, setIsYtBuffering] = useState<boolean>(false);
  const [isYtPlayerReady, setIsYtPlayerReady] = useState(false);
  const youtubeVideoId = extractYoutubeVideoId(activeSong?.youtube_url);

  type PooledPlayerMap = Map<string, PooledPlayerEntry>;
  const ytPlayerRef = useRef<YouTubePlayer | null>(null);
  const playerPoolRef = useRef<PooledPlayerMap>(new Map());
  const isYtPlayerReadyRef = useRef<boolean>(false);
  const ytSyncPendingRef = useRef<boolean>(false);

  const isYtBufferingRef = useRef<boolean>(false);
  const isSyncEnabledRef = useRef<boolean>(isYoutubeSyncEnabled);
  isSyncEnabledRef.current = isYoutubeSyncEnabled;
  const onPlaybackStartedRef = useRef(onPlaybackStarted);
  const onPlaybackErrorRef = useRef(onPlaybackError);
  const requestedVideoIdRef = useRef<string | null>(youtubeVideoId);
  const crossfadingToVideoIdRef = useRef<string | null>(null);
  const crossfadeRafRef = useRef<number | null>(null);
  useEffect(() => {
    onPlaybackStartedRef.current = onPlaybackStarted;
    onPlaybackErrorRef.current = onPlaybackError;
  }, [onPlaybackStarted, onPlaybackError]);

  const selectYoutubeVideoId = useRef<(videoId: string | null) => void>(() => {});
  selectYoutubeVideoId.current = (targetVideoId: string | null) => {
    const wasCrossfadingToTarget =
      targetVideoId !== null && crossfadingToVideoIdRef.current === targetVideoId;
    if (crossfadeRafRef.current !== null) {
      cancelAnimationFrame(crossfadeRafRef.current);
      crossfadeRafRef.current = null;
    }
    crossfadingToVideoIdRef.current = null;
    requestedVideoIdRef.current = targetVideoId;

    // Pause and mute all non-active pooled players so background videos never bleed audio
    for (const [vid, entry] of playerPoolRef.current.entries()) {
      if (vid !== targetVideoId) {
        try {
          entry.player.mute?.();
          entry.player.pauseVideo?.();
        } catch {}
      }
    }

    if (!targetVideoId) {
      ytPlayerRef.current = null;
      isYtPlayerReadyRef.current = false;
      setIsYtPlayerReady(false);
      isYtBufferingRef.current = false;
      setIsYtBuffering(false);
      return;
    }

    const activeEntry = playerPoolRef.current.get(targetVideoId) ?? null;
    ytPlayerRef.current = activeEntry?.player ?? null;
    const ready = Boolean(activeEntry?.ready);
    isYtPlayerReadyRef.current = ready;
    setIsYtPlayerReady(ready);
    isYtBufferingRef.current = false;
    setIsYtBuffering(false);

    if (activeEntry?.ready) {
      try {
        activeEntry.player.unMute?.();
        activeEntry.player.setVolume?.(youtubeVolumeRef.current * 100);
        if (wasCrossfadingToTarget && activeEntry.player.getPlayerState?.() !== 1) {
          activeEntry.player.playVideo?.();
        }
      } catch {}
    }
  };

  const crossfadeToYoutubeVideoId = useRef<
    (nextVideoId: string | null, durationSecs: number, startSeconds?: number) => boolean
  >(() => false);
  crossfadeToYoutubeVideoId.current = (
    nextVideoId: string | null,
    durationSecs: number,
    startSeconds = 0,
  ): boolean => {
    const outgoingPlayer = ytPlayerRef.current;
    const incomingEntry = nextVideoId ? playerPoolRef.current.get(nextVideoId) : undefined;
    if (!outgoingPlayer && !incomingEntry?.ready) return false;

    if (crossfadeRafRef.current !== null) {
      cancelAnimationFrame(crossfadeRafRef.current);
      crossfadeRafRef.current = null;
    }

    crossfadingToVideoIdRef.current = nextVideoId;
    const targetVol = Math.round(youtubeVolumeRef.current * 100);
    const fadeMs = Math.max(250, durationSecs * 1000);
    const startTime = performance.now();

    if (incomingEntry?.ready && nextVideoId !== requestedVideoIdRef.current) {
      try {
        incomingEntry.player.seekTo?.(Math.max(0, startSeconds), true);
        incomingEntry.player.unMute?.();
        incomingEntry.player.setVolume?.(0);
        incomingEntry.player.playVideo?.();
      } catch {}
    }

    const step = (nowTs: number) => {
      const t = Math.min(1, Math.max(0, (nowTs - startTime) / fadeMs));
      try {
        outgoingPlayer?.setVolume?.(Math.round(targetVol * (1 - t)));
      } catch {}
      if (incomingEntry?.ready && nextVideoId !== requestedVideoIdRef.current) {
        try {
          incomingEntry.player.unMute?.();
          incomingEntry.player.setVolume?.(Math.round(targetVol * t));
        } catch {}
      }

      if (t < 1 && crossfadingToVideoIdRef.current === nextVideoId) {
        crossfadeRafRef.current = requestAnimationFrame(step);
      } else {
        crossfadeRafRef.current = null;
        if (outgoingPlayer && nextVideoId !== requestedVideoIdRef.current) {
          try {
            outgoingPlayer.mute?.();
            outgoingPlayer.pauseVideo?.();
          } catch {}
        }
      }
    };

    crossfadeRafRef.current = requestAnimationFrame(step);
    return true;
  };

  useEffect(() => {
    selectYoutubeVideoId.current(youtubeVideoId);
  }, [youtubeVideoId]);

  const setlistVideoIds = (() => {
    const seen = new Set<string>();
    const ids: string[] = [];
    if (youtubeVideoId) {
      seen.add(youtubeVideoId);
      ids.push(youtubeVideoId);
    }
    if (setlistSongs) {
      for (const song of setlistSongs) {
        const vid = extractYoutubeVideoId(song?.youtube_url);
        if (vid && !seen.has(vid)) {
          seen.add(vid);
          ids.push(vid);
        }
      }
    }
    return ids;
  })();
  const setlistVideoIdsKey = setlistVideoIds.join(",");

  useEffect(() => {
    if (!isYoutubeSyncEnabled || setlistVideoIds.length === 0) return;
    let isActive = true;
    let readinessTimer: ReturnType<typeof setTimeout> | null = null;
    const staggerTimers: ReturnType<typeof setTimeout>[] = [];

    const createPlayerForVideo = (
      youtubeApi: { Player: new (element: HTMLElement | string, options: unknown) => YouTubePlayer },
      hostEl: HTMLElement,
      videoId: string
    ) => {
      if (!isActive || playerPoolRef.current.has(videoId)) return;
      const childEl = document.createElement("div");
      childEl.id = `yt-pool-player-${videoId}`;
      hostEl.appendChild(childEl);

      try {
        const player = new youtubeApi.Player(childEl, {
          height: "360",
          width: "640",
          videoId,
          playerVars: {
            playsinline: 1,
            controls: 0,
            disablekb: 1,
            rel: 0,
            origin: getPublicEmbedOrigin(),
          },
          events: {
            onReady: (event: { target: YouTubePlayer }) => {
              const entry = playerPoolRef.current.get(videoId);
              if (!entry || entry.player !== event.target) return;
              entry.ready = true;
              const isCurrent = requestedVideoIdRef.current === videoId;
              if (isCurrent) {
                ytPlayerRef.current = event.target;
                isYtPlayerReadyRef.current = true;
                setIsYtPlayerReady(true);
                try {
                  event.target.unMute?.();
                  event.target.setVolume?.(youtubeVolumeRef.current * 100);
                } catch {}
              } else {
                try {
                  event.target.mute?.();
                  event.target.pauseVideo?.();
                } catch {}
              }
            },
            onStateChange: (event: {
              data: number;
              target: {
                getCurrentTime?: () => number;
                getVideoData?: () => { video_id?: string };
              };
            }) => {
              if (
                requestedVideoIdRef.current !== videoId &&
                crossfadingToVideoIdRef.current !== videoId
              ) {
                if (event.data === 1) {
                  try {
                    playerPoolRef.current.get(videoId)?.player.pauseVideo?.();
                  } catch {}
                }
                return;
              }
              if (crossfadingToVideoIdRef.current === videoId) {
                return;
              }
              if (event.data === 3) {
                isYtBufferingRef.current = true;
                setIsYtBuffering(true);
              } else if (event.data === 1 || event.data === 2 || event.data === 0) {
                isYtBufferingRef.current = false;
                setIsYtBuffering(false);
                if (event.data === 1) {
                  if (!isSyncEnabledRef.current) {
                    ytPlayerRef.current?.pauseVideo?.();
                    return;
                  }
                  onPlaybackStartedRef.current?.(
                    event.target.getCurrentTime?.() ?? 0,
                    event.target.getVideoData?.().video_id ?? videoId
                  );
                }
              }
            },
            onError: (event: { data: number }) => {
              if (requestedVideoIdRef.current !== videoId) return;
              isYtBufferingRef.current = false;
              setIsYtBuffering(false);
              onPlaybackErrorRef.current?.();
              console.warn("YouTube playback failed; the shared visual timeline will continue.", event.data);
            },
          },
        });

        playerPoolRef.current.set(videoId, { player, ready: false, container: childEl });
        if (requestedVideoIdRef.current === videoId) {
          ytPlayerRef.current = player;
        }
      } catch (error) {
        childEl.remove();
        if (requestedVideoIdRef.current === videoId) {
          console.warn("Could not initialize the optional YouTube player.", error);
          onPlaybackErrorRef.current?.();
        }
      }
    };

    const initPool = () => {
      if (!isActive) return;
      const youtubeApi = (window as Window & { YT?: { Player?: new (element: HTMLElement | string, options: unknown) => YouTubePlayer } }).YT;
      const hostEl = document.getElementById("yt-live-player-container");
      if (!youtubeApi?.Player || !hostEl) {
        readinessTimer = setTimeout(initPool, 150);
        return;
      }

      setlistVideoIds.forEach((videoId, index) => {
        if (playerPoolRef.current.has(videoId)) return;
        if (index === 0 || videoId === requestedVideoIdRef.current) {
          createPlayerForVideo(
            youtubeApi as { Player: new (element: HTMLElement | string, options: unknown) => YouTubePlayer },
            hostEl,
            videoId
          );
        } else {
          const timer = setTimeout(() => {
            createPlayerForVideo(
              youtubeApi as { Player: new (element: HTMLElement | string, options: unknown) => YouTubePlayer },
              hostEl,
              videoId
            );
          }, index * 250);
          staggerTimers.push(timer);
        }
      });
    };

    const existingScript = document.querySelector<HTMLScriptElement>('script[src="https://www.youtube.com/iframe_api"]');
    if (!((window as Window & { YT?: unknown }).YT) && !existingScript) {
      const tag = document.createElement("script");
      tag.src = "https://www.youtube.com/iframe_api";
      document.head.appendChild(tag);
    }
    initPool();

    return () => {
      isActive = false;
      if (readinessTimer) clearTimeout(readinessTimer);
      staggerTimers.forEach((t) => clearTimeout(t));
    };
  }, [setlistVideoIdsKey, isYoutubeSyncEnabled]);

  useEffect(() => {
    if (!isYoutubeSyncEnabled) {
      for (const entry of playerPoolRef.current.values()) {
        try {
          entry.player.pauseVideo?.();
        } catch {}
      }
    }
  }, [isYoutubeSyncEnabled]);

  useEffect(() => {
    return () => {
      for (const entry of playerPoolRef.current.values()) {
        try {
          entry.player.destroy?.();
          entry.container.remove();
        } catch {}
      }
      playerPoolRef.current.clear();
      ytPlayerRef.current = null;
      isYtPlayerReadyRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (ytPlayerRef.current && isYtPlayerReadyRef.current && typeof ytPlayerRef.current.setVolume === "function") {
      try {
        ytPlayerRef.current.unMute?.();
        ytPlayerRef.current.setVolume(youtubeVolumeRef.current * 100);
      } catch {}
    }
  }, [youtubeVolumeRef.current]);

  return {
    youtubeVideoId,
    isYtBuffering,
    setIsYtBuffering,
    isYtPlayerReady,
    ytPlayerRef,
    isYtPlayerReadyRef,
    ytSyncPendingRef,
    isYtBufferingRef,
    selectYoutubeVideoId: (videoId: string | null) => selectYoutubeVideoId.current(videoId),
    crossfadeToYoutubeVideoId: (
      nextVideoId: string | null,
      durationSecs: number,
      startSeconds = 0,
    ) => crossfadeToYoutubeVideoId.current(nextVideoId, durationSecs, startSeconds),
  };
}
