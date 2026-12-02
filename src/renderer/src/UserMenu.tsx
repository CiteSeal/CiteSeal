import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { api } from './api';
import type { Ctx } from './App';
import { MOD } from './Palette';
import { avatarTone, Icon } from './ui';

/**
 * The person at the foot of the sidebar. Pressing it opens a menu above it with Settings, Search,
 * and either the people who share this computer (to switch who is acting) or the state of the
 * workspace server.
 */
export function UserMenu({ ctx, openSettings, openSearch }: { ctx: Ctx; openSettings(): void; openSearch(): void }) {
  const { state } = ctx;
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const me = state.workspace.members.find((m) => m.id === state.workspace.currentMemberId);
  const name = me?.name || me?.email || 'No one';
  const { sync } = state;

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLElement>('[role^="menuitem"]')?.focus();
    const outside = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', outside);
    return () => document.removeEventListener('mousedown', outside);
  }, [open]);

  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) trigger.current?.focus();
  };
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    const items = [...(menu.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    const to =
      e.key === 'ArrowDown'
        ? i + 1
        : e.key === 'ArrowUp'
          ? i - 1
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? items.length - 1
              : null;
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    } else if (e.key === 'Tab') close(false);
    else if (to !== null) {
      e.preventDefault();
      items[(to + items.length) % items.length]?.focus();
    }
  };
  const run = (fn: () => void) => () => {
    close(false);
    fn();
  };

  return (
    <div className="user-menu" ref={wrap}>
      {open && (
        <div className="menu" role="menu" aria-label="Account" ref={menu} onKeyDown={keys}>
          <div className="menu-head">
            <span>{me?.email || (sync.signedIn ? sync.team : 'On this computer')}</span>
            {sync.signedIn && (
              <span className={`sync-status ${sync.status}`}>
                {sync.status === 'online'
                  ? 'Connected to the server'
                  : sync.status === 'connecting'
                    ? 'Connecting to the server…'
                    : sync.status === 'offline'
                      ? 'Server unreachable'
                      : 'Server problem'}
                {sync.pendingAuditEvents > 0 &&
                  (sync.pendingAuditEvents === 1
                    ? ' · 1 audit log entry waiting to be sent'
                    : ` · ${sync.pendingAuditEvents} audit log entries waiting to be sent`)}
              </span>
            )}
          </div>
          <button role="menuitem" onClick={run(openSettings)}>
            <Icon name="gear" /> <span>Settings</span> <kbd>{MOD},</kbd>
          </button>
          <button role="menuitem" onClick={run(openSearch)}>
            <Icon name="search" /> <span>Search</span> <kbd>{MOD}K</kbd>
          </button>
          {!sync.signedIn && (
            <>
              <div className="menu-sep" role="separator" />
              <div className="menu-label" id="acting-as">
                Acting as
              </div>
              <div role="group" aria-labelledby="acting-as">
                {state.workspace.members.map((m) => (
                  <button
                    key={m.id}
                    role="menuitemradio"
                    aria-checked={m.id === me?.id}
                    onClick={run(() => {
                      if (m.id !== me?.id) void ctx.act(() => api.updateWorkspace({ currentMemberId: m.id }));
                    })}
                  >
                    <span className="menu-check">{m.id === me?.id && <Icon name="check" size={14} />}</span>
                    <span>{m.name || m.email}</span> <span className="badge">{m.role}</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}
      <button
        ref={trigger}
        className="user-button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className={`avatar ${avatarTone(me?.id)}${sync.signedIn ? ` ${sync.status}` : ''}`} aria-hidden="true">
          {name.trim().charAt(0).toUpperCase()}
        </span>
        <span className="user-name">{name}</span>
        {me && <span className="user-role">{me.role}</span>}
        <span className={`user-chevron${open ? ' open' : ''}`}>
          <Icon name="chevron" size={14} />
        </span>
      </button>
    </div>
  );
}
