// For tests: choosing in one of the app's drop-downs (Picker) by the value of an option, as a test of a <select>
// would set its value.
import { fireEvent, screen } from '@testing-library/react';

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Opens the drop-down named `label` and chooses the option whose value is `value`. */
export function choose(label: string, value: string): void {
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${escape(label)}:`) }));
  const option = document.querySelector<HTMLElement>(`[role="option"][data-value="${CSS.escape(value)}"]`);
  if (!option) throw new Error(`No option of value "${value}" in "${label}".`);
  fireEvent.click(option);
}
