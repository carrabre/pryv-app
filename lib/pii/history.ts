// The web client's rules (pryv-chat-ui, lib/pii/history.ts). Keep the two in step.
import type { PromptRequestBase } from './types';

export const PII_LABEL = /^<[A-Z][A-Z0-9_]*_[0-9]+>$/;

// Han, kana and Thai are written without spaces and Korean particles join the word before them, so
// only other letters and digits can make a longer word. Arabic writes "and Sara" as one word. The
// enclave draws the same line when it hides a value that is repeated.
const LETTER =
  '(?![\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}\\p{Script=Thai}])[\\p{L}\\p{M}\\p{N}]';
const wordBefore = new RegExp(`(?:(?![وفبلك])${LETTER}|${LETTER}[وفبلك])$`, 'u');
const wordAfter = new RegExp(`^${LETTER}`, 'u');

const insideWord = (text: string, index: number) =>
  wordAfter.test(text.slice(index, index + 2)) && wordBefore.test(text.slice(Math.max(0, index - 4), index));

/**
 * Puts the label in place of every value that was hidden before, as a whole word: "Ann" leaves
 * "Annual" alone. One value gets one label, also where the text has another label for it.
 * `found` collects the labels of the values that were in the text.
 */
function valueHider(values: Record<string, string>) {
  const labels = new Map<string, string>();
  for (const [key, value] of Object.entries(values)) {
    if (value !== key && value.trim() && !labels.has(value)) labels.set(value, key);
  }
  // A table can leave thousands of values, so the text is not compared with each of them.
  const known = [...labels.keys()];
  const firsts = new Set(known.map((value) => value[0]));
  const lengths = [...new Set(known.map((value) => value.length))].sort((a, b) => b - a);
  const valueAt = (text: string, index: number) => {
    if (!firsts.has(text[index]) || insideWord(text, index)) return undefined;
    const length = lengths.find((n) => labels.has(text.slice(index, index + n)) && !insideWord(text, index + n));
    return length && text.slice(index, index + length);
  };
  return (text: string, found?: Set<string>) => {
    if (!labels.size) return text;
    const labelAt = /<[A-Z][A-Z0-9_]*_\d+>/y;
    let hidden = '';
    let copied = 0;
    for (let index = 0; index < text.length; index += 1) {
      labelAt.lastIndex = index;
      const own = text[index] === '<' ? labelAt.exec(text)?.[0] : undefined;
      const hit = own ?? valueAt(text, index);
      if (!hit) continue;
      const key = labels.get(own && Object.hasOwn(values, own) ? values[own] : hit) ?? hit;
      if (!own) found?.add(key);
      hidden += text.slice(copied, index) + key;
      copied = index + hit.length;
      index = copied - 1;
    }
    return hidden + text.slice(copied);
  };
}

/** The labels of earlier values that the request's own message or tables repeat. */
export function repeatedLabels({ message, csvs, chatPiiParameters = {} }: PromptRequestBase) {
  const hide = valueHider(chatPiiParameters);
  const repeated = new Set<string>();
  for (const text of [message.content, ...(csvs ?? []).map((csv) => csv.text)]) hide(text, repeated);
  return repeated;
}

/**
 * The enclave needs the label numbers in use, never the values of earlier turns. A value that this
 * very message repeats goes with its label, so that it stays hidden and keeps the same label.
 */
export function forInference<T extends PromptRequestBase>(draft: T): T {
  const prior = draft.chatPiiParameters;
  if (!prior) return draft;
  if (Object.keys(prior).some((key) => !PII_LABEL.test(key))) throw new Error('Unrecognized stored redaction label.');
  const repeated = repeatedLabels(draft);
  return {
    ...draft,
    context: draft.context && valueHider(prior)(draft.context),
    chatPiiParameters: Object.fromEntries(
      Object.entries(prior).map(([key, value]) => [key, repeated.has(key) ? value : key])
    ),
  };
}
