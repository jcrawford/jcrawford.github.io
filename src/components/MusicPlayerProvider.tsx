import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import manifest from '../data/music-manifest.json';

/** True when a track's release time is still in the future (visual-lock marker). */
export const isTrackLocked = (track: MusicTrack): boolean =>
  Boolean(track.releaseAt && new Date(track.releaseAt).getTime() > Date.now());

export interface MusicCoverVariant {
  jpg: string;
  webp: string;
}

export interface MusicTrack {
  slug: string;
  title: string;
  artist: string;
  album: string;
  albumSlug: string;
  year: number | null;
  trackNumber: number | null;
  /** ISO timestamp from the file's creation comment (Suno), if present. */
  createdAt?: string | null;
  duration: number;
  /** Technical metadata for the track details section. */
  format?: {
    codec: string | null;
    bitrateKbps: number | null;
    sampleRate: number | null;
    lossless: boolean;
  };
  lyrics?: string | null;
  /** ISO datetime the track goes public, from music-release-schedule.json. */
  releaseAt?: string | null;
  src: string;
  file: string;
  covers: Record<string, MusicCoverVariant>;
}

export interface MusicAlbum {
  slug: string;
  title: string;
  artist: string;
  year: number | null;
  cover: Record<string, MusicCoverVariant>;
  trackSlugs: string[];
}

const MANIFEST = manifest as unknown as {
  generatedAt: string;
  baseUrl: string;
  tracks: MusicTrack[];
  albums: MusicAlbum[];
};

export const musicTracks: MusicTrack[] = MANIFEST.tracks || [];
export const musicAlbums: MusicAlbum[] = MANIFEST.albums || [];

export const trackBySlug = (slug: string): MusicTrack | undefined =>
  musicTracks.find((track) => track.slug === slug);

export const coverFor = (track: MusicTrack, size: 160 | 400 | 800 = 400): string => {
  const variant = track.covers?.[String(size)] || track.covers?.['400'];
  return variant ? variant.jpg : '';
};

const LAST_TRACK_KEY = 'hm-music-last';
const LAST_POS_KEY = 'hm-music-pos';
const VOLUME_KEY = 'hm-music-volume';
const MUTE_KEY = 'hm-music-muted';
const SHUFFLE_KEY = 'hm-music-shuffle';
const REPEAT_KEY = 'hm-music-repeat';

/**
 * Resolve when `type` fires on the media element, or after `timeout` ms.
 * Used to sequence a resume: seek first, start second — never both at once.
 */
const waitForMediaEvent = (el: HTMLMediaElement, type: string, timeout: number): Promise<void> =>
  new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      el.removeEventListener(type, finish);
      resolve();
    };
    el.addEventListener(type, finish, { once: true });
    window.setTimeout(finish, timeout);
  });

export type RepeatMode = 'off' | 'all' | 'one';

/** Where a play() came from, for analytics attribution. */
export type PlaySource = 'song-page' | 'bar' | 'list' | 'deep-link' | 'auto';

interface MusicPlayerContextValue {
  tracks: MusicTrack[];
  /** Queue in play order (slugs). */
  queue: string[];
  currentTrack: MusicTrack | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  /** Play a track now, queueing the full catalog around it. */
  play: (slug: string, source?: PlaySource) => void;
  /** Play a track now with an explicit queue (album, playlist). */
  playFromList: (listSlugs: string[], slug: string) => void;
  /** Load a track paused. Never makes a sound on its own. */
  cue: (slug: string) => void;
  toggle: () => void;
  /** Manual skip: always advances, wraps at the ends. */
  next: () => void;
  /** If >3s into the track, restart instead of skipping. */
  previous: () => void;
  seek: (seconds: number) => void;
  setVolume: (value: number) => void;
  toggleMute: () => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  close: () => void;
}

const MusicPlayerContext = createContext<MusicPlayerContextValue | null>(null);

export const useMusicPlayer = (): MusicPlayerContextValue => {
  const ctx = useContext(MusicPlayerContext);
  if (!ctx) throw new Error('useMusicPlayer must be used inside MusicPlayerProvider');
  return ctx;
};

/**
 * Historical autoplay-policy probe — RETIRED (Nov 2026).
 * Joseph's rule: nothing on the music section ever starts playing on its
 * own, page loads and app-switch returns included. Nothing may call this.
 */
export const noopUnusedAutoplay = (): void => undefined;

/**
 * Single shared <audio> element that survives Gatsby client-side navigation,
 * because the provider is mounted through wrapRootElement in gatsby-browser and
 * gatsby-ssr.
 *
 * Playback never starts on its own: `cue()` and page loads stay paused, and
 * backgrounding the tab cannot resurrect playback either — a visibilitychange
 * guard below pauses anything the browser/OS resumed while the page was
 * hidden, keeping UI state and the audio element in lockstep.
 */
export const MusicPlayerProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [currentSlug, setCurrentSlug] = useState<string | null>(null);
  const [queue, setQueue] = useState<string[]>(() => musicTracks.map((track) => track.slug));
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolumeState] = useState(1);
  const [muted, setMutedState] = useState(false);
  const [shuffle, setShuffleState] = useState(false);
  const [repeat, setRepeatState] = useState<RepeatMode>('off');

  // Refs so event handlers (ended, loadedmetadata) always read fresh state
  // without re-binding the audio element.
  const queueRef = useRef(queue);
  const currentSlugRef = useRef(currentSlug);
  const repeatRef = useRef(repeat);
  const pendingSeekRef = useRef<number | null>(null);
  const lastSavedPosRef = useRef(0);
  // Set when a page cue()s an explicit track this session; a localStorage
  // restore must never override a deep-linked song.
  const didCueRef = useRef(false);
  // Playback start is single-flight. Page button, dock, Media Session and
  // auto-advance can all ask for audio inside the same gesture, and a mobile
  // browser will open a SECOND media pipeline for a play() that arrives while
  // the element is still resolving a load — that is the audible "the song
  // started playing twice" Joseph reported on Nov 29 2026. One request in
  // flight means one stream, always.
  const startInFlightRef = useRef(false);
  // Timestamp of the last start WE requested, so the hidden-tab guard can tell
  // our own playback apart from a browser/OS thaw.
  const lastStartRef = useRef(0);

  // Lyric/karaoke smoothness: `timeupdate` fires only ~4x/second, which makes
  // word-fill paint in 250ms jumps. While playing, a rAF loop samples the
  // audio element's clock directly (60fps) and pushes it into state. The
  // `timeupdate` handler below stays as the fallback that also persists
  // listening position.
  useEffect(() => {
    if (!isPlaying) return;
    let frame = 0;
    const tick = () => {
      const audio = audioRef.current;
      if (audio && !audio.paused) {
        setCurrentTime(audio.currentTime);
        frame = requestAnimationFrame(tick);
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [isPlaying]);

  // Screen Wake Lock (Nov 24 2026): keep the screen awake for the whole song.
  // Joseph's phone was dimming mid-song because a webpage playing audio is
  // still "idle" to the OS. The Screen Wake Lock API ('screen' lock) fixes
  // this where supported: Chrome/Edge Android 84+, Safari iOS 16.4+. Request
  // on actual playback, release on pause/ended/close, re-acquire when the tab
  // becomes visible again (the browser auto-releases on hide) and on page
  // load when playback is already running. Silent no-op where unsupported.
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
    let released = true;
    const navWake = navigator as Navigator & {
      wakeLock: { request: (type: 'screen') => Promise<WakeLockSentinel> };
    };
    const release = () => {
      wakeLockRef.current?.release().catch(() => undefined);
      wakeLockRef.current = null;
    };
    const acquire = async () => {
      if (wakeLockRef.current || !isPlayingRef.current) return;
      try {
        const sentinel = await navWake.wakeLock.request('screen');
        // Safari resolves after a user gesture; Chrome may resolve late or
        // reject if the page is hidden — mirror the settled value into state.
        wakeLockRef.current = sentinel;
        sentinel.addEventListener('release', () => {
          if (wakeLockRef.current === sentinel) wakeLockRef.current = null;
        });
      } catch {
        // Denied (hidden tab, low-power mode, unsupported) — stay dark, retry
        // happens on the next play/visible event.
      }
    };
    if (isPlayingRef.current) {
      released = false;
      acquire();
    } else {
      release();
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible' && isPlayingRef.current) acquire();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      if (!released) release();
    };
  }, [isPlaying]);

  const currentTrack = useMemo(
    () => (currentSlug ? musicTracks.find((track) => track.slug === currentSlug) || null : null),
    [currentSlug]
  );

  // Fire a GA4 track_play event via gtag when a track actually starts playing
  // (silently no-ops when GA is absent, e.g. dev, DNT, local).
  //
  // Per-song breakdown depends on the `items` array, NOT on the custom
  // parameters below. `itemId` / `itemName` / `itemBrand` are standard GA4
  // dimensions that work in Reports and the Data API with no admin
  // registration; a customEvent:* parameter such as `track_slug` is invisible
  // until someone creates an event-scoped custom dimension in the GA4 UI
  // (and the Analytics Admin API is disabled on the project, so that cannot be
  // scripted). The scalar params stay for backwards compatibility and for the
  // day those dimensions do get registered.
  const currentTrackRef = useRef(currentTrack);
  currentTrackRef.current = currentTrack;
  const firePlayEvent = useCallback((source: PlaySource) => {
    if (typeof window === 'undefined' || !window.gtag) return;
    const track = currentTrackRef.current;
    if (!track) return;
    window.gtag('event', 'track_play', {
      track_slug: track.slug,
      track_title: track.title,
      artist: track.artist,
      play_source: source,
      // Standard item-scoped dimensions — this is what makes the per-song
      // breakdown queryable today.
      items: [
        {
          item_id: track.slug,
          item_name: track.title,
          item_brand: track.artist,
          item_category: 'music',
          quantity: 1,
        },
      ],
      value: 1,
    });
  }, []);

  // Keep refs in sync during render (cheap, avoids effect ordering issues).
  queueRef.current = queue;
  currentSlugRef.current = currentSlug;
  repeatRef.current = repeat;

  const naturalOrder = useMemo(() => musicTracks.map((track) => track.slug), []);

  // App-switch / page-restore guard (Nov 23 2026). Browsers and mobile OSes can
  // silently "thaw" a suspended media element when a backgrounded tab is
  // foregrounded again — the audio starts producing sound while React still
  // believes everything is paused, leaving the dock's play button out of sync
  // (a tap then double-starts the song). Joseph's rule is absolute: nothing
  // plays on its own, ever, and a song that was paused when the reader left
  // must still be paused when they come back. On any restore transition, audio
  // that is playing while React records "paused" is silenced immediately and
  // the UI state re-synced; genuinely playing tracks (reader intentionally
  // kept music running across the app switch) are left alone.
  const isPlayingRef = useRef(false);
  isPlayingRef.current = isPlaying;
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const enforce = () => {
      const audio = audioRef.current;
      if (!audio) return;
      if (document.visibilityState === 'hidden') return;
      if (audio.paused) return;
      if (isPlayingRef.current) return; // legit playback kept across the switch
      audio.pause();
      setCurrentTime(audio.currentTime);
      setIsPlaying(false);
    };
    // Restore transitions +, since Nov 27 2026, the first interaction / refocus.
    // Some mobile browsers resume a suspended media element with NO 'play'
    // event at all — the audio just starts producing sound while React still
    // records paused, so the restore-transition guard alone never re-syncs:
    // the ▶ button stays dark, sound leaks through, and the reader's play tap
    // calls play() again, layering a second playback from 0:00 (Joseph's
    // report). The element is the source of truth: any visible moment where it
    // sounds while React says paused is wrong, so it is silenced immediately
    // and the UI resynced. pointerdown precedes every click, so the tap that
    // finds a ghost first stops it — and toggle() (which reads audio.paused,
    // not React state) then resumes from the element's own position.
    document.addEventListener('visibilitychange', enforce);
    document.addEventListener('pointerdown', enforce);
    window.addEventListener('pageshow', enforce);
    window.addEventListener('focus', enforce);
    return () => {
      document.removeEventListener('visibilitychange', enforce);
      document.removeEventListener('pointerdown', enforce);
      window.removeEventListener('pageshow', enforce);
      window.removeEventListener('focus', enforce);
    };
  }, []);

  const buildQueue = useCallback((current: string | null, shuffleOn: boolean): string[] => {
    if (!shuffleOn || naturalOrder.length < 2) return naturalOrder;
    const rest = naturalOrder.filter((slug) => slug !== current);
    for (let i = rest.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [rest[i], rest[j]] = [rest[j], rest[i]];
    }
    return current ? [current, ...rest] : rest;
  }, [naturalOrder]);

  // Restore persisted player state once, after hydration (paused).
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const savedVolume = window.localStorage.getItem(VOLUME_KEY);
    if (savedVolume !== null) {
      const parsed = Number(savedVolume);
      if (!Number.isNaN(parsed)) {
        const clamped = Math.min(1, Math.max(0, savedVolume === '' ? 1 : parsed));
        setVolumeState(clamped);
        if (audioRef.current) audioRef.current.volume = clamped;
      }
    }
    const savedMuted = window.localStorage.getItem(MUTE_KEY);
    if (savedMuted === '1') {
      setMutedState(true);
      if (audioRef.current) audioRef.current.muted = true;
    }
    const savedShuffle = window.localStorage.getItem(SHUFFLE_KEY);
    const savedRepeat = window.localStorage.getItem(REPEAT_KEY);
    const restoredShuffle = savedShuffle === '1';
    const restoredRepeat: RepeatMode =
      savedRepeat === 'all' || savedRepeat === 'one' || savedRepeat === 'off' ? savedRepeat : 'off';
    setShuffleState(restoredShuffle);
    setRepeatState(restoredRepeat);

    const savedTrack = window.localStorage.getItem(LAST_TRACK_KEY);
    if (!didCueRef.current && savedTrack && trackBySlug(savedTrack)) {
      setCurrentSlug(savedTrack);
      const savedPos = Number(window.localStorage.getItem(LAST_POS_KEY));
      if (Number.isFinite(savedPos) && savedPos > 0) pendingSeekRef.current = savedPos;
      // Queue is rebuilt in the source-attach effect; the track stays paused.
    } else {
      setQueue(buildQueue(null, restoredShuffle));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Attach the source whenever the selected track changes. preload="none" means
  // no bytes move until the user presses play.
  const playSourceRef = useRef<PlaySource>('bar');

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!currentTrack) {
      audio.removeAttribute('src');
      audio.load();
      setDuration(0);
      setCurrentTime(0);
      return;
    }
    if (audio.getAttribute('src') !== currentTrack.src) {
      // Fresh selection: drop any stale position unless we just restored it.
      if (pendingSeekRef.current !== null && window.localStorage.getItem(LAST_TRACK_KEY) === currentTrack.slug) {
        // keep pendingSeek — it belongs to this restored track
      } else {
        pendingSeekRef.current = null;
      }
      audio.setAttribute('src', currentTrack.src);
      audio.load();
      // Clear the ended coalescing guard from the previous track so the new
      // track's 'ended' event is handled normally.
      delete (audio as HTMLAudioElement & { dataset: { hmEndedHandled?: string } }).dataset.hmEndedHandled;
      setDuration(currentTrack.duration || 0);
      setCurrentTime(pendingSeekRef.current || 0);
      window.localStorage.setItem(LAST_TRACK_KEY, currentTrack.slug);
    }
  }, [currentTrack]);

  // Whenever the current track changes, place it inside a shuffled or natural queue.
  useEffect(() => {
    setQueue(buildQueue(currentSlug, shuffle));
  }, [currentSlug, shuffle, buildQueue]);

  // Media Session so the OS, lockscreen, and car controls show cover art + title
  // and expose transport buttons.
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const session = navigator.mediaSession;
    if (!currentTrack) {
      session.metadata = null;
      return;
    }
    const art = currentTrack.covers?.['800'] || currentTrack.covers?.['400'];
    session.metadata = new window.MediaMetadata({
      title: currentTrack.title,
      artist: currentTrack.artist,
      album: currentTrack.album,
      artwork: art
        ? [
            { src: art.jpg, sizes: '800x800', type: 'image/jpeg' },
            {
              src: currentTrack.covers?.['400']?.jpg || art.jpg,
              sizes: '400x400',
              type: 'image/jpeg',
            },
          ]
        : [],
    });
  }, [currentTrack]);

  // Stable handle to the single start path for handlers defined above it.
  const startPlaybackRef = useRef<(source: PlaySource, position?: number | null) => void>(() => undefined);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const audio = audioRef.current;
    if (!audio) return;
    const session = navigator.mediaSession;
    try {
      session.setActionHandler('play', () => {
        void startPlaybackRef.current('bar', pendingSeekRef.current);
      });
      session.setActionHandler('pause', () => {
        audio.pause();
        isPlayingRef.current = false;
        setIsPlaying(false);
      });
      session.setActionHandler('previoustrack', () => {
        if (audio.currentTime > 3) {
          audio.currentTime = 0;
        } else {
          const q = queueRef.current;
          const idx = q.indexOf(currentSlugRef.current || '');
          const prevSlug = q[(idx - 1 + q.length) % q.length];
          if (prevSlug) playRef.current(prevSlug);
        }
      });
      session.setActionHandler('nexttrack', () => {
        const q = queueRef.current;
        const idx = q.indexOf(currentSlugRef.current || '');
        playRef.current(q[(idx + 1) % q.length]);
      });
    } catch {
      // Older browsers with partial Media Session support.
    }
  }, []);

  // Stable play() that handlers below can call without re-binding.
  const playRef = useRef<(slug: string) => void>(() => undefined);

  /**
   * Attach a track's source without starting it. Returns the listening
   * position the element should resume at, or null when the source is already
   * attached and the element's own clock is authoritative.
   */
  const loadTrack = useCallback((track: MusicTrack): number | null => {
    const audio = audioRef.current;
    if (!audio) return null;
    if (audio.getAttribute('src') !== track.src) {
      audio.setAttribute('src', track.src);
      audio.load();
      setDuration(track.duration || 0);
      // Re-cueing the persisted track (returning to its page after leaving —
      // the child page effect fires before the provider's restore effect)
      // must PRESERVE the saved listening position, not reset to 0. Only a
      // track that is not the persisted one starts fresh.
      const savedTrack = window.localStorage.getItem(LAST_TRACK_KEY);
      if (savedTrack === track.slug) {
        const savedPos = Number(window.localStorage.getItem(LAST_POS_KEY));
        const resumePos = Number.isFinite(savedPos) && savedPos > 0 ? savedPos : 0;
        pendingSeekRef.current = resumePos;
        setCurrentTime(resumePos);
      } else {
        pendingSeekRef.current = null;
        setCurrentTime(0);
      }
      window.localStorage.setItem(LAST_TRACK_KEY, track.slug);
      return pendingSeekRef.current;
    }
    return null;
  }, []);

  /**
   * The ONE place that starts audio.
   *
   * Mobile browsers (Safari especially) will start a second media pipeline when
   * `play()` is called on an element that is still resolving a load, and a seek
   * issued in the same breath makes it worse: you hear the track twice, and the
   * clock the lyrics read can belong to the other pipeline — "it played twice"
   * and "the lyrics were out of sync after resuming" are the same fault seen
   * from two sides. So: wait for metadata, seek, wait for the seek to land,
   * then play exactly once. A second request while one is in flight is dropped.
   */
  const startPlayback = useCallback(async (source: PlaySource, position?: number | null) => {
    const audio = audioRef.current;
    if (!audio || !audio.getAttribute('src')) return;
    // Already running: never layer a second start onto live playback.
    if (!audio.paused) {
      setIsPlaying(true);
      isPlayingRef.current = true;
      return;
    }
    if (startInFlightRef.current) return;
    startInFlightRef.current = true;
    lastStartRef.current = Date.now();
    // Declare intent BEFORE play() so the restore guards (which run on
    // pointerdown / focus / visibilitychange) cannot mistake our own start for
    // a thawed ghost and pause it a millisecond later.
    isPlayingRef.current = true;
    playSourceRef.current = source;
    try {
      if (audio.readyState === 0) {
        await waitForMediaEvent(audio, 'loadedmetadata', 6000);
      }
      const target = position === undefined ? pendingSeekRef.current : position;
      if (target !== null && target !== undefined && Number.isFinite(target)) {
        const max = Number.isFinite(audio.duration) ? audio.duration - 0.5 : Number.POSITIVE_INFINITY;
        const clamped = Math.max(0, Math.min(target, max));
        if (Math.abs(audio.currentTime - clamped) > 0.35) {
          pendingSeekRef.current = null;
          audio.currentTime = clamped;
          setCurrentTime(clamped);
          await waitForMediaEvent(audio, 'seeked', 2500);
        }
      }
      pendingSeekRef.current = null;
      await audio.play();
      setIsPlaying(true);
    } catch {
      isPlayingRef.current = false;
      setIsPlaying(false);
    } finally {
      startInFlightRef.current = false;
    }
  }, []);

  startPlaybackRef.current = (source, position) => {
    void startPlayback(source, position);
  };

  const play = useCallback(
    (slug: string, source: PlaySource = 'bar') => {
      // Scheduled releases play fine on dev previews; in production the gated
      // slug is filtered out of musicTracks, so the lookup fails.
      const track = musicTracks.find((item) => item.slug === slug);
      if (!track) return;
      const audio = audioRef.current;
      if (!audio) return;
      playSourceRef.current = source;
      setCurrentSlug(slug);
      const resume = loadTrack(track);
      // loadTrack returns the resume position only when it just attached a
      // source; a cued-but-unstarted track keeps its position in pendingSeek.
      void startPlayback(source, resume === null ? pendingSeekRef.current : resume);
    },
    [loadTrack, startPlayback]
  );

  const playFromList = useCallback(
    (listSlugs: string[], slug: string) => {
      if (!listSlugs.includes(slug)) return;
      setQueue(listSlugs);
      setShuffleState(false);
      window.localStorage.setItem(SHUFFLE_KEY, '0');
      play(slug);
    },
    [play]
  );

  playRef.current = play;

  const cue = useCallback(
    (slug: string) => {
      // Locked tracks cue normally on dev; in prod the slug is gone from the
      // manifest view, so this is a no-op there anyway.
      const track = musicTracks.find((item) => item.slug === slug);
      if (!track) return;
      const audio = audioRef.current;
      if (!audio) return;
      didCueRef.current = true;
      setCurrentSlug(slug);
      loadTrack(track);
      setIsPlaying(false);
    },
    [loadTrack]
  );

  const toggle = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !audio.getAttribute('src')) return;
    // The ELEMENT is the source of truth here, never React state: after an app
    // switch the two can disagree for a moment, and reading React state is what
    // used to start a second playback on top of the one already sounding.
    if (!audio.paused) {
      audio.pause();
      isPlayingRef.current = false;
      setIsPlaying(false);
      return;
    }
    void startPlayback(playSourceRef.current, pendingSeekRef.current);
  }, [startPlayback]);

  // Auto-advance when a track ends, honoring repeat mode.
  const handleEnded = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    // Guard against double 'ended' dispatches (see onEnded handler): the
    // browser can emit the event twice in quick succession when decoding the
    // final MP3 frames — Xing/LAME gapless metadata, trailing ID3v1, or VBR
    // tail padding can make the demuxer reach EOS more than once. Without
    // this, each dispatch fires handleEnded and 'repeat one' restarts the
    // track twice, producing overlapping audio.
    audio.dataset.hmEndedHandled = '1';
    // The track finished — its listening position is spent. Clear it so a
    // later visit to this track's page starts fresh instead of resuming at
    // the final seconds.
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem(LAST_POS_KEY);
    }
    if (repeatRef.current === 'one') {
      void startPlayback('auto', 0);
      return;
    }
    const q = queueRef.current;
    const idx = q.indexOf(currentSlugRef.current || '');
    const nextSlug = idx !== -1 ? q[idx + 1] : q[0];
    if (nextSlug && nextSlug !== currentSlugRef.current) {
      playRef.current(nextSlug);
      return;
    }
    if (repeatRef.current === 'all' && q.length > 0 && q[0]) {
      playRef.current(q[0]);
      return;
    }
    setIsPlaying(false);
    audio.currentTime = 0;
    setCurrentTime(0);
  }, [startPlayback]);

  const next = useCallback(() => {
    const q = queueRef.current;
    if (q.length === 0) return;
    const idx = q.indexOf(currentSlugRef.current || '');
    playRef.current(q[(idx + 1) % q.length]);
  }, []);

  const previous = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || currentSlugRef.current === null) return;
    if (audio.currentTime > 3) {
      audio.currentTime = 0;
      setCurrentTime(0);
      return;
    }
    const q = queueRef.current;
    if (q.length === 0) return;
    const idx = q.indexOf(currentSlugRef.current || '');
    playRef.current(q[(idx - 1 + q.length) % q.length]);
  }, []);

  const seek = useCallback((seconds: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = seconds;
    setCurrentTime(seconds);
  }, []);

  const setVolume = useCallback((value: number) => {
    const audio = audioRef.current;
    const clamped = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 1));
    setVolumeState(clamped);
    if (audio) {
      audio.volume = clamped;
      if (clamped > 0 && audio.muted) {
        audio.muted = false;
        setMutedState(false);
        window.localStorage.setItem(MUTE_KEY, '0');
      }
    }
    if (typeof window !== 'undefined') window.localStorage.setItem(VOLUME_KEY, String(clamped));
  }, []);

  const toggleMute = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const nextMuted = !audio.muted;
    audio.muted = nextMuted;
    setMutedState(nextMuted);
    window.localStorage.setItem(MUTE_KEY, nextMuted ? '1' : '0');
  }, []);

  const toggleShuffle = useCallback(() => {
    const nextShuffle = !shuffle;
    setShuffleState(nextShuffle);
    setQueue(buildQueue(currentSlugRef.current, nextShuffle));
    window.localStorage.setItem(SHUFFLE_KEY, nextShuffle ? '1' : '0');
  }, [shuffle, buildQueue]);

  const cycleRepeat = useCallback(() => {
    setRepeatState((prev) => {
      const mode: RepeatMode = prev === 'off' ? 'all' : prev === 'all' ? 'one' : 'off';
      window.localStorage.setItem(REPEAT_KEY, mode);
      return mode;
    });
  }, []);

  const close = useCallback(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
    setIsPlaying(false);
    setCurrentSlug(null);
    setCurrentTime(0);
    setDuration(0);
    pendingSeekRef.current = null;
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem(LAST_TRACK_KEY);
      window.localStorage.removeItem(LAST_POS_KEY);
    }
  }, []);

  const value = useMemo<MusicPlayerContextValue>(
    () => ({
      tracks: musicTracks,
      queue,
      currentTrack,
      isPlaying,
      currentTime,
      duration,
      volume,
      muted,
      shuffle,
      repeat,
      play,
      playFromList,
      cue,
      toggle,
      next,
      previous,
      seek,
      setVolume,
      toggleMute,
      toggleShuffle,
      cycleRepeat,
      close,
    }),
    [
      queue,
      currentTrack,
      isPlaying,
      currentTime,
      duration,
      volume,
      muted,
      shuffle,
      repeat,
      play,
      playFromList,
      cue,
      toggle,
      next,
      previous,
      seek,
      setVolume,
      toggleMute,
      toggleShuffle,
      cycleRepeat,
      close,
    ]
  );

  return (
    <MusicPlayerContext.Provider value={value}>
      {children}
      <audio
        ref={audioRef}
        preload="none"
        onTimeUpdate={(event) => {
          const time = event.currentTarget.currentTime;
          setCurrentTime(time);
          // Persist listening position at most every 5 seconds.
          if (Math.abs(time - lastSavedPosRef.current) >= 5) {
            lastSavedPosRef.current = time;
            window.localStorage.setItem(LAST_POS_KEY, String(Math.floor(time)));
          }
        }}
        onLoadedMetadata={(event) => {
          const audio = event.currentTarget;
          setDuration(audio.duration || 0);
          if (pendingSeekRef.current !== null) {
            const target = pendingSeekRef.current;
            pendingSeekRef.current = null;
            if (Number.isFinite(audio.duration) && target <= audio.duration) {
              audio.currentTime = target;
              setCurrentTime(target);
            }
          }
        }}
        onPlay={(event) => {
          // A 'play' event while hidden is the OS resurrecting suspended media
          // after an app switch — kill it instantly per the no-autoplay rule;
          // the visibility-guard below backstops it on restore.
          // Except when WE just asked for this playback: mobile browsers can
          // report "hidden" for a beat while the page is back on screen, and
          // killing the reader's own tap is how a single tap turns into two.
          const selfStarted = Date.now() - lastStartRef.current < 2000;
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden' && !selfStarted) {
            event.currentTarget.pause();
            setIsPlaying(false);
            return;
          }
          isPlayingRef.current = true;
          setIsPlaying(true);
          // Fires only when sound actually starts — autoplay-blocked cues stay
          // paused and never count. Debounced so pause→resume on the same track
          // doesn't double-count.
          const audio = event.currentTarget;
          if (audio.dataset.hmPlayCounted !== currentTrackRef.current?.slug) {
            audio.dataset.hmPlayCounted = currentTrackRef.current?.slug || '';
            firePlayEvent(playSourceRef.current);
          }
        }}
        onPause={() => {
          isPlayingRef.current = false;
          setIsPlaying(false);
        }}
        onSeeked={(event) => {
          // Lyrics read this state. After a resume the element may land on the
          // saved position a beat after playback starts, so snap the playhead to
          // the element's own clock the moment a seek settles — never let the
          // highlighted line run on a stale value.
          setCurrentTime(event.currentTarget.currentTime);
        }}
        onEnded={(event) => {
          const audio = event.currentTarget as HTMLAudioElement & { dataset: { hmPlayCounted?: string; hmEndedHandled?: string } };
          delete audio.dataset.hmPlayCounted;
          // Browsers occasionally dispatch 'ended' twice per playback
          // (double-EOS while draining the last MP3 frames). Coalesce them:
          // the second dispatch is only allowed through once a new load has
          // cleared the guard below.
          if (audio.dataset.hmEndedHandled) return;
          audio.dataset.hmEndedHandled = '1';
          handleEnded();
        }}
      />
    </MusicPlayerContext.Provider>
  );
};

export default MusicPlayerProvider;
