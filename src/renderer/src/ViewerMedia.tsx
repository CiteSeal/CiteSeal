import { type RefObject, useCallback, useRef, useState } from 'react';
import type { ViewedDocument } from '../../shared/types';
import { clock } from '../../shared/time';
import { FrameStage } from './ViewerPanel';

// How a video or a sound recording is drawn on the review screen: the player, its bar, and the frame captured from
// a video open over it. The speech transcript beside it is ViewerSpeech's; the frames' state is useFrames'.

type Grab = ViewedDocument['grabs'][number];

/**
 * The players and where they are: the video and the sound element, the whole second the recording is at, the transcript
 * pane that follows it, and the address the player keeps. That address is the one the recording started with: each
 * reading of the document is given a new one, and handing that to the player would start the recording over every
 * time something is saved.
 */
export function useRecording(doc: ViewedDocument | null) {
  const video = useRef<HTMLVideoElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  // The whole second only: the clock and the transcript's current line show nothing finer, and a player reports
  // its time about four times a second. Kept to the second, the review screen draws again once a second while a
  // recording plays, where it drew on every report (React skips a state set to the value it already has).
  const [now, setSecond] = useState(0);
  const setNow = useCallback((seconds: number) => setSecond(Math.floor(seconds)), []);
  /** The pane the recording's speech transcript scrolls in. */
  const speechPane = useRef<HTMLDivElement>(null);
  /** Where the speech transcript beside a recording was scrolled to last. */
  const speechScrolled = useRef({ left: 0, top: 0 });
  const played = useRef<{ id: string; url: string } | null>(null);
  if (doc?.media && played.current?.id !== doc.record.id) played.current = { id: doc.record.id, url: doc.media };
  const media = doc?.media ? played.current?.url : undefined;
  return { video, audio, now, setNow, speechPane, speechScrolled, media };
}

/**
 * A video with its bar: capture a frame, transcribe the speech, show subtitles. A captured frame opened over it
 * takes the player's place, and the player stays where it was left.
 */
export function VideoStage(props: {
  video: RefObject<HTMLVideoElement | null>;
  media?: string;
  /** The recording is there to capture from. */
  playable: boolean;
  now: number;
  onTime(seconds: number): void;
  onError(): void;
  openFrame?: Grab;
  picture?: string;
  readOnly: boolean;
  hot: string | null;
  fresh: string | null;
  onPickNote(noteId: string): void;
  onAddNote(frame: Grab, at: { x: number; y: number }): void;
  onBack(): void;
  onCapture(): void;
  /** Transcribing is offered. */
  canHear: boolean;
  onHear(): void;
  /** The transcript is shown beside the recording, so its lines can be laid over the video. */
  withSpeech: boolean;
  subtitles: boolean;
  onSubtitles(on: boolean): void;
}) {
  const { openFrame, readOnly } = props;
  /** Counts captures, so the shutter is drawn afresh for each. */
  const [shutter, setShutter] = useState(0);
  return (
    <div className="video-stage">
      <div className="stage-view">
        {/* Kept in place while a captured frame is open over it, so it is where it was left. */}
        <video
          ref={props.video}
          src={props.media}
          controls
          preload="metadata"
          crossOrigin="anonymous"
          hidden={Boolean(openFrame)}
          onTimeUpdate={(e) => props.onTime(e.currentTarget.currentTime)}
          onSeeked={(e) => props.onTime(e.currentTarget.currentTime)}
          onError={props.onError}
        />
        {openFrame && (
          <FrameStage
            grab={openFrame}
            picture={props.picture}
            readOnly={readOnly}
            hot={props.hot}
            fresh={props.fresh}
            onPick={props.onPickNote}
            onAdd={(x, y) => props.onAddNote(openFrame, { x, y })}
          />
        )}
        {/* The shutter: a brief flash over the picture as the frame is taken. */}
        {shutter > 0 && <span key={shutter} className="shutter" aria-hidden="true" />}
      </div>
      <div className="video-bar">
        {openFrame ? (
          <button onClick={props.onBack}>Back to the video</button>
        ) : (
          !readOnly && (
            <button
              id="capture-frame"
              className="primary"
              disabled={!props.playable}
              onClick={() => {
                setShutter((n) => n + 1);
                props.onCapture();
              }}
            >
              Capture this frame
            </button>
          )
        )}
        {!openFrame && props.canHear && (
          <button id="transcribe-speech" onClick={props.onHear}>
            Transcribe speech…
          </button>
        )}
        {!openFrame && props.withSpeech && (
          <button
            id="subtitles"
            aria-pressed={props.subtitles}
            title="Show the speech transcript's lines over the video as they are said"
            onClick={() => props.onSubtitles(!props.subtitles)}
          >
            {props.subtitles ? 'Hide subtitles' : 'Show subtitles'}
          </button>
        )}
        <span className="muted small">
          {openFrame
            ? readOnly
              ? 'A frame captured from the video.'
              : 'Click the picture to put a note on that spot.'
            : `At ${clock(props.now)}. A captured frame is kept as a picture with its moment and its own fingerprint; comment on it in the panel.`}
        </span>
      </div>
    </div>
  );
}

/** A sound recording: its screen is a video's without the picture, and its one action is to transcribe. */
export function SoundStage(props: {
  audio: RefObject<HTMLAudioElement | null>;
  media?: string;
  now: number;
  onTime(seconds: number): void;
  onError(): void;
  canHear: boolean;
  /** It has a transcript already, so Transcribe speech… is no longer the one thing to do. */
  transcribed: boolean;
  onHear(): void;
  withSpeech: boolean;
  readOnly: boolean;
}) {
  return (
    <div className="video-stage">
      <audio
        ref={props.audio}
        src={props.media}
        controls
        preload="metadata"
        onTimeUpdate={(e) => props.onTime(e.currentTarget.currentTime)}
        onSeeked={(e) => props.onTime(e.currentTarget.currentTime)}
        onError={props.onError}
      />
      <div className="video-bar">
        {props.canHear && (
          // The one thing to do with a recording that has no transcript yet.
          <button id="transcribe-speech" className={props.transcribed ? undefined : 'primary'} onClick={props.onHear}>
            Transcribe speech…
          </button>
        )}
        <span className="muted small">
          At {clock(props.now)}.
          {props.withSpeech &&
            !props.readOnly &&
            ' Highlights, findings and facts are made on the transcript, and keep the time the words were said.'}
        </span>
      </div>
    </div>
  );
}

/** Shown beside a recording whose speech has not been written out: what the transcript will be, and how to get it. */
export function NoTranscript({ canHear }: { canHear: boolean }) {
  return (
    <section className="spoken-pane none" aria-label="Speech transcript">
      <div className="spoken-pane-head">
        <div>
          <h2>Speech transcript</h2>
          <span className="muted small">
            {canHear
              ? 'What is said has not been written out yet. Press Transcribe speech… and the transcript is shown here, with a time on every line, following the recording as it plays.'
              : 'What is said in this recording has not been written out.'}
          </span>
        </div>
      </div>
    </section>
  );
}
