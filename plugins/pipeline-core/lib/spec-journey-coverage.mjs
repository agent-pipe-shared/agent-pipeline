// SPDX-License-Identifier: SUL-1.0
/**
 * Journey coverage of a Spec's acceptance criteria (C20 finding G20-27, Codex greenfield P0 "Produktfehler und unzureichende Examiner").
 *
 * WHY. Green unit tests missed stored-HTML execution, play without a timer, an overwrite after an import with the same revision and the loss
 * of the rescue candidate: each criterion was examined as a unit, none as the journey a user takes through a state transition. A user-facing
 * criterion therefore has to name the journeys that prove it (every entry path, a reload in the middle of a transition, a second action after
 * an error, a concurrent import, every dynamic text context) and the actual effect asserted, not only that some text changed.
 *
 * WHAT IT READS. Only the Spec bytes, through the criterion rows the host parser already locates (scanAcceptedCriterionRows). Pure; nothing is
 * written, run or fetched. One shared reading for the plan hand-off inspection (not ready) and the close readback (covered / not covered).
 *
 * THE CLOSED MARKERS (the same words the Spec template teaches):
 *   `Journeys: <journeys>` and `Asserts: <the actual effect>` inside the criterion text (a table cell, or an indented continuation line of a
 *   bullet criterion); `[user-facing]` forces the duty; `[not user-facing: <reason>]` exempts a criterion that no user sees (a bare tag with
 *   no reason exempts nothing). A criterion with neither tag is user-facing when its text uses the closed vocabulary below (English only:
 *   a Spec in another language tags its user-facing criteria with `[user-facing]`).
 */
import { scanAcceptedCriterionRows } from './critic-accepted-contract.mjs';

export const JOURNEY_CLASSES = Object.freeze([
  'every entry path to the transition',
  'a reload in the middle of a transition',
  'a second action after an error',
  'a concurrent import',
  'every dynamic text context (where stored text is rendered or executed)',
]);

export const JOURNEY_REPAIR = 'add to each named criterion in the Spec a `Journeys: <every entry path; reload in the middle of a transition; a second action after an error; a concurrent import; every dynamic text context that applies>` clause and an `Asserts: <the actual effect, such as the stored state, not only that text changed>` clause (a criterion no user sees is tagged `[not user-facing: <reason>]`), commit it';

const USER_FACING_TAG = /\[user-facing\]/iu;
const NOT_USER_FACING_TAG = /\[not user-facing:\s*(?!\{\{|<)\S[^\]]*\]/iu; // an unfilled `{{reason}}` / `<reason>` is no reason
// A closed vocabulary, deliberately small: a false positive costs one clause, a false negative is the P0 this exists for.
const USER_FACING_VOCABULARY = /\b(?:users?|players?|screens?|pages?|buttons?|clicks?|taps?|presses|pressed|browsers?|dialogs?|menus?|reload|displays?|displayed|renders?|rendered|UI)\b/iu;
const CLAUSE_MARKER = /\b(Journeys?|Asserts?):/giu;
// Both placeholder spellings: the generated skeleton's `<...>` and the Spec template's `{{...}}`.
// C32 (second Antigravity greenfield report): `/<[^>]*>/` read `< 1800000 ms ... >= 1800000 ms` as one unfilled placeholder and refused a criterion that was complete. A skeleton placeholder is `<` directly
// followed by a letter or underscore, not by a digit or a space, and not glued to the word before it (`a<b`), and it holds no further `<`.
const PLACEHOLDER = /(?<![\p{L}\p{N}])<[\p{L}_][^<>]*>|\{\{|REPLACE/u;
// C75 L1 (R-7, greenfield 070_15): `<script type="module">` in an acceptance criterion read as an unfilled `<...>` placeholder. A real HTML or XML tag is
// no placeholder: a closing tag, or an opening tag of a known HTML element with its attributes. A bare tag name that is also a placeholder word
// (`<title>`, `<path>`, `<label>`, `<input>` ...) stays a placeholder unless it carries an `attr=value` attribute; `<project root>`, `<TODO>`, `<trigger>` and
// `<test file>` name no element and stay placeholders. C75 P (R-7 root fix): this is the ONE rule, shared by every reader of the Spec: the hand-off
// (lib/plan-handoff-readiness.mjs imports it), the close readback and the briefing (both read inspectSpecJourneys), so the three can no longer disagree.
const HTML_ELEMENTS = new Set(('a abbr address area article aside audio b base bdi bdo blockquote body br button canvas caption cite code col colgroup data datalist dd del details dfn dialog div dl dt em embed '
  + 'fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 head header hr html i iframe img input ins kbd label legend li link main map mark menu meta meter nav noscript object ol optgroup option output '
  + 'p param path picture pre progress q rp rt ruby s samp script section select slot small source span strong style sub summary sup svg table tbody td template textarea tfoot th thead time title tr track u ul var video wbr').split(' '));
const PLACEHOLDER_WORD_ELEMENTS = new Set('address area article aside base code data details figure footer form header input label link main map meta nav object option output param path section select slot source summary template time title track'.split(' '));
const TAG = /<(\/)?([A-Za-z][A-Za-z0-9-]*)((?:\s+[A-Za-z_:][\w:.-]*(?:\s*=\s*(?:"[^"\n]*"|'[^'\n]*'|[^\s"'`<>=]+))?)*)\s*(\/)?>/gu;

/** The Spec with every real HTML/XML tag replaced by filler of the same length, so no offset moves and the tag is no placeholder. */
export function maskRealTags(source) {
  return source.replace(TAG, (tag, closing, name, attributes, selfClosing) => {
    const real = closing !== undefined ? attributes === '' && selfClosing === undefined
      : HTML_ELEMENTS.has(name.toLowerCase()) && (!PLACEHOLDER_WORD_ELEMENTS.has(name.toLowerCase()) || attributes.includes('='));
    return real ? 'x'.repeat(tag.length) : tag;
  });
}

// An effect that only says something changed is no assertion on the actual effect.
const WEAK_EFFECT = /^(?:the\s+)?(?:text|label|title|output|value|content|page|view|screen|message|state)?\s*(?:is\s+|was\s+|has\s+|gets\s+)?(?:changed|updated|shown|displayed|visible|present|different|correct|ok|works?|set)$/iu;

/** The text of one clause (`Journeys` or `Asserts`): from its marker to the next marker or the end, without trailing punctuation. */
function clauseText(text, kind) {
  const markers = [...text.matchAll(CLAUSE_MARKER)];
  const index = markers.findIndex((match) => match[1].toLowerCase().startsWith(kind));
  if (index === -1) return '';
  const start = markers[index].index + markers[index][0].length;
  const end = index + 1 < markers.length ? markers[index + 1].index : text.length;
  return text.slice(start, end).replace(/\s+/gu, ' ').replace(/\[(?:not )?user-facing[^\]]*\]/giu, '').trim().replace(/[\s.;,]+$/u, '');
}

const isUserFacing = (text) => {
  if (NOT_USER_FACING_TAG.test(text)) return false;
  return USER_FACING_TAG.test(text) || USER_FACING_VOCABULARY.test(text.replace(/\[not user-facing\]/giu, ''));
};

// --- C73 G4a (Codex greenfield 070_15, CX10): a PRD scope promise (four editable display names) that no acceptance criterion maps to ---
// The PRD `## Scope` list is read against the normative criterion rows of the Spec. A line is MAPPED when it names a criterion id of the Spec, carries a
// reasoned `[out of scope: <reason>]` tag, or shares at least half of its content words with the text of some criterion (a heuristic, named: it decides only what
// the readiness advisory lists, never a refusal). A line that is only a code span (a file path) is no promise.
const SCOPE_HEADING = /^(#{2,4})\s+Scope\s*$/iu;
const OUT_OF_SCOPE_TAG = /\[out of scope:\s*(?!\{\{|<)\S[^\]]*\]/iu;
const SCOPE_BULLET = /^(\s*)(?:[-*+]|\d+[.)])\s+(\S.*)$/u;
const SCOPE_STOPWORDS = new Set(['with', 'that', 'this', 'from', 'into', 'will', 'shall', 'have', 'each', 'when', 'then', 'also', 'their', 'them', 'they', 'than', 'only', 'more', 'such', 'both', 'other', 'using', 'used', 'uses', 'able', 'allow', 'allows', 'should', 'must', 'which', 'where', 'there', 'these', 'those', 'after', 'before', 'while', 'about', 'over', 'under', 'stay', 'stays']);
const stemWord = (word) => (word.length > 4 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word);
const contentWords = (text) => [...new Set((text.toLowerCase().match(/\p{L}{4,}/gu) ?? []).filter((word) => !SCOPE_STOPWORDS.has(word)).map(stemWord))];

/** The bullet items of the PRD `## Scope` section as `{text, line}` (a continuation line is joined to its item), or null when the PRD has no such section. */
function scopeItems(prdText) {
  const lines = prdText.split(/\r?\n/u);
  const start = lines.findIndex((line) => SCOPE_HEADING.test(line));
  if (start === -1) return null;
  const level = SCOPE_HEADING.exec(lines[start])[1].length;
  const items = [];
  let fence = null;
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index];
    const opening = /^ {0,3}(`{3,}|~{3,})/u.exec(line);
    if (fence !== null) { if (opening && opening[1][0] === fence[0] && opening[1].length >= fence.length) fence = null; continue; }
    if (opening) { fence = opening[1]; continue; }
    const heading = /^(#{1,6})\s/u.exec(line);
    if (heading && heading[1].length <= level) break;
    const bullet = SCOPE_BULLET.exec(line);
    if (bullet) { items.push({ text: bullet[2].trim(), line: index + 1 }); continue; }
    if (/^\s+\S/u.test(line) && items.length > 0) items[items.length - 1].text += ` ${line.trim()}`;
  }
  return items;
}

/**
 * @param {string} prdText the PRD next to the Spec
 * @param {string} specText the Spec text
 * @returns {{status: 'not-applicable'|'mapped'|'unmapped', unmapped: {text: string, line: number}[]}} `not-applicable` when either text is missing or the PRD has no scope list
 */
export function inspectScopePromises(prdText, specText) {
  if (typeof prdText !== 'string' || typeof specText !== 'string') return { status: 'not-applicable', unmapped: [] };
  const items = scopeItems(prdText);
  if (items === null || items.length === 0) return { status: 'not-applicable', unmapped: [] };
  const rows = scanAcceptedCriterionRows(specText).filter((row) => row.normative === true && row.valid !== false && typeof row.text === 'string');
  const ids = [...new Set(rows.map((row) => String(row.id)).filter((id) => /\p{L}/u.test(id)))];
  const corpus = new Set(rows.flatMap((row) => contentWords(row.text)));
  const unmapped = items.filter(({ text }) => {
    const prose = text.replace(/`[^`]*`/gu, ' ');
    if (OUT_OF_SCOPE_TAG.test(prose)) return false;
    const words = contentWords(prose);
    if (words.length === 0) return false;
    if (ids.some((id) => new RegExp(`(?<![\\p{L}\\p{N}-])${id.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}(?![\\p{L}\\p{N}-])`, 'u').test(prose))) return false;
    return words.filter((word) => corpus.has(word)).length < Math.ceil(words.length / 2);
  });
  return { status: unmapped.length === 0 ? 'mapped' : 'unmapped', unmapped };
}

/**
 * @param {string} source the Spec text
 * @returns {{criteria: {id: string, status: 'covered'|'not-covered'|'not-user-facing', missing: ('journeys'|'effect')[]}[], covered: string[], notCovered: string[]}}
 */
export function inspectSpecJourneys(source) {
  const criteria = [];
  const seen = new Set();
  for (const row of scanAcceptedCriterionRows(maskRealTags(String(source)))) {
    if (row.normative !== true || row.valid === false || typeof row.text !== 'string' || seen.has(row.id)) continue;
    seen.add(row.id);
    if (!isUserFacing(row.text)) { criteria.push({ id: row.id, status: 'not-user-facing', missing: [] }); continue; }
    const journeys = clauseText(row.text, 'journey');
    const effect = clauseText(row.text, 'assert');
    const missing = [];
    // C75 GW-5 (greenfield 070_15, Antigravity): an HTML literal such as `<script>` in a clause read as an unfilled skeleton placeholder and the
    // refusal said only "no asserted effect". Text inside a Markdown code span is literal and never a placeholder; a match outside one is named.
    const placeholderIn = (text) => text.replace(/`[^`\n]*`/gu, '').match(PLACEHOLDER)?.[0] ?? null;
    const journeyPlaceholder = placeholderIn(journeys), effectPlaceholder = placeholderIn(effect);
    if (journeys === '' || journeyPlaceholder !== null) missing.push('journeys');
    if (effect === '' || effectPlaceholder !== null || WEAK_EFFECT.test(effect)) missing.push('effect');
    const placeholder = journeyPlaceholder ?? effectPlaceholder;
    criteria.push({ id: row.id, status: missing.length === 0 ? 'covered' : 'not-covered', missing, ...(placeholder === null ? {} : { placeholder }) });
  }
  return {
    criteria,
    covered: criteria.filter((entry) => entry.status === 'covered').map((entry) => entry.id),
    notCovered: criteria.filter((entry) => entry.status === 'not-covered').map((entry) => entry.id),
  };
}
