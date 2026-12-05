import { api } from './api';
import type { Ctx } from './App';

/**
 * The one setting for keeping sealed copies, shown under Settings › Cloud storage and on a project's Sources tab.
 * It takes effect as it is switched, so it is a switch; an option saved with a form's button is a checkbox.
 */
export function KeepCopies({ ctx, card }: { ctx: Ctx; card?: boolean }) {
  return (
    <label className={`check${card ? ' card' : ''}`}>
      <input
        type="checkbox"
        role="switch"
        className="switch"
        checked={ctx.state.settings.keepCopies === true}
        onChange={(e) => void ctx.act(() => api.saveSettings({ keepCopies: e.target.checked }))}
      />
      <span>
        <strong>Keep a sealed copy of every document opened.</strong> When on, documents opened from now on are saved on
        this computer, so you can still check them if the original is changed or deleted. When off, only what the
        assistant quoted is kept.
      </span>
    </label>
  );
}
