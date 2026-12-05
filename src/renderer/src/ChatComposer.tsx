import { useEffect, useRef, useState } from 'react';
import {
  ACCESS_LABEL,
  accessOf,
  fitThinking,
  missingKey,
  SCREENS_LABEL,
  screensInput,
  thinkingStops,
} from '../../shared/providers';
import { seesPictures } from '../../shared/vision';
import type { Chat, ModelProfile, ProviderModels, QueuedMessage, Thinking } from '../../shared/types';
import { BETWEEN_MESSAGES_SHARE } from '../../shared/context';
import type { Section } from './Settings';
import { AccessMark, Icon } from './ui';
import { MentionArea, type MentionDoc, type MentionPerson } from './Mention';
import { shownMentions } from '../../shared/mentions';

// The message box of a session: the text, the files just added, the model that answers and how hard
// it thinks, and the messages waiting their turn above it.

const times = (n: number) => `${n} ${n === 1 ? 'time' : 'times'}`;

/** What is known about a profile, in a line: who can read what it is sent, whether its provider screens it, and how often it refused here. */
function profileTraits(p: ModelProfile, refused: number | undefined): string {
  return [
    ACCESS_LABEL[accessOf(p)].toLowerCase(),
    screensInput(p) || refused ? SCREENS_LABEL.toLowerCase() : null,
    refused ? `refused text ${times(refused)} in this project` : null,
    missingKey(p) ? 'needs its API key' : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * The model menu in the message box: the model profile at the top (click it to switch), the models that
 * provider offers below, and how hard the model thinks at the bottom.
 */
function ModelMenu(props: {
  profiles: ModelProfile[];
  profileId: string;
  modelId: string;
  offered: ProviderModels[];
  thinking: Thinking;
  visionModels?: Record<string, boolean>;
  /** By profile id, how many times its provider refused text in this project. */
  refusals?: Record<string, number>;
  /** Bumped to open the menu at the list of profiles, from outside it. */
  chooseProfile?: number;
  onProfile(id: string, model: string): void;
  onThinking(level: Thinking): void;
}) {
  const [open, setOpen] = useState(false);
  const [choosingProvider, setChoosingProvider] = useState(false);
  const [query, setQuery] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const picked = props.profiles.find((p) => p.id === props.profileId);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  useEffect(() => {
    if (!open) {
      setChoosingProvider(false);
      setQuery('');
    }
  }, [open]);
  useEffect(() => {
    if (!props.chooseProfile) return;
    setOpen(true);
    setChoosingProvider(true);
  }, [props.chooseProfile]);

  const modelsOf = (p: ModelProfile) => {
    const listed = props.offered.find((o) => o.profileId === p.id)?.models ?? [p.model];
    return p.id === props.profileId && props.modelId && !listed.includes(props.modelId)
      ? [props.modelId, ...listed]
      : listed;
  };
  const models = picked ? modelsOf(picked).filter((m) => m.toLowerCase().includes(query.trim().toLowerCase())) : [];
  // The slider runs from no thinking to the most this model does, with only the levels it takes in between.
  // The level chosen is kept as asked; a model without it shows the nearest one it has.
  const current = picked ? { ...picked, model: props.modelId || picked.model } : undefined;
  const stops = current ? thinkingStops(current) : [];
  const fitted = current ? fitThinking(current, props.thinking) : props.thinking;
  const at = Math.max(
    0,
    stops.findIndex((s) => s.level === fitted),
  );
  const label = stops[at]?.label ?? 'Default';
  const fixed = stops.length < 2;

  return (
    <div className="model-menu-wrap" ref={box}>
      <button
        className="model-pick"
        aria-haspopup="dialog"
        aria-expanded={open}
        title={[
          'The model that answers the next message, and how hard it thinks.',
          picked &&
            (screensInput(picked) ??
              (props.refusals?.[picked.id] ? `${picked.name}'s provider screens what it is sent.` : null)),
        ]
          .filter(Boolean)
          .join(' ')}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="ai" size={14} />
        <span className="model-pick-name">{props.modelId || picked?.model || 'Choose a model'}</span>
        <span className="model-pick-think">
          · {fitted === 'off' ? 'no thinking' : `thinking ${label.toLowerCase()}`}
        </span>
      </button>
      {open && (
        <div className="model-menu" role="dialog" aria-label="Model and thinking">
          <div className="mm-caption" id="mm-profile-label">
            Model profile
          </div>
          <button
            className="mm-provider"
            aria-expanded={choosingProvider}
            title={props.profiles.length > 1 ? 'Switch to another model profile' : undefined}
            onClick={() => setChoosingProvider((c) => !c)}
          >
            <span className="mm-row-text">
              <span className="mm-provider-name" id="mm-profile-name">
                {picked?.name ?? 'Choose a model profile'}
              </span>
              {picked && <span className="mm-row-note">{profileTraits(picked, props.refusals?.[picked.id])}</span>}
            </span>
            <span className="mm-provider-change">{choosingProvider ? 'Back' : 'Change'}</span>
            <span className={`mm-chevron${choosingProvider ? ' open' : ''}`}>
              <Icon name="chevron" size={14} />
            </span>
          </button>
          <div className="mm-sep" />
          {choosingProvider ? (
            <div className="mm-list" role="group" aria-label="Model profile">
              {props.profiles.map((p) => (
                <button
                  key={p.id}
                  aria-current={p.id === props.profileId ? 'true' : undefined}
                  className="mm-row"
                  onClick={() => {
                    props.onProfile(p.id, p.id === props.profileId ? props.modelId || p.model : p.model);
                    setChoosingProvider(false);
                  }}
                >
                  <span className="mm-row-text">
                    <span className="mm-row-name">{p.name}</span>
                    <span className="mm-row-note" title={screensInput(p) ?? undefined}>
                      {profileTraits(p, props.refusals?.[p.id])}
                    </span>
                  </span>
                  {p.id === props.profileId && (
                    <span className="mm-check">
                      <Icon name="check" size={14} />
                    </span>
                  )}
                </button>
              ))}
            </div>
          ) : (
            <>
              <div className="mm-search">
                <Icon name="search" size={14} />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search models…"
                  aria-label="Search models"
                  autoFocus
                />
              </div>
              <div className="mm-list" role="group" aria-label="Model">
                {models.length === 0 && <div className="mm-empty">No model matches.</div>}
                {picked &&
                  models.map((m) => {
                    const current = m === (props.modelId || picked.model);
                    return (
                      <button
                        key={m}
                        aria-current={current ? 'true' : undefined}
                        className="mm-row"
                        onClick={() => {
                          props.onProfile(picked.id, m);
                          setOpen(false);
                        }}
                      >
                        <span className="mm-row-name">{m}</span>
                        {seesPictures({ ...picked, model: m }, props.visionModels) && (
                          <span className="badge keep-case mm-vision">Vision</span>
                        )}
                        {current && (
                          <span className="mm-check">
                            <Icon name="check" size={14} />
                          </span>
                        )}
                      </button>
                    );
                  })}
              </div>
            </>
          )}
          <div className="mm-sep" />
          <div
            className="mm-think"
            title={
              fixed
                ? fitted === 'off'
                  ? 'This model does not think before answering.'
                  : 'This model always thinks and takes no level.'
                : fitted === 'off'
                  ? 'Answers sooner. Models that cannot stop thinking use their lowest setting instead.'
                  : 'Thinks before answering: slower, better on hard questions. What it writes while thinking is kept with the answer and in the audit log.'
            }
          >
            <div className="mm-think-head">
              <span>Thinking</span>
              <strong>{label}</strong>
            </div>
            {!fixed && (
              <input
                type="range"
                min={0}
                max={stops.length - 1}
                step={1}
                value={at}
                aria-label="How hard the model thinks"
                aria-valuetext={label}
                // No fill at the bottom stop; otherwise up to the thumb's right edge.
                style={{
                  ['--fill' as string]: at === 0 ? '0px' : `calc(18px + (100% - 18px) * ${at / (stops.length - 1)})`,
                }}
                onChange={(e) => props.onThinking(stops[Number(e.target.value)].level)}
              />
            )}
            {!fixed && stops.length > 2 && (
              <div className="mm-ticks" aria-hidden="true">
                <span>{stops[0].level === 'off' ? 'None' : stops[0].label}</span>
                <span>{stops[stops.length - 1].label}</span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

const tokens = (n: number) =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1_000 ? `${Math.round(n / 1_000)}k` : String(n);

/** Where the model's context size comes from, said once, for the line under the gauge. */
const WINDOW_FROM: Record<NonNullable<Chat['context']>['windowFrom'], (size: string) => string> = {
  set: (size) => `${size} is the context size set for this model.`,
  listed: (size) => `${size} is the context size the provider lists for this model.`,
  assumed: (size) => `${size} is assumed from the model's name.`,
  unknown: (size) => `Nothing is known about this model's context size, so ${size} is assumed.`,
};

/**
 * How full the session is for its model: a ring that fills as the session grows toward the size at which it is
 * summarized, and empties when it has been. Click it for a gauge of the model's whole context, with the point at
 * which the session is summarized marked on it, where those figures come from, and to have it summarized now.
 */
function ContextMeter({
  context,
  running,
  nothingNew,
  onCompact,
  openSettings,
}: {
  context: NonNullable<Chat['context']>;
  running: boolean;
  nothingNew?: 'empty' | 'summarized';
  onCompact(): void;
  openSettings?(at: Section): void;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  const share = Math.min(1, context.used / context.limit);
  const percent = Math.round(share * 100);
  // Past this the next message is summarized before it is answered: the same point the assistant goes by.
  const soon = share >= BETWEEN_MESSAGES_SHARE;
  const canCompact = !nothingNew;
  const window = Math.max(context.window, context.limit);
  const R = 6.5;
  const round = 2 * Math.PI * R;
  const what = `This session is at ${percent}% of the size where it is summarized for the model`;
  return (
    <div className="context-wrap" ref={box}>
      <button
        className={`context-meter${soon ? ' near' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={what}
        title={what}
        onClick={() => setOpen((o) => !o)}
      >
        <svg width={16} height={16} viewBox="0 0 16 16" aria-hidden="true">
          <circle className="context-ring-track" cx={8} cy={8} r={R} />
          <circle
            className="context-ring-fill"
            cx={8}
            cy={8}
            r={R}
            strokeDasharray={`${share * round} ${round}`}
            transform="rotate(-90 8 8)"
          />
        </svg>
        <span>{percent}%</span>
      </button>
      {open && (
        <div className={`context-pop${soon ? ' near' : ''}`} role="dialog" aria-labelledby="context-pop-title">
          <div className="context-read">
            <div className="context-pop-head">
              <span id="context-pop-title">Session size</span>
              <span className="context-pop-count">
                <strong>{tokens(context.used)}</strong> of {tokens(context.limit)} tokens
              </span>
            </div>
            {/* The track is the model's whole context; the tick marks where the session is summarized. */}
            <div
              className="context-gauge"
              aria-hidden="true"
              style={
                {
                  '--used': Math.min(1, context.used / window),
                  '--at': context.limit / window,
                } as React.CSSProperties
              }
            >
              <span className="context-gauge-fill" />
              <span className="context-gauge-mark" />
            </div>
            <div className="context-scale">
              <span className="context-scale-at">Summarized at {tokens(context.limit)}</span>
              <span>{tokens(window)} context</span>
            </div>
            <p className="context-pop-source">
              {WINDOW_FROM[context.windowFrom](tokens(window))}{' '}
              {openSettings && (
                <button
                  className="link"
                  onClick={() => {
                    setOpen(false);
                    openSettings('AI models');
                  }}
                >
                  Change it in Settings
                </button>
              )}
            </p>
          </div>
          {soon && canCompact && (
            <p className="context-pop-soon">The next message you send starts with a summary of the session.</p>
          )}
          <p>
            Every message sends the model the whole session. At {tokens(context.limit)} tokens, about{' '}
            {tokens(context.limit * 0.75)} words, it writes a summary and works from that. Nothing is removed from the
            session, and the model reads a page again before quoting it.
          </p>
          <div className="context-pop-act">
            <button
              className="small"
              disabled={!canCompact}
              onClick={() => {
                setOpen(false);
                onCompact();
              }}
            >
              {running ? 'Summarize after this answer' : 'Summarize now'}
            </button>
            {nothingNew ? (
              <span>{nothingNew === 'summarized' ? 'Already summarized.' : 'Nothing to summarize yet.'}</span>
            ) : (
              <span className="context-pop-when">
                <span>Takes a minute or so.</span>
                <span>
                  Or send <code>/compact</code>.
                </span>
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Messages waiting for the assistant to finish, oldest first, between the conversation and the box.
 * After a stop they stay put until sent on or removed, so a stop is never undone by the queue.
 */
export function QueuedList({
  queue,
  running,
  removable,
  onRemove,
  onResume,
}: {
  queue: QueuedMessage[];
  running: boolean;
  removable: boolean;
  onRemove(id: string): void;
  onResume(): void;
}) {
  return (
    <section className="queued" aria-label="Queued messages">
      <header className="queued-head">
        <span>
          {running ? `Queued · sent when the answer is finished` : 'Queued · paused after you stopped the assistant'}
        </span>
        {!running && (
          <button className="small" onClick={onResume}>
            Send now
          </button>
        )}
      </header>
      <ol>
        {queue.map((m, i) => (
          <li key={m.id}>
            <span className="queued-n" aria-hidden="true">
              {i + 1}
            </span>
            <span className="queued-text">{shownMentions(m.text)}</span>
            {removable && (
              <button
                className="icon-btn ghost"
                aria-label="Remove from the queue"
                title="Remove from the queue"
                onClick={() => onRemove(m.id)}
              >
                <Icon name="close" size={13} />
              </button>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

/**
 * Where a message is written. The same box sits at the bottom of a new review and of a running
 * one: the text, then one row with "add files", the model that will answer, and send.
 */
export function Composer(props: {
  value: string;
  placeholder: string;
  running: boolean;
  autoFocus?: boolean;
  profiles: ModelProfile[];
  profileId: string;
  modelId: string;
  offered: ProviderModels[];
  attached: string[];
  onChange(text: string): void;
  onSend(): void;
  onStop(): void;
  onProfile(id: string, model: string): void;
  onAttach(): void;
  onDetach(name: string): void;
  openSettings(at: Section): void;
  thinking: Thinking;
  onThinking(level: Thinking): void;
  visionModels?: Record<string, boolean>;
  /** How full the session is for its model, and how to have it summarized now. Absent before a session exists. */
  context?: Chat['context'];
  /** By profile id, how many times its provider refused text in this project. */
  refusals?: Record<string, number>;
  /** What @ offers in the box: the project's documents, and the people in its who's who. */
  docs?: MentionDoc[];
  people?: MentionPerson[];
  /** The message about to be sent starts the session: a profile that refused text here is pointed out first. */
  starting?: boolean;
  /** The project's backup reader (a profile id), and how to choose one: it reads what this model is refused. */
  backup?: string | null;
  onBackup?(profileId: string | null): void;
  /** The project's model for pictures (a profile name), for a session whose own model does not read them. */
  pictures?: string;
  nothingNew?: 'empty' | 'summarized';
  onCompact?(): void;
}) {
  const picked = props.profiles.find((p) => p.id === props.profileId);
  const lines = Math.min(10, Math.max(2, props.value.split('\n').length));
  const canSend = props.value.trim() !== '' && Boolean(picked);
  const [chooseProfile, setChooseProfile] = useState(0);
  const refused = picked ? (props.refusals?.[picked.id] ?? 0) : 0;
  const others = props.profiles.some((p) => p.id !== picked?.id && !missingKey(p));
  // A model whose provider screens what it is sent, or has refused here: another may read what it is refused.
  const screens = picked ? screensInput(picked) : null;
  const backupProfile = props.profiles.find((p) => p.id === props.backup && p.id !== picked?.id);
  const reader = backupProfile ?? props.profiles.find((p) => p.id !== picked?.id && !missingKey(p) && !screensInput(p));
  return (
    <div className="composer">
      {props.starting && picked && (refused > 0 || screens) && (
        <div className="composer-refused" role="note">
          <Icon name="alert" size={14} />
          <span>
            {refused > 0
              ? `${picked.name} refused text ${times(refused)} in this project. Its provider screens what it is sent; another model may read more. `
              : `${picked.name}'s provider screens what it is sent and may refuse pages for their content. `}
            {backupProfile ? (
              <>
                {backupProfile.name} reads what it refuses in this project.{' '}
                {props.onBackup && (
                  <button className="link" onClick={() => props.onBackup!(null)}>
                    Stop
                  </button>
                )}
              </>
            ) : (
              reader &&
              props.onBackup && (
                <button className="link" onClick={() => props.onBackup!(reader.id)}>
                  Have {reader.name} read what it refuses
                </button>
              )
            )}
            {others && (
              <>
                {' · '}
                <button className="link" onClick={() => setChooseProfile((n) => n + 1)}>
                  Choose another model
                </button>
              </>
            )}
          </span>
        </div>
      )}
      <div className="composer-box">
        <MentionArea
          className="composer-mention"
          rows={lines}
          value={props.value}
          placeholder={props.placeholder}
          autoFocus={props.autoFocus}
          ariaLabel="Message to the assistant"
          docs={props.docs ?? []}
          people={props.people ?? []}
          personLabel="In who's who"
          noneFound="No document read in this project, and no one in its who's who, has that in its name."
          onChange={props.onChange}
          onKeys={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (canSend) props.onSend();
            }
          }}
        />
        {props.attached.length > 0 && (
          <div className="chips">
            {props.attached.map((name) => (
              <span key={name} className="chip">
                <Icon name="file" size={13} /> {name}
                <button className="chip-x" aria-label={`Do not mention ${name}`} onClick={() => props.onDetach(name)}>
                  <Icon name="close" size={11} />
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="composer-bar">
          <button
            className="icon-btn"
            title="Add files from this computer. They stay on this computer."
            aria-label="Add files from this computer"
            onClick={props.onAttach}
          >
            <Icon name="plus" size={16} />
          </button>
          <ModelMenu
            profiles={props.profiles}
            profileId={props.profileId}
            modelId={props.modelId}
            offered={props.offered}
            thinking={props.thinking}
            visionModels={props.visionModels}
            refusals={props.refusals}
            chooseProfile={chooseProfile}
            onProfile={props.onProfile}
            onThinking={props.onThinking}
          />
          {picked && <AccessMark access={accessOf(picked)} />}
          <span className="grow" />
          {props.context && props.onCompact && (
            <ContextMeter
              context={props.context}
              running={props.running}
              nothingNew={props.nothingNew}
              onCompact={props.onCompact}
              openSettings={props.openSettings}
            />
          )}
          {props.running && (
            <button
              className="send stop"
              aria-label="Stop the assistant"
              title="Stop the assistant"
              onClick={props.onStop}
            >
              <span />
            </button>
          )}
          {(!props.running || canSend) && (
            <button
              className="send primary"
              aria-label={props.running ? 'Queue message' : 'Send message'}
              disabled={!canSend}
              onClick={props.onSend}
              title={props.running ? 'Queue (Enter): it goes out when the assistant has finished' : 'Send (Enter)'}
            >
              <Icon name="arrow" size={16} />
            </button>
          )}
        </div>
      </div>
      {picked && missingKey(picked) ? (
        <div className="composer-note warn">
          {picked.name} has no API key saved on this computer, so it cannot answer yet.{' '}
          <button className="link" onClick={() => props.openSettings('AI models')}>
            Add the key
          </button>
        </div>
      ) : (
        picked && (
          <div className="composer-note">
            {accessOf(picked) === 'private'
              ? `${picked.name} runs on hardware you control. What the assistant reads stays there.`
              : props.pictures && seesPictures({ ...picked, model: props.modelId }, props.visionModels) !== true
                ? `What the assistant reads is sent to ${picked.name}, and any picture it looks at to ${props.pictures}. Each call is logged; the audit log shows which documents went where.`
                : `What the assistant reads, and any picture it looks at, is sent to ${picked.name}. Each call is logged; the audit log shows which documents went where.`}
          </div>
        )
      )}
    </div>
  );
}
