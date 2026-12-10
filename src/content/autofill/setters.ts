/** Low-level value setting that works with React-controlled inputs. */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function nativeSetter(el: HTMLElement) {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  return Object.getOwnPropertyDescriptor(proto, 'value')!.set!;
}

/**
 * React keeps its own copy of the value and ignores plain `el.value = x`.
 * Calling the prototype setter bypasses React's override so the following
 * `input` event is seen as a real change.
 */
export function setValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): boolean {
  el.focus();
  nativeSetter(el).call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  el.dispatchEvent(new FocusEvent('blur', { bubbles: true }));
  el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  // Phone and date widgets reformat what they are given, so compare loosely.
  const loose = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  return el.value === value || (!!loose(el.value) && (loose(el.value).includes(loose(value)) || loose(value).includes(loose(el.value))));
}

/**
 * The whole pointer/mouse sequence of a physical click. Some widgets open on
 * mousedown, some on mouseup, some on click; sending all of them covers each.
 */
export function realClick(el: HTMLElement) {
  const o = { bubbles: true, cancelable: true, composed: true, view: window, button: 0 };
  el.dispatchEvent(new PointerEvent('pointerdown', { ...o, buttons: 1 }));
  el.dispatchEvent(new MouseEvent('mousedown', { ...o, buttons: 1 }));
  el.focus?.();
  el.dispatchEvent(new PointerEvent('pointerup', o));
  el.dispatchEvent(new MouseEvent('mouseup', o));
  el.dispatchEvent(new MouseEvent('click', o));
}

export function setSelect(el: HTMLSelectElement, optionText: string): boolean {
  const opt = [...el.options].find((o) => o.text.trim() === optionText.trim());
  if (!opt) return false;
  nativeSetter(el).call(el, opt.value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return el.value === opt.value;
}

export function setChecked(el: HTMLInputElement, checked = true): boolean {
  if (el.checked !== checked) el.click(); // click runs React's handlers and label logic
  return el.checked === checked;
}

export function setFile(el: HTMLInputElement, file: File): boolean {
  const dt = new DataTransfer();
  dt.items.add(file);
  el.files = dt.files;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return el.files?.length === 1;
}

export function fileFromBase64(data: string, name: string, type: string): File {
  const bin = atob(data.includes(',') ? data.split(',')[1] : data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new File([bytes], name, { type });
}

function key(el: Element, type: string, k: string) {
  el.dispatchEvent(new KeyboardEvent(type, { key: k, code: k, bubbles: true, cancelable: true }));
}

const visible = (el: Element) => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
};

/**
 * Type a text into a search box one letter at a time, the way a person does:
 * key down, the letter, key up, a short pause. Search lists look things up on
 * these events and many ignore a text that appears all at once. Stops early
 * when `enough()` says the list already shows what is wanted.
 */
export async function typeText(input: HTMLInputElement, text: string, enough: () => boolean = () => false): Promise<void> {
  input.focus();
  const set = nativeSetter(input);
  if (input.value) {
    set.call(input, '');
    input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
  }
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    key(input, 'keydown', ch);
    set.call(input, text.slice(0, i + 1));
    input.dispatchEvent(new InputEvent('input', { bubbles: true, data: ch, inputType: 'insertText' }));
    key(input, 'keyup', ch);
    await sleep(45 + Math.random() * 50);
    // From the third letter on, give the list a moment and look: a person stops typing once the answer shows.
    if (i >= 2 && i < text.length - 1) {
      await sleep(120);
      if (enough()) return;
    }
  }
}

const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

/**
 * The option of a search list that is the wanted text: the same text, else the one sharing the most
 * words with it. An option that does not even hold the first word (the city, the school) is not a match:
 * a wrong place is worse than an empty box.
 */
export function pickOption<T extends { textContent: string | null }>(opts: T[], want: string): T | undefined {
  const w = want.trim().toLowerCase();
  const exact = opts.find((o) => (o.textContent ?? '').trim().toLowerCase() === w);
  if (exact) return exact;
  const lead = words(want.split(',')[0]);
  return bestOverlap(
    opts.filter((o) => {
      const have = words(o.textContent ?? '');
      return lead.length > 0 && lead.every((t) => have.includes(t));
    }),
    want,
  );
}

/** Options currently shown for an ARIA combobox / react-select. */
export function openOptions(input: HTMLElement): HTMLElement[] {
  const ids = [input.getAttribute('aria-controls'), input.getAttribute('aria-owns')].filter(Boolean) as string[];
  for (const id of ids) {
    const box = document.getElementById(id);
    const found = box ? [...box.querySelectorAll<HTMLElement>('[role="option"]')] : [];
    if (found.length) return found;
  }
  // A menu rendered next to the input (react-select) beats anything else on the page.
  let box: HTMLElement | null = input.parentElement;
  for (let depth = 0; box && depth < 6; depth++, box = box.parentElement) {
    const near = [...box.querySelectorAll<HTMLElement>('[role="option"], [class*="select__option"]')].filter(visible);
    if (near.length) return near;
    if (box.querySelectorAll('input:not([type="hidden"]), select, textarea').length > 1) break; // left this field's wrapper
  }
  // Menus portalled to <body>: only trust them while this input says it is expanded.
  if (input.getAttribute('aria-expanded') !== 'true') return [];
  return [...document.querySelectorAll<HTMLElement>('[role="listbox"] [role="option"], [class*="select__option"]')].filter(visible);
}

export async function openCombobox(input: HTMLElement) {
  realClick(input);
  await sleep(250);
  if (!openOptions(input).length) {
    key(input, 'keydown', 'ArrowDown');
    await sleep(200);
  }
}

export async function closeCombobox(input: HTMLElement) {
  key(input, 'keydown', 'Escape');
  input.blur();
  await sleep(50);
}

/** Read the option list without choosing anything. */
export async function readComboboxOptions(input: HTMLElement): Promise<string[]> {
  await openCombobox(input);
  const texts = openOptions(input).map((o) => o.textContent?.trim() ?? '').filter(Boolean);
  await closeCombobox(input);
  return texts;
}

/**
 * Choose an option in a react-select style combobox: open, optionally type to
 * filter (needed for async/location lists), then click the matching option.
 */
export async function setCombobox(input: HTMLInputElement, optionText: string, typeToFilter = false): Promise<boolean> {
  await openCombobox(input);
  const shown = () => openOptions(input).filter((o) => !/^(no (options|results|matches)|loading|searching|start typing|type to search)/i.test(o.textContent?.trim() ?? ''));
  const want = optionText.trim().toLowerCase();
  if (typeToFilter) {
    // Search lists (locations, schools) match on the leading term, not a full address. Typed letter by letter until the list shows it.
    await typeText(input, optionText.split(',')[0].trim(), () => !!pickOption(shown(), optionText));
    for (let i = 0; i < 16 && !pickOption(shown(), optionText); i++) await sleep(250);
    await sleep(200);
  }
  const opts = shown();
  const hit = typeToFilter ? pickOption(opts, optionText) : opts.find((o) => o.textContent?.trim().toLowerCase() === want);
  if (!hit) {
    await closeCombobox(input);
    return false;
  }
  realClick(hit);
  await sleep(200);
  return true;
}

/** The option sharing the most words with the wanted text; ties go to the first (best-ranked) result. */
export function bestOverlap<T extends { textContent: string | null }>(opts: T[], want: string): T | undefined {
  const tokens = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const w = new Set(tokens(want));
  let best: T | undefined;
  let bestScore = -1;
  for (const o of opts) {
    const score = tokens(o.textContent ?? '').filter((t) => w.has(t)).length;
    if (score > bestScore) [best, bestScore] = [o, score];
  }
  return best;
}

/**
 * Lever's location box: a plain input with its own suggestion list. The form
 * only accepts a location picked from that list.
 */
export async function setLeverLocation(input: HTMLInputElement, value: string): Promise<boolean> {
  const box = input.parentElement;
  if (!box?.querySelector('.dropdown-container')) return false;
  const list = () => [...box.querySelectorAll<HTMLElement>('.dropdown-location')];
  // The suggestion lookup is wired to key events: typed letter by letter until the list shows the place.
  await typeText(input, value.split(',')[0].trim(), () => !!pickOption(list(), value));
  for (let i = 0; i < 20 && !pickOption(list(), value); i++) await sleep(250);
  const hit = pickOption(list(), value);
  if (!hit) return false;
  realClick(hit);
  await sleep(200);
  return !!box.querySelector<HTMLInputElement>('input[name="selectedLocation"]')?.value || input.value.length > 0;
}
