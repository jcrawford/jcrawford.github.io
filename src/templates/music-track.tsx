import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, PageProps } from 'gatsby';
import Layout from '../components/Layout';
import SEO from '../components/SEO';
import { trackBySlug, useMusicPlayer, type MusicTrack } from '../components/MusicPlayerProvider';
import Lyrics from '../components/Lyrics';
import KaraokeTheater from '../components/KaraokeTheater';
import lyricsIndex from '../data/music-lyrics.json';
import wordLyricsIndex from '../data/music-word-lyrics.json';
import musicTrackPlays from '../data/music-track-plays.json';
import { activeLineIndex, parseLrc, type LyricLine } from '../utils/lrc';
import { onCoverError } from '../utils/coverFallback';
import { gateStateFor, type GateState } from '../utils/releaseGate';
import '../styles/music.css';

interface MusicTrackContext {
  slug: string;
}

const formatDuration = (seconds: number): string => {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  const mins = Math.floor(seconds / 60);
  const secs = Math.round(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
};

/**
 * /music/<slug>/ — song page with an optional fullscreen karaoke view.
 *
 * Play/Pause drives normal playback; the "Open karaoke view" button opens the
 * fullscreen theater (huge synced lyrics with word-level fill, transport
 * controls) as an explicit user action on any device.
 */
const MusicTrackPage: React.FC<PageProps<Record<string, never>, MusicTrackContext>> = ({ pageContext }) => {
  const track: MusicTrack | undefined = trackBySlug(pageContext.slug);
  const { cue, play, toggle, seek, currentTime, currentTrack, isPlaying } = useMusicPlayer();
  const [linkCopied, setLinkCopied] = useState(false);
  const [theaterOpen, setTheaterOpen] = useState(false);
  const gateState: GateState = gateStateFor(pageContext.slug);

  const lrcTracks = (lyricsIndex as { tracks?: Record<string, string> }).tracks || {};
  const wordTracks = (wordLyricsIndex as { tracks?: Record<string, LyricLine[]> }).tracks || {};
  // Word-level timings win; plain LRC is the fallback; the ID3 lyrics tag is last.
  const timedLines = useMemo<LyricLine[]>(() => {
    if (!track) return [];
    const wordLines = wordTracks[track.slug];
    if (wordLines && wordLines.length > 0) return wordLines;
    return parseLrc(lrcTracks[track.slug]);
  }, [track, lrcTracks, wordTracks]);

  // Song pages load the track paused. The page's Play/Pause button and the
  // persistent player bar take it from there — no autonomous playback.
  const startedRef = useRef(false);
  useEffect(() => {
    if (!track || startedRef.current) return;
    startedRef.current = true;
    cue(track.slug);
  }, [track, cue]);

  if (!track) {
    return (
      <Layout>
        <div className="hm-container hm-music">
          <h1 className="hm-music-title">Track not found</h1>
          <p>
            <Link to="/music/">Back to all music</Link>
          </p>
        </div>
      </Layout>
    );
  }

  // Locked previews play and highlight like any other song — the lock is only
  // a badge. This guard exists because prod never builds this route.
  const isCurrent = currentTrack?.slug === track.slug;
  const activeIndex = isCurrent ? activeLineIndex(timedLines, currentTime) : -1;
  const theaterCover = track.covers?.['800']?.jpg || track.covers?.['400']?.jpg || '';
  const releaseDate = track.releaseAt
    ? new Date(track.releaseAt).toLocaleString('en-US', {
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        timeZoneName: 'short',
      })
    : null;

  // Play count from build-time GA4 data
  const playCount = (musicTrackPlays as { counts?: Record<string, number> }).counts?.[track.slug] || 0;

  // Scheduled release, dev preview: the page renders the full experience with a
  // lock badge — play, lyrics, karaoke all work locally so the song can be
  // checked before release. The badge is a visual marker only ("this is not on
  // production yet"); production builds never create this route.
  if (gateState === 'preview') {
    return (
      <Layout>
        <div className="hm-container hm-music hm-music-single">
          <nav className="hm-gallery-breadcrumb" aria-label="Breadcrumb">
            <Link to="/music/">Music</Link>
            <span className="hm-breadcrumb-separator">›</span>
            <span>{track.title}</span>
          </nav>

          <header className="hm-music-single-head">
            <img
              className="hm-music-single-cover"
              src={track.covers?.['800']?.jpg || track.covers?.['400']?.jpg || ''}
              alt={`${track.title} cover art`}
              width={320}
              height={320}
              loading="lazy"
              onError={onCoverError}
            />
            <div className="hm-music-single-meta">
              <p className="hm-music-eyebrow">Song · Not on production yet</p>
              <h1 className="hm-music-title">{track.title}</h1>
              <p className="hm-music-single-sub">
                {track.artist}
                {track.album ? ` · ${track.album}` : ''}
                {track.year ? ` · ${track.year}` : ''}
                {track.duration ? ` · ${formatDuration(track.duration)}` : ''}
              </p>
              <div className="hm-music-single-actions">
                <button
                  type="button"
                  className="hm-cta-btn hm-music-single-play"
                  onClick={() => {
                    if (isCurrent) toggle();
                    else play(track.slug, 'song-page');
                  }}
                >
                  {isCurrent && isPlaying ? '❚❚ Pause' : '▶ Play'}
                </button>
                {timedLines.length > 0 && (
                  <button
                    type="button"
                    className="hm-music-single-share"
                    onClick={() => setTheaterOpen(true)}
                  >
                    Open karaoke view
                  </button>
                )}
              </div>
              <div className="hm-music-lock-card" role="status">
                <span className="hm-music-lock-icon" aria-hidden="true">
                  🔒
                </span>
                <div>
                  <p className="hm-music-lock-title">Scheduled release — not on production yet</p>
                  {releaseDate && <p className="hm-music-lock-date">{releaseDate}</p>}
                </div>
              </div>
            </div>
          </header>

          <section className="hm-music-single-details" aria-label="Track details">
            <h2 className="hm-music-details-title">Track details</h2>
            <dl className="hm-music-details-grid">
              {track.createdAt && (
                <>
                  <dt>Created</dt>
                  <dd>
                    {new Date(track.createdAt).toLocaleDateString('en-US', {
                      year: 'numeric',
                      month: 'long',
                      day: 'numeric',
                      timeZone: 'UTC',
                    })}
                  </dd>
                </>
              )}
              <dt>Artist</dt>
              <dd>{track.artist}</dd>
              <dt>Album</dt>
              <dd>{track.album}</dd>
              {track.year && (
                <>
                  <dt>Year</dt>
                  <dd>{track.year}</dd>
                </>
              )}
              <dt>Length</dt>
              <dd>{formatDuration(track.duration)}</dd>
              {track.format?.codec && (
                <>
                  <dt>Format</dt>
                  <dd>
                    {track.format.codec}
                    {track.format.sampleRate ? ` · ${track.format.sampleRate.toLocaleString('en-US')} Hz` : ''}
                  </dd>
                </>
              )}
              {track.format?.bitrateKbps ? (
                <>
                  <dt>Bitrate</dt>
                  <dd>{track.format.bitrateKbps.toLocaleString('en-US')} kbps</dd>
                </>
              ) : null}
              {track.format?.lossless && (
                <>
                  <dt>Quality</dt>
                  <dd>Lossless</dd>
                </>
              ) : null}
            </dl>
          </section>

          {(timedLines.length > 0 || track.lyrics) && (
            <section className="hm-music-single-lyrics" aria-label="Lyrics">
              <h2 className="hm-music-details-title">Lyrics</h2>
              <Lyrics
                lines={timedLines}
                staticText={track.lyrics ?? ''}
                activeIndex={isCurrent ? activeIndex : -1}
                currentTime={isCurrent ? currentTime : -1}
                isActive={isCurrent}
                onSeek={seek}
                onPlay={() => {
                  if (!isCurrent) play(track.slug, 'song-page');
                  else if (!isPlaying) toggle();
                }}
              />
            </section>
          )}

          <p className=\"hm-music-back\">\n            <Link to=\"/music/\">← All music</Link>\n          </p>
        </div>

        {theaterOpen && timedLines.length > 0 && (
          <KaraokeTheater
            lines={timedLines}
            coverUrl={theaterCover}
            title={track.title}
            artist={track.artist}
            onClose={() => setTheaterOpen(false)}
          />
        )}
      </Layout>
    );
  }

  return (
    <Layout>
      <div className="hm-container hm-music hm-music-single">
        <nav className="hm-gallery-breadcrumb" aria-label="Breadcrumb">
          <Link to="/music/">Music</Link>
          <span className="hm-breadcrumb-separator">›</span>
          <span>{track.title}</span>
        </nav>

        <header className="hm-music-single-head">
          <img
            className="hm-music-single-cover"
            src={track.covers?.['800']?.jpg || track.covers?.['400']?.jpg || ''}
            alt={`${track.title} cover art`}
            width={320}
            height={320}
            loading="lazy"
            onError={onCoverError}
          />
          <div className="hm-music-single-meta">
            <p className="hm-music-eyebrow">Song</p>
            <h1 className="hm-music-title">{track.title}</h1>
            <p className="hm-music-single-sub">
              {track.artist}
              {track.album ? ` · ${track.album}` : ''}
              {track.year ? ` · ${track.year}` : ''}
              {track.duration ? ` · ${formatDuration(track.duration)}` : ''}
            </p>
            <div className="hm-music-single-actions">
              <button
                type="button"
                className="hm-cta-btn hm-music-single-play"
                onClick={() => {
                  if (isCurrent) toggle();
                  else play(track.slug, 'song-page');
                }}
              >
                {isCurrent && isPlaying ? '❚❚ Pause' : '▶ Play'}
              </button>
              <button
                type="button"
                className="hm-music-single-share"
                onClick={() => {
                  const url = `${window.location.origin}/music/${track.slug}/`;
                  if (navigator.share) {
                    navigator.share({ title: track.title, url }).catch(() => {});
                  } else {
                    navigator.clipboard.writeText(url);
                  }
                  setLinkCopied(true);
                  window.setTimeout(() => setLinkCopied(false), 2000);
                }}
              >
                {linkCopied ? 'Link copied ✓' : 'Copy link'}
              </button>
              {timedLines.length > 0 && (
                <button
                  type="button"
                  className="hm-music-single-share"
                  onClick={() => setTheaterOpen(true)}
                >
                  Open karaoke view
                </button>
              )}
            </div>
            {playCount > 0 && (
              <p className="hm-music-single-plays">{playCount.toLocaleString()} plays</p>
            )}
          </div>
        </header>

        <section className="hm-music-single-details" aria-label="Track details">
          <h2 className=\"hm-music-details-title\">Track details</h2>
          <dl className=\"hm-music-details-grid\">\n            {track.createdAt && (\n              <>\n                <dt>Created</dt>\n                <dd>\n                {new Date(track.createdAt).toLocaleDateString('en-US', { \n                  year: 'numeric', \n                  month: 'long', \n                  day: 'numeric', \n                  timeZone: 'UTC' \n                })}</dd>\n              </>\n            )}\n            <dt>Artist</dt>\n            <dd>{track.artist}</dd>\n            <dt>Album</dt>\n            <dd>{track.album}</dd>\n            {track.year && (\n              <>\n                <dt>Year</dt>\n                <dd>{track.year}</dd>\n              </>\n            )}\n            <dt>Length</dt>\n            <dd>{formatDuration(track.duration)}</dd>\n            {track.format?.codec && (\n              <>\n                <dt>Format</dt>\n                <dd>\n                  {track.format.codec}\n                  {track.format.sampleRate ? ` · ${track.format.sampleRate.toLocaleString('en-US')} Hz` : ''}\n                </dd>\n              </>\n            )}\n            {track.format?.bitrateKbps ? (\n              <>\n                <dt>Bitrate</dt>\n                <dd>{track.format.bitrateKbps.toLocaleString('en-US')} kbps</dd>\n                </>\n              ) : null}\n            {track.format?.lossless && (\n              <>\n                <dt>Quality</dt>\n                <dd>Lossless</dd>\n              </>\n            ) : null}\n          </dl>\n        </section>\n\n        {(timedLines.length > 0 || track.lyrics) && (\n          <section className=\"hm-music-single-lyrics\" aria-label=\"Lyrics\">\n            <h2 className=\"hm-music-details-title\">Lyrics</h2>\n            <Lyrics\n              lines={timedLines}\n              staticText={track.lyrics ?? ''}\n              activeIndex={isCurrent ? activeIndex : -1}\n              currentTime={isCurrent ? currentTime : -1}\n              isActive={isCurrent}\n              onSeek={seek}\n              onPlay={() => {\n                if (!isCurrent) play(track.slug, 'song-page');\n                else if (!isPlaying) toggle();\n              }}\n            />\n          </section>\n        )}\n\n        <p className=\"hm-music-back\">\n          <Link to=\"/music/\">← All music</Link>\n        </p>\n      </div>\n\n      {theaterOpen && timedLines.length > 0 && (\n        <KaraokeTheater\n          lines={timedLines}\n          coverUrl={theaterCover}\n          title={track.title}\n          artist={track.artist}\n          onClose={() => setTheaterOpen(false)}\n        />\n      )}\n    </Layout>\n  );\n};\n\nexport default MusicTrackPage;\n\nimport { HeadFC } from 'gatsby';\n\nexport const Head: HeadFC<Record<string, never>, MusicTrackContext> = ({ pageContext }) => {\n  const track = trackBySlug(pageContext.slug);\n  const cover = track?.covers?.['800']?.jpg;\n\n  return (\n    <SEO\n      title={track ? `${track.title} — Music` : 'Music'}\n      description={\n        track\n        ? `Listen to ${track.title} by ${track.artist}${track.album ? ` · ${track.album}` : ''}.`\n        : 'Songs by Joseph Crawford.'\n      }\n      image={cover}\n      pathname={track ? `/music/${track.slug}/` : '/music/'}\n      siteMetadata={{\n        title: 'Joseph Crawford',\n        description:\n          'Software engineering, AI tools, and homebrewing — written by Joseph Crawford, a developer building web applications and making mead in Vermont.',\n        siteUrl: 'https://josephcrawford.com',\n      }}\n    />\n  );\n};