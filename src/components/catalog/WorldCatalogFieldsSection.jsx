import { useEffect, useState } from 'react';
import { normalizeDomainId } from '../../config/domainConfig.js';
import { hapticTap } from '../../lib/haptics.js';
import { isEpisodicWork } from '../../utils/backlogHelpers.js';
import { NativeGroupedList, NativeRow } from '../native/NativeGroupedList.jsx';
import { NativeStepper } from '../native/NativeStepper.jsx';

let _schemaModPromise = null;
function loadWorldCatalogSchemaMod() {
  if (!_schemaModPromise) {
    _schemaModPromise = import('../../services/worldCatalogSchema.js');
  }
  return _schemaModPromise;
}

function resolveOptionId(opt) {
  return typeof opt === 'object' && opt !== null ? String(opt.id) : String(opt);
}

function resolveOptionLabel(opt) {
  return typeof opt === 'object' && opt !== null ? String(opt.label) : String(opt);
}

function isOptionSelected(currentVal, opt) {
  if (currentVal === null || currentVal === undefined || currentVal === '') return false;
  const cur = String(currentVal).trim().toLowerCase();
  if (!cur || cur === 'none') return false;
  const optId = resolveOptionId(opt).trim().toLowerCase();
  const optLabel = resolveOptionLabel(opt).trim().toLowerCase();
  return cur === optId || cur === optLabel;
}

export function WorldCatalogFieldsSection({
  item,
  domain = 'cinema',
  onPatch,
  schemaModOverride = null,
}) {
  const [loadedSchemaMod, setLoadedSchemaMod] = useState(schemaModOverride);

  useEffect(() => {
    if (schemaModOverride) {
      setLoadedSchemaMod(schemaModOverride);
      return undefined;
    }
    let active = true;
    loadWorldCatalogSchemaMod()
      .then((mod) => {
        if (active) setLoadedSchemaMod(mod);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [schemaModOverride]);

  if (!item || !loadedSchemaMod) return null;

  const cleanDomain = normalizeDomainId(domain || item.domain);
  const episodic = cleanDomain === 'cinema' && isEpisodicWork(item);
  const schema = loadedSchemaMod.getWorldCatalogSchema(cleanDomain, { episodic });

  const applyFieldChange = (key, rawValue) => {
    const cleanPatch = loadedSchemaMod.sanitizeWorldCatalogPatch(cleanDomain, {
      [key]: rawValue,
    });
    onPatch?.(cleanPatch);
  };

  const albumTracks =
    cleanDomain === 'music' && Array.isArray(item.tracks)
      ? item.tracks
          .map((t) =>
            typeof t === 'object' && t !== null
              ? String(t.title || t.name || '').trim()
              : String(t || '').trim()
          )
          .filter(Boolean)
          .slice(0, 12)
      : [];

  return (
    <div
      className="space-y-3.5"
      data-testid={`world-catalog-fields-${cleanDomain}`}
    >
      {schema.sections.map((section) => (
        <NativeGroupedList key={section.id} header={section.header}>
          {section.fields.map((field) => {
            const rawCurrent =
              field.key === 'gamePlatform'
                ? item.gamePlatform || item.platform || ''
                : item[field.key];

            if (field.control === 'stepper') {
              const numVal = Math.max(
                field.min ?? 1,
                Math.round(Number(rawCurrent) || (field.min ?? 1))
              );
              return (
                <NativeRow
                  key={field.key}
                  title={field.label}
                  accessory={
                    <NativeStepper
                      label={field.label}
                      value={numVal}
                      min={field.min ?? 1}
                      max={field.max ?? 150}
                      step={field.step ?? 1}
                      onChange={(nextVal) => applyFieldChange(field.key, nextVal)}
                    />
                  }
                />
              );
            }

            if (field.control === 'segmented') {
              const opts = field.options || [];
              return (
                <div
                  key={field.key}
                  data-testid={`world-field-${field.key}`}
                  className="space-y-1.5 px-4 py-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="native-caption font-medium"
                      style={{ color: 'var(--native-text-secondary)' }}
                    >
                      {field.label}
                    </span>
                    <span
                      className="native-caption"
                      style={{ color: 'var(--native-text-tertiary, var(--native-text-secondary))' }}
                    >
                      Opcional
                    </span>
                  </div>
                  <div
                    role="radiogroup"
                    aria-label={field.label}
                    className="grid gap-1 p-1"
                    style={{
                      gridTemplateColumns: `repeat(${Math.max(1, opts.length)}, minmax(0, 1fr))`,
                      backgroundColor: 'var(--native-surface-fill)',
                      borderRadius: 'var(--native-radius-md)',
                      border: 'var(--native-divider-width) solid var(--native-separator)',
                    }}
                  >
                    {opts.map((opt) => {
                      const optId = resolveOptionId(opt);
                      const optLabel = resolveOptionLabel(opt);
                      const active = isOptionSelected(rawCurrent, opt);
                      return (
                        <button
                          key={optId}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          aria-pressed={active}
                          onClick={() => {
                            hapticTap();
                            applyFieldChange(field.key, active ? '' : optId);
                          }}
                          className="native-touch-target native-footnote flex min-h-[44px] items-center justify-center rounded-[8px] px-2 text-center font-semibold transition-colors"
                          style={{
                            backgroundColor: active
                              ? 'var(--native-accent)'
                              : 'transparent',
                            color: active
                              ? 'var(--native-accent-contrast)'
                              : 'var(--native-text-secondary)',
                          }}
                        >
                          <span className="truncate">{optLabel}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            }

            if (field.control === 'chips') {
              const opts = field.options || [];
              return (
                <div
                  key={field.key}
                  data-testid={`world-field-${field.key}`}
                  className="space-y-1.5 px-4 py-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="native-caption font-medium"
                      style={{ color: 'var(--native-text-secondary)' }}
                    >
                      {field.label}
                    </span>
                    <span
                      className="native-caption"
                      style={{ color: 'var(--native-text-tertiary, var(--native-text-secondary))' }}
                    >
                      Opcional
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {opts.map((opt) => {
                      const optId = resolveOptionId(opt);
                      const optLabel = resolveOptionLabel(opt);
                      const active = isOptionSelected(rawCurrent, opt);
                      return (
                        <button
                          key={optId}
                          type="button"
                          aria-pressed={active}
                          onClick={() => {
                            hapticTap();
                            applyFieldChange(field.key, active ? '' : optId);
                          }}
                          className="native-touch-target native-footnote min-h-[44px] rounded-[10px] px-3 font-medium transition-colors"
                          style={{
                            backgroundColor: active
                              ? 'var(--native-accent)'
                              : 'var(--native-surface-fill)',
                            color: active
                              ? 'var(--native-accent-contrast)'
                              : 'var(--native-text-secondary)',
                          }}
                        >
                          {optLabel}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            }

            if (field.control === 'date') {
              const dateVal = rawCurrent ? String(rawCurrent).slice(0, 10) : '';
              return (
                <div
                  key={field.key}
                  data-testid={`world-field-${field.key}`}
                  className="flex min-h-[48px] items-center justify-between gap-3 px-4 py-1.5"
                >
                  <label
                    htmlFor={`world-date-${field.key}`}
                    className="native-subhead font-medium"
                    style={{ color: 'var(--native-text-primary)' }}
                  >
                    {field.label}
                  </label>
                  <input
                    id={`world-date-${field.key}`}
                    type="date"
                    value={dateVal}
                    onChange={(e) => applyFieldChange(field.key, e.target.value || null)}
                    className="min-h-[44px] rounded-[10px] border border-line bg-app px-3 text-xs tabular-nums text-ink focus:border-accent focus:outline-none"
                  />
                </div>
              );
            }

            if (field.control === 'track') {
              const trackVal = String(rawCurrent || '');
              return (
                <div
                  key={field.key}
                  data-testid={`world-field-${field.key}`}
                  className="space-y-2 px-4 py-3"
                >
                  <label
                    htmlFor={`world-track-${field.key}`}
                    className="native-caption block font-medium"
                    style={{ color: 'var(--native-text-secondary)' }}
                  >
                    {field.label}
                  </label>
                  {albumTracks.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {albumTracks.map((trackName) => {
                        const active =
                          trackVal.trim().toLowerCase() === trackName.toLowerCase();
                        return (
                          <button
                            key={trackName}
                            type="button"
                            aria-pressed={active}
                            onClick={() => {
                              hapticTap();
                              applyFieldChange(field.key, active ? '' : trackName);
                            }}
                            className="native-touch-target native-caption min-h-[44px] max-w-full truncate rounded-[10px] px-2.5 font-medium transition-colors"
                            style={{
                              backgroundColor: active
                                ? 'var(--native-accent)'
                                : 'var(--native-surface-fill)',
                              color: active
                                ? 'var(--native-accent-contrast)'
                                : 'var(--native-text-secondary)',
                            }}
                          >
                            {trackName}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <input
                    id={`world-track-${field.key}`}
                    type="text"
                    maxLength={field.maxLength || 120}
                    value={trackVal}
                    onChange={(e) => applyFieldChange(field.key, e.target.value)}
                    placeholder={field.placeholder || ''}
                    className="min-h-[44px] w-full rounded-[10px] border border-line bg-app px-3 text-xs text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
                  />
                </div>
              );
            }

            const strVal = String(rawCurrent || '');
            return (
              <div
                key={field.key}
                data-testid={`world-field-${field.key}`}
                className="space-y-1.5 px-4 py-3"
              >
                <label
                  htmlFor={`world-text-${field.key}`}
                  className="native-caption block font-medium"
                  style={{ color: 'var(--native-text-secondary)' }}
                >
                  {field.label}
                </label>
                <input
                  id={`world-text-${field.key}`}
                  type="text"
                  maxLength={field.maxLength || 120}
                  value={strVal}
                  onChange={(e) => applyFieldChange(field.key, e.target.value)}
                  placeholder={field.placeholder || ''}
                  className="min-h-[44px] w-full rounded-[10px] border border-line bg-app px-3 text-xs text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
                />
              </div>
            );
          })}
        </NativeGroupedList>
      ))}
    </div>
  );
}

export default WorldCatalogFieldsSection;
