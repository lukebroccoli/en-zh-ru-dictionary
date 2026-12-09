import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { InflectionForm, Lang } from '@shared/types';
import { renderStressedRussian } from '../utils/typography';

interface InflectionTableProps {
  lang: Lang;
  pos: string;
  forms: InflectionForm[];
}

const IGNORED_TAGS = new Set([
  'table-tags',
  'inflection-template',
  'class',
  'canonical',
]);

const CASE_ORDER: ReadonlyArray<{ tag: string; label: string; short: string }> = [
  { tag: 'nominative', label: 'Nominative', short: 'Nom' },
  { tag: 'genitive', label: 'Genitive', short: 'Gen' },
  { tag: 'dative', label: 'Dative', short: 'Dat' },
  { tag: 'accusative', label: 'Accusative', short: 'Acc' },
  { tag: 'instrumental', label: 'Instrumental', short: 'Ins' },
  { tag: 'prepositional', label: 'Prepositional', short: 'Prep' },
  { tag: 'locative', label: 'Locative', short: 'Loc' },
  { tag: 'vocative', label: 'Vocative', short: 'Voc' },
];

const PERSON_ORDER: ReadonlyArray<{ tag: string; label: string; ruPronSg: string; ruPronPl: string }> = [
  { tag: 'first-person', label: '1st', ruPronSg: 'я', ruPronPl: 'мы' },
  { tag: 'second-person', label: '2nd', ruPronSg: 'ты', ruPronPl: 'вы' },
  { tag: 'third-person', label: '3rd', ruPronSg: 'он/она', ruPronPl: 'они' },
];

interface CaseRow {
  label: string;
  short: string;
  singular: string[];
  plural: string[];
}

interface VerbParsed {
  nonPast: Array<{ label: string; ruPronSg: string; ruPronPl: string; singular: string[]; plural: string[] }>;
  past: Array<{ label: string; forms: string[] }>;
  imperative: Array<{ label: string; forms: string[] }>;
  other: InflectionForm[];
}

function dedupePush(arr: string[], val: string) {
  if (val && !arr.includes(val)) arr.push(val);
}

function formatFormText(lang: Lang, text: string) {
  if (lang === 'ru') return renderStressedRussian(text);
  if (lang === 'zh') return <span className="font-zh">{text}</span>;
  return text;
}

export function InflectionTable({ lang, pos, forms }: InflectionTableProps) {
  const usableForms = useMemo(
    () =>
      forms.filter(
        (f) =>
          f.form &&
          f.form.trim() !== '' &&
          f.form !== '-' &&
          f.form !== '—' &&
          !f.tags.some((t) => IGNORED_TAGS.has(t)),
      ),
    [forms],
  );

  const [expanded, setExpanded] = useState(usableForms.length <= 16);

  const parsed = useMemo(() => {
    if (usableForms.length === 0) return { kind: 'empty' as const };

    // Try Russian declension table (nouns, pronouns, adjectives, numerals)
    if (lang === 'ru' && pos !== 'verb') {
      const caseRows: CaseRow[] = [];
      const usedIndices = new Set<number>();

      for (const c of CASE_ORDER) {
        const singular: string[] = [];
        const plural: string[] = [];
        usableForms.forEach((f, idx) => {
          const tags = new Set(f.tags.map((t) => t.toLowerCase()));
          if (!tags.has(c.tag)) return;
          if (tags.has('plural')) {
            dedupePush(plural, f.form);
            usedIndices.add(idx);
          } else if (tags.has('singular') || !tags.has('plural')) {
            dedupePush(singular, f.form);
            usedIndices.add(idx);
          }
        });
        if (singular.length > 0 || plural.length > 0) {
          caseRows.push({ label: c.label, short: c.short, singular, plural });
        }
      }

      if (caseRows.length >= 3) {
        const leftover = usableForms.filter((_, idx) => !usedIndices.has(idx));
        return { kind: 'ru-declension' as const, rows: caseRows, leftover };
      }
    }

    // Try Russian verb conjugation
    if (lang === 'ru' && pos === 'verb') {
      const nonPast: VerbParsed['nonPast'] = [];
      const pastMap = new Map<string, string[]>();
      const impMap = new Map<string, string[]>();
      const usedIndices = new Set<number>();

      for (const p of PERSON_ORDER) {
        const singular: string[] = [];
        const plural: string[] = [];
        usableForms.forEach((f, idx) => {
          const tags = new Set(f.tags.map((t) => t.toLowerCase()));
          if (!tags.has(p.tag)) return;
          if (tags.has('past') || tags.has('imperative') || tags.has('participle')) return;
          if (tags.has('plural')) {
            dedupePush(plural, f.form);
            usedIndices.add(idx);
          } else if (tags.has('singular')) {
            dedupePush(singular, f.form);
            usedIndices.add(idx);
          }
        });
        if (singular.length > 0 || plural.length > 0) {
          nonPast.push({
            label: p.label,
            ruPronSg: p.ruPronSg,
            ruPronPl: p.ruPronPl,
            singular,
            plural,
          });
        }
      }

      usableForms.forEach((f, idx) => {
        if (usedIndices.has(idx)) return;
        const tags = new Set(f.tags.map((t) => t.toLowerCase()));
        if (tags.has('past') && !tags.has('participle') && !tags.has('adverbial')) {
          const key = tags.has('masculine')
            ? 'Masc'
            : tags.has('feminine')
              ? 'Fem'
              : tags.has('neuter')
                ? 'Neut'
                : tags.has('plural')
                  ? 'Plural'
                  : 'Past';
          const list = pastMap.get(key) ?? [];
          dedupePush(list, f.form);
          pastMap.set(key, list);
          usedIndices.add(idx);
        } else if (tags.has('imperative')) {
          const key = tags.has('plural') ? 'Plural (вы)' : 'Singular (ты)';
          const list = impMap.get(key) ?? [];
          dedupePush(list, f.form);
          impMap.set(key, list);
          usedIndices.add(idx);
        }
      });

      if (nonPast.length >= 2 || pastMap.size >= 2) {
        const past = Array.from(pastMap.entries()).map(([label, list]) => ({ label, forms: list }));
        const imperative = Array.from(impMap.entries()).map(([label, list]) => ({ label, forms: list }));
        const other = usableForms.filter((_, idx) => !usedIndices.has(idx));
        return { kind: 'ru-verb' as const, nonPast, past, imperative, other };
      }
    }

    // Generic tag-grouped view
    const grouped = new Map<string, string[]>();
    for (const f of usableForms) {
      const label = f.tags.length > 0 ? f.tags.slice(0, 3).join(' · ') : 'form';
      const list = grouped.get(label) ?? [];
      dedupePush(list, f.form);
      grouped.set(label, list);
    }

    return {
      kind: 'generic' as const,
      groups: Array.from(grouped.entries()).map(([label, list]) => ({ label, forms: list })),
    };
  }, [lang, pos, usableForms]);

  if (parsed.kind === 'empty') return null;

  const title =
    parsed.kind === 'ru-declension'
      ? 'Declension'
      : parsed.kind === 'ru-verb'
        ? 'Conjugation'
        : 'Inflections & Forms';

  return (
    <section className="rounded-xl border border-stone-200/80 bg-white/70 dark:border-stone-800/80 dark:bg-[#17181c]/70">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full items-center justify-between px-4 py-3 text-left transition-colors hover:bg-stone-100/60 dark:hover:bg-stone-800/40"
      >
        <div className="flex items-center gap-2">
          {expanded ? (
            <ChevronDown className="h-4 w-4 text-stone-400" />
          ) : (
            <ChevronRight className="h-4 w-4 text-stone-400" />
          )}
          <h3 className="text-[12px] font-semibold tracking-wider text-stone-500 uppercase dark:text-stone-400">
            {title}
          </h3>
          <span className="rounded-full bg-stone-200/70 px-1.5 py-0.5 text-[10px] font-medium text-stone-500 dark:bg-stone-800 dark:text-stone-400">
            {usableForms.length}
          </span>
        </div>
        <span className="text-[11px] text-stone-400 dark:text-stone-500">
          {expanded ? 'Hide' : 'Show'}
        </span>
      </button>

      {expanded && (
        <div className="border-t border-stone-200/70 px-4 py-3 dark:border-stone-800/70">
          {parsed.kind === 'ru-declension' && (
            <div className="space-y-3">
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-[13.5px]">
                  <thead>
                    <tr className="border-b border-stone-200/80 text-left text-[11px] font-semibold tracking-wider text-stone-400 uppercase dark:border-stone-800 dark:text-stone-500">
                      <th className="py-1.5 pr-4 font-medium">Case</th>
                      <th className="py-1.5 pr-4 font-medium">Singular</th>
                      <th className="py-1.5 font-medium">Plural</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 dark:divide-stone-800/60">
                    {parsed.rows.map((row) => (
                      <tr key={row.label} className="hover:bg-stone-50/80 dark:hover:bg-stone-800/30">
                        <td className="py-2 pr-4 text-[12px] font-medium text-stone-500 dark:text-stone-400">
                          <span className="hidden sm:inline">{row.label}</span>
                          <span className="sm:hidden">{row.short}</span>
                        </td>
                        <td className="py-2 pr-4 font-medium text-stone-800 dark:text-stone-200">
                          {row.singular.length > 0
                            ? row.singular.map((f, i) => (
                                <span key={i}>
                                  {i > 0 && <span className="text-stone-400">, </span>}
                                  {formatFormText(lang, f)}
                                </span>
                              ))
                            : <span className="text-stone-300 dark:text-stone-600">—</span>}
                        </td>
                        <td className="py-2 font-medium text-stone-800 dark:text-stone-200">
                          {row.plural.length > 0
                            ? row.plural.map((f, i) => (
                                <span key={i}>
                                  {i > 0 && <span className="text-stone-400">, </span>}
                                  {formatFormText(lang, f)}
                                </span>
                              ))
                            : <span className="text-stone-300 dark:text-stone-600">—</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {parsed.leftover.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {parsed.leftover.slice(0, 16).map((f, i) => (
                    <span
                      key={i}
                      className="inline-flex items-baseline gap-1.5 rounded-md bg-stone-100/90 px-2 py-1 text-[12.5px] dark:bg-stone-800/70"
                    >
                      <span className="font-medium text-stone-800 dark:text-stone-200">
                        {formatFormText(lang, f.form)}
                      </span>
                      {f.tags.length > 0 && (
                        <span className="text-[11px] text-stone-400 dark:text-stone-500">
                          {f.tags.slice(0, 2).join(', ')}
                        </span>
                      )}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {parsed.kind === 'ru-verb' && (
            <div className="space-y-4">
              {parsed.nonPast.length > 0 && (
                <div className="overflow-x-auto">
                  <div className="mb-1.5 text-[11px] font-semibold tracking-wider text-stone-400 uppercase dark:text-stone-500">
                    Present / Future
                  </div>
                  <table className="w-full border-collapse text-[13.5px]">
                    <thead>
                      <tr className="border-b border-stone-200/80 text-left text-[11px] font-medium text-stone-400 dark:border-stone-800 dark:text-stone-500">
                        <th className="py-1.5 pr-4">Person</th>
                        <th className="py-1.5 pr-4">Singular</th>
                        <th className="py-1.5">Plural</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100 dark:divide-stone-800/60">
                      {parsed.nonPast.map((row) => (
                        <tr key={row.label}>
                          <td className="py-2 pr-4 text-[12px] font-medium text-stone-500 dark:text-stone-400">
                            {row.label}
                          </td>
                          <td className="py-2 pr-4 font-medium text-stone-800 dark:text-stone-200">
                            <span className="mr-1.5 text-[12px] font-normal text-stone-400 dark:text-stone-500">
                              {row.ruPronSg}
                            </span>
                            {row.singular.length > 0
                              ? row.singular.map((f, i) => (
                                  <span key={i}>
                                    {i > 0 && <span className="text-stone-400">, </span>}
                                    {formatFormText(lang, f)}
                                  </span>
                                ))
                              : '—'}
                          </td>
                          <td className="py-2 font-medium text-stone-800 dark:text-stone-200">
                            <span className="mr-1.5 text-[12px] font-normal text-stone-400 dark:text-stone-500">
                              {row.ruPronPl}
                            </span>
                            {row.plural.length > 0
                              ? row.plural.map((f, i) => (
                                  <span key={i}>
                                    {i > 0 && <span className="text-stone-400">, </span>}
                                    {formatFormText(lang, f)}
                                  </span>
                                ))
                              : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {(parsed.past.length > 0 || parsed.imperative.length > 0) && (
                <div className="grid gap-3 sm:grid-cols-2">
                  {parsed.past.length > 0 && (
                    <div className="rounded-lg bg-stone-50/90 p-2.5 dark:bg-stone-900/50">
                      <div className="mb-1.5 text-[11px] font-semibold tracking-wider text-stone-400 uppercase dark:text-stone-500">
                        Past Tense
                      </div>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
                        {parsed.past.map((p) => (
                          <div key={p.label} className="flex items-baseline gap-1.5">
                            <span className="text-[11px] text-stone-400 dark:text-stone-500">{p.label}</span>
                            <span className="font-medium text-stone-800 dark:text-stone-200">
                              {p.forms.map((f, i) => (
                                <span key={i}>
                                  {i > 0 && ', '}
                                  {formatFormText(lang, f)}
                                </span>
                              ))}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {parsed.imperative.length > 0 && (
                    <div className="rounded-lg bg-stone-50/90 p-2.5 dark:bg-stone-900/50">
                      <div className="mb-1.5 text-[11px] font-semibold tracking-wider text-stone-400 uppercase dark:text-stone-500">
                        Imperative
                      </div>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
                        {parsed.imperative.map((imp) => (
                          <div key={imp.label} className="flex items-baseline gap-1.5">
                            <span className="text-[11px] text-stone-400 dark:text-stone-500">{imp.label}</span>
                            <span className="font-medium text-stone-800 dark:text-stone-200">
                              {imp.forms.map((f, i) => (
                                <span key={i}>
                                  {i > 0 && ', '}
                                  {formatFormText(lang, f)}
                                </span>
                              ))}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {parsed.other.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {parsed.other.slice(0, 14).map((f, i) => (
                    <span
                      key={i}
                      className="inline-flex items-baseline gap-1.5 rounded-md bg-stone-100/90 px-2 py-1 text-[12.5px] dark:bg-stone-800/70"
                    >
                      <span className="font-medium text-stone-800 dark:text-stone-200">
                        {formatFormText(lang, f.form)}
                      </span>
                      {f.tags.length > 0 && (
                        <span className="text-[11px] text-stone-400 dark:text-stone-500">
                          {f.tags.slice(0, 2).join(', ')}
                        </span>
                      )}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {parsed.kind === 'generic' && (
            <div className="grid gap-2 sm:grid-cols-2">
              {parsed.groups.slice(0, 24).map((g) => (
                <div
                  key={g.label}
                  className="flex flex-col rounded-lg bg-stone-50/90 px-3 py-2 dark:bg-stone-900/50"
                >
                  <span className="text-[11px] font-medium text-stone-400 dark:text-stone-500">
                    {g.label}
                  </span>
                  <span className="mt-0.5 text-[13.5px] font-medium text-stone-800 dark:text-stone-200">
                    {g.forms.map((f, i) => (
                      <span key={i}>
                        {i > 0 && <span className="text-stone-400">, </span>}
                        {formatFormText(lang, f)}
                      </span>
                    ))}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
