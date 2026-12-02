import { useEffect, useRef, useState } from 'react';
import { ACCESS_LABEL, accessOf, fitThinking, missingKey, thinkingStops } from '../../shared/providers';
import { seesPictures } from '../../shared/vision';
import type { ModelProfile, ProviderModels, QueuedMessage, Thinking } from '../../shared/types';
import type { Section } from './Settings';
import { AccessMark, Icon } from './ui';

// The message box of a session: the text, the files just added, the model that answers and how hard
// it thinks, and the messages waiting their turn above it.

/**
 * The model menu in the message box: the provider at the top (click it to switch), the models that
 * provider offers below, and how hard the model thinks at the bottom.
 */
function ModelMenu(props: {
  profiles: ModelProfile[];
  profileId: string;
  modelId: string;
  offered: ProviderModels[];
  thinking: Thinking;
  visionModels?: Record<string, boolean>;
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
        title="The model that answers the next message, and how hard it thinks"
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
          <button
            className="mm-provider"
            aria-expanded={choosingProvider}
            onClick={() => setChoosingProvider((c) => !c)}
          >
            <span className="mm-provider-name">{picked?.name ?? 'Choose a provider'}</span>
            {picked && <span className="mm-row-note">{ACCESS_LABEL[accessOf(picked)].toLowerCase()}</span>}
            <span className={`mm-chevron${choosingProvider ? ' open' : ''}`}>
              <Icon name="chevron" size={14} />
            </span>
          </button>
          <div className="mm-sep" />
          {choosingProvider ? (
            <div className="mm-list" role="group" aria-label="Provider">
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
                  <span className="mm-row-name">{p.name}</span>
                  <span className="mm-row-note">
                    {ACCESS_LABEL[accessOf(p)].toLowerCase()}
                    {missingKey(p) ? ' · needs its API key' : ''}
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

/**
 * How full the session is for its model: a ring that fills as the session grows toward the size at which it is
 * summarized, and empties when it has been. Click it for the numbers, and to have it summarized now.
 */
function ContextMeter({
  context,
  running,
  nothingNew,
  onCompact,
}: {
  context: { used: number; limit: number };
  running: boolean;
  nothingNew?: 'empty' | 'summarized';
  onCompact(): void;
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
  const near = share >= 0.8;
  const canCompact = !nothingNew;
  const R = 6.5;
  const round = 2 * Math.PI * R;
  const what = `This session is at ${percent}% of the size where it is summarized for the model`;
  return (
    <div className="context-wrap" ref={box}>
      <button
        className={`context-meter${near ? ' near' : ''}`}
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
        <div className="context-pop" role="dialog" aria-label="Session size">
          <div className="context-pop-head">
            <span>Session size</span>
            <strong>
              {tokens(context.used)} of {tokens(context.limit)} tokens
            </strong>
          </div>
          <div className={`context-bar${near ? ' near' : ''}`} aria-hidden="true">
            <span style={{ width: `${Math.max(2, percent)}%` }} />
          </div>
          {near && <p className="context-pop-near">Nearly there: the session will be summarized for the model soon.</p>}
          <p>
            The model is sent the whole session with every message. At {tokens(context.limit)} tokens, about{' '}
            {tokens(context.limit * 0.75)} words, it is asked to summarize the session, and is sent that summary from
            then on.
          </p>
          <p>Nothing is removed from the session. After a summary the model reads a page again before it quotes it.</p>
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
            <span>
              {nothingNew === 'summarized'
                ? 'Already summarized.'
                : nothingNew === 'empty'
                  ? 'Nothing to summarize yet.'
                  : 'Takes a minute or so.'}
            </span>
          </div>
          {canCompact && (
            <p className="context-pop-hint">
              Or send <code>/compact</code> as a message.
            </p>
          )}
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
            <span className="queued-text">{m.text}</span>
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
  context?: { used: number; limit: number };
  nothingNew?: 'empty' | 'summarized';
  onCompact?(): void;
}) {
  const picked = props.profiles.find((p) => p.id === props.profileId);
  const lines = Math.min(10, Math.max(2, props.value.split('\n').length));
  const canSend = props.value.trim() !== '' && Boolean(picked);
  return (
    <div className="composer">
      <div className="composer-box">
        <textarea
          rows={lines}
          value={props.value}
          placeholder={props.placeholder}
          autoFocus={props.autoFocus}
          aria-label="Message to the assistant"
          onChange={(e) => props.onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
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
              : `What the assistant reads, and any picture it looks at, is sent to ${picked.name}. Each call is logged; the audit log shows which documents went where.`}
          </div>
        )
      )}
    </div>
  );
}
