import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Edit2, Info, RefreshCw, ShieldAlert, Square, Users, Wallet } from 'lucide-react';
import { formatEpistemicBadge, formatMoney } from '../../utils/formatters';
import { useTranslation } from '../../i18n';
import { useUiStore } from '../../store/uiStore';
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Modal } from '../primitives';

const CATEGORY_LABELS = [
  { key: 'airfare', label: 'Flights & Airfare' },
  { key: 'trainTickets', label: 'Trains & Rail' },
  { key: 'roadTransport', label: 'Road & Intercity Drives' },
  { key: 'localTransfers', label: 'Local Transfers & Commute' },
  { key: 'accommodation', label: 'Accommodation' },
  { key: 'foodCuisine', label: 'Food & Local Cuisine' },
  { key: 'activitiesAttractions', label: 'Activities & Guided Experiences' },
  { key: 'permitsFees', label: 'Permits & Conservation Fees' },
  { key: 'equipmentMisc', label: 'Gear & Misc' },
  { key: 'emergencyContingency', label: 'Emergency Contingency' },
];

export function BudgetTab({
  budget = {},
  fallbackCurrency,
  budgetLimit,
  onOverrideItem,
  onUpdateGroupSize,
  onRegenerateSection,
  isBusy = false,
  isAiRunning = false,
  onStopAi,
}) {
  const { t, locale } = useTranslation();
  const { fxAsOf, fxSource, displayCurrency } = useUiStore();
  const currency = budget.currencyCode || fallbackCurrency || displayCurrency || 'USD';
  const groupSize = Math.max(1, Number(budget.groupSize || 1));

  const [viewMode, setViewMode] = useState('group'); // 'group' | 'per_person'
  const [groupInput, setGroupInput] = useState(String(groupSize));
  const [overrideTarget, setOverrideTarget] = useState(null);
  const [overrideAmount, setOverrideAmount] = useState('');
  const [instructions, setInstructions] = useState('');

  const divisor = viewMode === 'per_person' ? groupSize : 1;

  const verifiedTotal = Number(budget.totalVerified || 0);
  const estimatedTotal = Number(budget.totalEstimated || 0);
  const assumedTotal = Number(budget.totalAssumed || 0);
  const grandTotal = Number(budget.grandTotal || verifiedTotal + estimatedTotal + assumedTotal);
  const perPersonTotal = Number(budget.perPersonTotal || grandTotal / groupSize);

  const normalizedCategories = useMemo(() => {
    const rawCats = budget.categories || {};
    const out = {};
    CATEGORY_LABELS.forEach((c) => {
      out[c.key] = [...(rawCats[c.key] || [])];
    });
    if (rawCats.intlDomesticTransport?.length) {
      out.airfare.push(...rawCats.intlDomesticTransport);
    }
    if (rawCats.permitsActivities?.length) {
      out.activitiesAttractions.push(...rawCats.permitsActivities);
    }
    return out;
  }, [budget.categories]);

  const categoryTotals = useMemo(() => {
    return CATEGORY_LABELS.map((cat) => {
      const items = normalizedCategories[cat.key] || [];
      const sum = items.reduce((acc, item) => acc + Number(item.amount || 0), 0);
      return { ...cat, items, sum };
    });
  }, [normalizedCategories]);

  const maxCatSum = Math.max(1, ...categoryTotals.map((c) => c.sum));

  const openOverride = (categoryKey, item) => {
    setOverrideTarget({ categoryKey, label: item.label, original: item.amount });
    setOverrideAmount(String(item.amount ?? ''));
  };

  const handleOverrideSave = (e) => {
    e.preventDefault();
    if (!overrideTarget || !onOverrideItem) return;
    onOverrideItem({
      categoryKey: overrideTarget.categoryKey,
      label: overrideTarget.label,
      amount: Number(overrideAmount) || 0,
    });
    setOverrideTarget(null);
  };

  const fxDate = budget.fxReferenceAsOf || fxAsOf || 'baseline table';
  const fxSourceLabel =
    (budget.fxSource || fxSource) === 'external_api'
      ? 'ECB / Frankfurter Live FX'
      : 'Curated Reference FX';
  const optimizations = Array.isArray(budget.optimizationsApplied) ? budget.optimizationsApplied : [];
  const alternatives = Array.isArray(budget.alternatives) ? budget.alternatives : [];
  const topShares = useMemo(
    () =>
      categoryTotals
        .filter((c) => c.sum > 0 && grandTotal > 0)
        .map((c) => ({ ...c, pct: Math.round((c.sum / grandTotal) * 1000) / 10 }))
        .sort((a, b) => b.sum - a.sum),
    [categoryTotals, grandTotal]
  );

  return (
    <div className="space-y-6">
      {/* Travel Tier Strategy & Budget Feasibility Alert */}
      {(budget.tierStrategyLabel || optimizations.length > 0 || (budget.withinLimit === false && alternatives.length > 0)) && (
        <div className="space-y-3">
          {budget.tierStrategyLabel && (
            <div className="p-3.5 rounded-xl bg-theme-surface border border-theme-border flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <Info size={14} className="text-theme-accent shrink-0" />
                <span className="font-semibold text-theme-text">Cost Strategy:</span>
                <span className="text-theme-subtle">{budget.tierStrategyLabel}</span>
              </div>
              {optimizations.length > 0 && (
                <Badge variant="accent">Auto-optimized for budget cap</Badge>
              )}
            </div>
          )}

          {optimizations.length > 0 && (
            <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs space-y-1">
              <p className="font-semibold text-emerald-700 dark:text-emerald-300">
                Budget Cap Adjustments Applied
              </p>
              <ul className="list-disc list-inside text-theme-subtle space-y-0.5">
                {optimizations.map((opt, idx) => (
                  <li key={idx}>{opt}</li>
                ))}
              </ul>
            </div>
          )}

          {budget.withinLimit === false && budgetLimit && (
            <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/35 text-xs space-y-2">
              <div className="flex items-start gap-2 text-rose-700 dark:text-rose-300 font-semibold">
                <AlertTriangle size={15} className="shrink-0 mt-0.5" />
                <span>
                  Target budget of {formatMoney(budgetLimit, currency, locale)} is below realistic minimum costs
                  {budget.shortfallAmount > 0
                    ? ` (shortfall ~${formatMoney(budget.shortfallAmount, currency, locale)}).`
                    : '.'}
                </span>
              </div>
              {alternatives.length > 0 && (
                <div className="pl-6 space-y-1">
                  <span className="font-semibold text-theme-text block">Practical Ways to Fit Your Budget:</span>
                  <ul className="list-disc list-inside text-theme-subtle space-y-0.5">
                    {alternatives.map((alt, idx) => (
                      <li key={idx}>{alt}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Top Epistemic Provenance KPIs */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-4">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-theme-subtle">
              {viewMode === 'per_person' ? 'Estimated Per Person' : 'Grand Group Total'}
            </span>
            <p className="text-2xl font-mono font-extrabold text-theme-text mt-1">
              {formatMoney(viewMode === 'per_person' ? perPersonTotal : grandTotal, currency, locale)}
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {budgetLimit ? (
                budget.withinLimit !== false ? (
                  <Badge variant="success" className="gap-1">
                    <CheckCircle2 size={11} /> Within {formatMoney(budgetLimit, currency, locale)} Cap
                  </Badge>
                ) : (
                  <Badge variant="danger" className="gap-1">
                    <ShieldAlert size={11} /> Exceeds {formatMoney(budgetLimit, currency, locale)} Cap
                  </Badge>
                )
              ) : (
                <Badge variant="neutral">Open ceiling</Badge>
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
              Verified Amount
            </span>
            <p className="text-xl font-mono font-bold text-theme-text mt-1">
              {formatMoney(verifiedTotal / divisor, currency, locale)}
            </p>
            <p className="text-[11px] text-theme-subtle mt-1">Traveler-confirmed or catalog verified</p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
              Estimated Amount
            </span>
            <p className="text-xl font-mono font-bold text-theme-text mt-1">
              {formatMoney(estimatedTotal / divisor, currency, locale)}
            </p>
            <p className="text-[11px] text-theme-subtle mt-1">Grounded range from destination costs</p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-theme-subtle">
              Assumed Contingency
            </span>
            <p className="text-xl font-mono font-bold text-theme-text mt-1">
              {formatMoney(assumedTotal / divisor, currency, locale)}
            </p>
            <p className="text-[11px] text-theme-subtle mt-1">
              {t('workspace.fxRateNotice', { source: fxSourceLabel, date: fxDate })}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Group Size Control + 10-Category Breakdown */}
      <Card>
        <CardHeader>
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Wallet size={16} className="text-theme-accent" />
                {t('workspace.budgetTitle')} (10 Categories)
              </CardTitle>
              <CardDescription>
                Click Verify on any line item to lock in your confirmed quote (marks it Verified).
              </CardDescription>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {onUpdateGroupSize && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const parsed = Math.max(1, Math.min(20, Number(groupInput) || 1));
                    onUpdateGroupSize(parsed);
                  }}
                  className="inline-flex items-center gap-1.5 bg-theme-bg border border-theme-border rounded-lg px-2.5 py-1 text-xs"
                >
                  <Users size={13} className="text-theme-accent" />
                  <span className="text-theme-subtle">Group:</span>
                  <input
                    type="number"
                    min="1"
                    max="20"
                    value={groupInput}
                    onChange={(e) => setGroupInput(e.target.value)}
                    className="w-12 bg-transparent font-mono font-bold text-theme-text text-center outline-none"
                    aria-label="Traveler group size"
                  />
                  <Button type="submit" size="sm" variant="ghost" loading={isBusy}>
                    {t('app.apply')}
                  </Button>
                </form>
              )}

              <div className="inline-flex rounded-lg border border-theme-border bg-theme-bg p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setViewMode('group')}
                  className={`px-3 py-1 rounded-md font-semibold cursor-pointer ${
                    viewMode === 'group' ? 'bg-theme-accent text-white' : 'text-theme-subtle hover:text-theme-text'
                  }`}
                >
                  {t('workspace.groupTotalView', { count: groupSize })}
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('per_person')}
                  className={`px-3 py-1 rounded-md font-semibold cursor-pointer ${
                    viewMode === 'per_person' ? 'bg-theme-accent text-white' : 'text-theme-subtle hover:text-theme-text'
                  }`}
                >
                  {t('workspace.perPersonView')}
                </button>
              </div>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {grandTotal > 0 && (
            <div className="space-y-1.5">
              <div className="h-3 w-full rounded-full overflow-hidden flex bg-theme-bg border border-theme-border">
                <div
                  className="bg-emerald-500 h-full"
                  style={{ width: `${(verifiedTotal / grandTotal) * 100}%` }}
                  title={`Verified: ${formatMoney(verifiedTotal, currency, locale)}`}
                />
                <div
                  className="bg-amber-500 h-full"
                  style={{ width: `${(estimatedTotal / grandTotal) * 100}%` }}
                  title={`Estimated: ${formatMoney(estimatedTotal, currency, locale)}`}
                />
                <div
                  className="bg-slate-400 h-full"
                  style={{ width: `${(assumedTotal / grandTotal) * 100}%` }}
                  title={`Assumed: ${formatMoney(assumedTotal, currency, locale)}`}
                />
              </div>
              <div className="flex flex-wrap gap-4 text-[11px] text-theme-subtle">
                <span className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" /> Verified
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-amber-500" /> Estimated
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-slate-400" /> Assumed
                </span>
              </div>
            </div>
          )}

          {/* Where Your Money Goes Summary */}
          {topShares.length > 0 && (
            <div className="p-3.5 rounded-xl bg-theme-bg border border-theme-border space-y-2">
              <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-theme-subtle block">
                Where Your Money Goes
              </span>
              <div className="flex flex-wrap gap-2">
                {topShares.slice(0, 6).map((row) => (
                  <Badge key={row.key} variant="neutral" className="text-[11px] font-mono">
                    {row.label}: {row.pct}%
                  </Badge>
                ))}
              </div>
            </div>
          )}

          {/* 10 Category Bars + Line Items */}
          <div className="grid md:grid-cols-2 gap-4 pt-2">
            {categoryTotals.map((cat) => (
              <div key={cat.key} className="p-4 rounded-xl bg-theme-bg/60 border border-theme-border space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs font-bold text-theme-text">{cat.label}</span>
                  <span className="font-mono text-xs font-bold text-theme-accent">
                    {formatMoney(cat.sum / divisor, currency, locale)}
                  </span>
                </div>
                <div className="w-full h-1.5 bg-theme-surface rounded-full overflow-hidden">
                  <div
                    className="h-full bg-theme-accent"
                    style={{ width: `${Math.min(100, (cat.sum / maxCatSum) * 100)}%` }}
                  />
                </div>

                {cat.items.length === 0 ? (
                  <p className="text-xs text-theme-subtle italic">No line items in this category.</p>
                ) : (
                  <div className="space-y-2 pt-1">
                    {cat.items.map((item, idx) => {
                      const badge = formatEpistemicBadge(item.epistemicStatus);
                      return (
                        <div
                          key={`${item.label}-${idx}`}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs py-1.5 border-t border-theme-border/40"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-medium text-theme-text">{item.label}</span>
                              <Badge variant={badge.variant} className="text-[10px]">
                                {badge.label}
                              </Badge>
                            </div>
                            {item.note && <p className="text-[11px] text-theme-subtle">{item.note}</p>}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="font-mono font-semibold text-theme-text">
                              {formatMoney(Number(item.amount || 0) / divisor, currency, locale)}
                            </span>
                            {onOverrideItem && (
                              <Button
                                size="sm"
                                variant="ghost"
                                icon={Edit2}
                                onClick={() => openOverride(cat.key, item)}
                              >
                                Verify
                              </Button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {onRegenerateSection && (
        <div className="flex flex-col sm:flex-row gap-2 bg-theme-surface border border-theme-border rounded-2xl p-4">
          <Input
            placeholder="Budget recalculation note (e.g., Shift accommodation tier to boutique homestays)..."
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
          />
          <Button
            variant="secondary"
            icon={RefreshCw}
            loading={isAiRunning}
            disabled={isBusy}
            onClick={() => {
              onRegenerateSection(instructions);
              setInstructions('');
            }}
          >
            Recalculate Budget
          </Button>
          {isAiRunning && onStopAi && (
            <Button
              variant="secondary"
              icon={Square}
              onClick={onStopAi}
              className="border-rose-500/40 text-rose-600 dark:text-rose-400"
            >
              {t('aiGuard.stopGeneration')}
            </Button>
          )}
        </div>
      )}

      <Modal
        isOpen={Boolean(overrideTarget)}
        onClose={() => setOverrideTarget(null)}
        title="Verify Confirmed Group Expense Amount"
        maxWidth="max-w-md"
      >
        <form onSubmit={handleOverrideSave} className="space-y-4">
          <p className="text-xs text-theme-subtle">
            Updating <strong className="text-theme-text">{overrideTarget?.label}</strong> marks the full group line item as{' '}
            <strong className="text-emerald-600 dark:text-emerald-400">Verified</strong> and recalculates per-person &amp; group totals.
          </p>
          <Input
            label={`Confirmed Group Amount (${currency})`}
            type="number"
            min="0"
            step="1"
            value={overrideAmount}
            onChange={(e) => setOverrideAmount(e.target.value)}
            required
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setOverrideTarget(null)}>
              {t('app.cancel')}
            </Button>
            <Button type="submit" loading={isBusy}>
              {t('workspace.saveOverrides')}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
