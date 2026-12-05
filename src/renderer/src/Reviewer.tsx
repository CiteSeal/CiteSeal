import { FIELDS, fieldOf, type ReviewerProfile } from '../../shared/personas';
import { Field } from './ui';

/** The reviewer's field and what they use the app for. The assistant reviews the way that field does. */
export function ReviewerForm({ value, onChange }: { value: ReviewerProfile; onChange(next: ReviewerProfile): void }) {
  const field = fieldOf(value.field);
  const set = (patch: Partial<ReviewerProfile>) => onChange({ ...value, ...patch });
  const toggle = (id: string) => {
    const uses = value.uses ?? [];
    set({ uses: uses.includes(id) ? uses.filter((u) => u !== id) : [...uses, id] });
  };
  return (
    <div className="stack">
      <div className="stack tight">
        <span className="field-label" id="field-label">
          What kind of forensic work do you do?
        </span>
        <div className="choices three" role="radiogroup" aria-labelledby="field-label">
          {FIELDS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="radio"
              className={`choice${value.field === f.id ? ' selected' : ''}`}
              aria-checked={value.field === f.id}
              // A different field has different uses: the ones ticked for the last one no longer apply.
              onClick={() => set({ field: f.id, uses: value.field === f.id ? value.uses : [] })}
            >
              <span className="choice-title">{f.label}</span>
              <span className="choice-text">{f.who}</span>
            </button>
          ))}
        </div>
      </div>
      {field?.id === 'other' && (
        <Field label="Your field">
          <input
            value={value.fieldOther ?? ''}
            onChange={(e) => set({ fieldOther: e.target.value })}
            placeholder="For example: fire investigation, forensic engineering"
            autoFocus
          />
        </Field>
      )}
      {field && (
        <div className="stack tight">
          <span className="field-label" id="uses-label">
            What will you use CiteSeal for?
          </span>
          <div className="stack tight" role="group" aria-labelledby="uses-label">
            {field.uses.map((u) => (
              <label key={u.id} className="row check">
                <input type="checkbox" checked={value.uses?.includes(u.id) ?? false} onChange={() => toggle(u.id)} />
                {u.label}
              </label>
            ))}
          </div>
          <Field label="Anything else about how you will use it (optional)">
            <textarea
              rows={2}
              value={value.purpose ?? ''}
              onChange={(e) => set({ purpose: e.target.value })}
              placeholder="For example: defense reviews of prosecution laboratory files"
            />
          </Field>
        </div>
      )}
      <p className="hint">
        The assistant reviews the way your field does and leaves aside what does not bear on it. Your field and these
        answers are sent to the AI model with each review; your name, email and organization are not.
      </p>
    </div>
  );
}
