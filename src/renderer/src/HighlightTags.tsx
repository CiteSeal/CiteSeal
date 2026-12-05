import { Icon } from './ui';

/** The id of the list of tags already given to the project's highlights, offered as one is typed. */
export const HIGHLIGHT_TAG_LIST = 'highlight-tags';

/** The tags already given to the project's highlights, for a tag box to offer. Drawn once on a screen. */
export function HighlightTagList({ tags }: { tags: string[] }) {
  return (
    <datalist id={HIGHLIGHT_TAG_LIST}>
      {tags.map((t) => (
        <option key={t} value={t} />
      ))}
    </datalist>
  );
}

/** What was typed, as tags: several at once when separated by commas, in lower case like the kept ones. */
export const typedTags = (typed: string) =>
  typed
    .split(',')
    .map((t) => t.trim().toLowerCase().replace(/\s+/g, ' '))
    .filter(Boolean);

/**
 * A highlight's tags, each with a button to take it off, and a box to add more. Typing a tag the highlight has
 * already adds nothing. Read-only, only the tags are shown.
 */
export function HighlightTags(props: {
  tags: string[];
  /** What the highlight is called, for the buttons' labels: "the highlight on page 3". */
  of: string;
  readOnly: boolean;
  onChange(tags: string[]): void;
}) {
  const { tags } = props;
  if (props.readOnly && tags.length === 0) return null;
  const add = (typed: string) => {
    const added = typedTags(typed).filter((t) => !tags.includes(t));
    if (added.length) props.onChange([...tags, ...added]);
  };
  return (
    <div className="tag-cell hl-tags" aria-label={`Tags of ${props.of}`} role="group">
      {tags.map((t) => (
        <span key={t} className="chip">
          {t}
          {!props.readOnly && (
            <button
              className="chip-x"
              aria-label={`Remove the tag ${t} from ${props.of}`}
              onClick={() => props.onChange(tags.filter((x) => x !== t))}
            >
              <Icon name="close" size={11} />
            </button>
          )}
        </span>
      ))}
      {!props.readOnly && (
        <label className="tag-add">
          <Icon name="plus" size={11} />
          <input
            placeholder="tag"
            list={HIGHLIGHT_TAG_LIST}
            aria-label={`Add a tag to ${props.of}`}
            title="Type a tag and press Enter. Separate several with commas."
            onKeyDown={(e) => {
              const value = e.currentTarget.value.trim();
              if ((e.key === 'Enter' || e.key === ',') && value) {
                e.preventDefault();
                add(value);
                e.currentTarget.value = '';
              } else if (e.key === 'Escape') {
                e.currentTarget.value = '';
                e.currentTarget.blur();
              }
            }}
            onBlur={(e) => {
              const value = e.currentTarget.value.trim();
              if (value) {
                add(value);
                e.currentTarget.value = '';
              }
            }}
          />
        </label>
      )}
    </div>
  );
}
