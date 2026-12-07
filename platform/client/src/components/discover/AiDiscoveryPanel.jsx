import React, { useState } from 'react';
import {
  ArrowRight,
  Calendar,
  Compass,
  Globe,
  HelpCircle,
  RefreshCw,
  Route,
  Sparkles,
  Square,
  Wallet,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from '../../i18n';
import { localizePlaceLabel } from '../../i18n/placeNames';
import { useAuthStore } from '../../store/authStore';
import { useUiStore } from '../../store/uiStore';
import api from '../../utils/api';
import { getDestinationImage } from '../../utils/destinationMedia';
import { useAiOperation } from '../../utils/useAiOperation';
import {
  formatDistance,
  formatFreshnessLabel,
  formatMoney,
  normalizeDailyCosts,
} from '../../utils/formatters';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input, Select } from '../primitives';
import { useToast } from '../ui/ToastProvider';

export function AiDiscoveryPanel({
  discoveryResult,
  isLoading,
  onRefine,
  onStop,
  initialQuery = '',
}) {
  const { t, locale, language } = useTranslation();
  const { isAuthenticated, openAuthModal } = useAuthStore();
  const { displayCurrency, unitSystem } = useUiStore();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const saveTripOp = useAiOperation({ cooldownMs: 1500 });

  const [followUpAnswers, setFollowUpAnswers] = useState({});
  const [creatingTripSlug, setCreatingTripSlug] = useState('');

  if (!discoveryResult && !isLoading) return null;

  const eff = discoveryResult?.effectivePreferences || {};
  const researched = discoveryResult?.researchedDestination;
  const preview = discoveryResult?.quickPreview;
  const ranked = discoveryResult?.rankedDestinations || [];
  const questions = discoveryResult?.followUpQuestions || [];

  const primaryDest = preview?.destination || researched || ranked[0]?.destination;

  const handleRefineSubmit = (e) => {
    e?.preventDefault();
    if (!onRefine || isLoading) return;
    const payload = {
      queryText: initialQuery || `Trip to ${eff.targetDestination || primaryDest?.name || 'destination'}`,
      currencyCode: displayCurrency,
    };
    if (followUpAnswers.homeOrigin) payload.homeOrigin = followUpAnswers.homeOrigin;
    if (followUpAnswers.preferredSeasons) payload.targetSeason = followUpAnswers.preferredSeasons;
    if (followUpAnswers.maxBudget && Number(followUpAnswers.maxBudget) > 0) {
      payload.maxBudget = Number(followUpAnswers.maxBudget);
    }
    if (followUpAnswers.travelerType) payload.travelerType = followUpAnswers.travelerType;
    onRefine(payload);
  };

  const handleSaveAsTrip = async (destObj) => {
    if (!destObj?.id && !destObj?.slug) return;
    if (!isAuthenticated) {
      openAuthModal({
        mode: 'register',
        reason: t('aiGuard.authRequiredReason'),
      });
      return;
    }
    const slugKey = destObj.slug || destObj.id;
    setCreatingTripSlug(slugKey);
    await saveTripOp.run(
      async (signal) => {
        const tripRes = await api.post(
          '/trips',
          {
            destId: destObj.id || destObj.slug,
            title: `${destObj.name} (${eff.defaultDurationDays || 5} Days)`,
            originLocation: followUpAnswers.homeOrigin || eff.homeOrigin || '',
            durationDays: Number(eff.defaultDurationDays || 5),
            currencyCode: eff.currencyCode || displayCurrency || 'USD',
            budgetLimit: eff.maxBudget || (followUpAnswers.maxBudget ? Number(followUpAnswers.maxBudget) : undefined),
            travelStyle: eff.travelStyle || 'balanced',
            travelerType: followUpAnswers.travelerType || eff.travelerType || 'solo_backpacker',
            groupSize: Number(eff.groupSize || 1),
            preferredTransportModes: eff.transportModes || ['air', 'train', 'road', 'walking'],
          },
          { signal }
        );
        const createdTrip = tripRes.data;
        await api.post(`/trips/${createdTrip.id}/generate`, {}, { signal });
        return createdTrip;
      },
      {
        label: `Trip plan for ${destObj.name}`,
        onSuccess: (createdTrip) => {
          showToast('success', destObj.name, t('landing.openingTrip'));
          navigate(`/trips/${createdTrip.id}`);
        },
        onError: (err) => {
          showToast('error', 'Trip Creation Failed', err.message || 'Could not create trip plan.');
        },
      }
    );
    setCreatingTripSlug('');
  };

  return (
    <Card className="border-theme-accent/40 shadow-lg bg-theme-surface/95">
      <CardHeader className="pb-3 border-b border-theme-border/70">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Sparkles size={18} className="text-theme-accent" />
              <span>{t('landing.discoverResultTitle')}</span>
            </CardTitle>
            {discoveryResult?.extractedDestination && (
              <p className="text-xs text-theme-subtle mt-1">
                Detected destination:{' '}
                <strong className="text-theme-text">{discoveryResult.extractedDestination}</strong> ·{' '}
                {eff.defaultDurationDays || 5} days ·{' '}
                {t(`travelerTypes.${eff.travelerType || 'solo_backpacker'}`)}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            {isLoading && onStop && (
              <Button size="sm" variant="danger" icon={Square} onClick={onStop}>
                {t('aiGuard.stopBtn')}
              </Button>
            )}
            {primaryDest && (
              <Badge variant={primaryDest.dataSource === 'researched_api' ? 'verified' : 'primary'}>
                {primaryDest.dataSource === 'researched_api'
                  ? t('landing.outOfCatalogTag')
                  : t('landing.catalogMatchTag')}
              </Badge>
            )}
          </div>
        </div>
      </CardHeader>

      <CardContent className="pt-5 space-y-6">
        {isLoading && !discoveryResult ? (
          <div className="py-8 flex flex-col items-center gap-3 text-center text-sm text-theme-subtle">
            <span>{t('aiGuard.runningLabel', { task: initialQuery || 'your journey' })}</span>
            {onStop && (
              <Button size="sm" variant="danger" icon={Square} onClick={onStop}>
                {t('aiGuard.stopBtn')}
              </Button>
            )}
          </div>
        ) : (
          <>
            {/* Interactive Follow-Up Questions if optional trip details were missing */}
            {questions.length > 0 && (
              <form
                onSubmit={handleRefineSubmit}
                className="p-4 rounded-xl bg-theme-bg border border-theme-border space-y-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-theme-accent flex items-center gap-1.5">
                      <HelpCircle size={14} /> {t('landing.missingInfoTitle')}
                    </h4>
                    <p className="text-xs text-theme-subtle mt-0.5">{t('landing.missingInfoSubtitle')}</p>
                  </div>
                  <Button type="submit" size="sm" variant="secondary" icon={RefreshCw} loading={isLoading}>
                    {t('landing.refinePlan')}
                  </Button>
                </div>

                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {questions.map((q) => (
                    <div key={q.field} className="space-y-1.5">
                      <span className="text-xs font-semibold text-theme-text block">{q.question}</span>
                      {q.inputType === 'select' ? (
                        <Select
                          size="sm"
                          ariaLabel={q.question}
                          placeholder="Select option…"
                          value={followUpAnswers[q.field] || ''}
                          options={(q.suggestedOptions || []).map((opt) => ({
                            value: opt,
                            label:
                              q.field === 'travelerType'
                                ? t(`travelerTypes.${opt}`, opt.replace('_', ' '))
                                : opt.charAt(0).toUpperCase() + opt.slice(1),
                          }))}
                          onChange={(val) => setFollowUpAnswers((prev) => ({ ...prev, [q.field]: val }))}
                        />
                      ) : (
                        <Input
                          type={q.inputType === 'number' ? 'number' : 'text'}
                          placeholder={q.suggestedOptions?.[0] || ''}
                          value={followUpAnswers[q.field] || ''}
                          onChange={(e) =>
                            setFollowUpAnswers((prev) => ({ ...prev, [q.field]: e.target.value }))
                          }
                        />
                      )}
                      {q.suggestedOptions?.length > 0 && q.inputType !== 'select' && (
                        <div className="flex flex-wrap gap-1">
                          {q.suggestedOptions.slice(0, 3).map((opt) => (
                            <button
                              key={opt}
                              type="button"
                              onClick={() =>
                                setFollowUpAnswers((prev) => ({ ...prev, [q.field]: opt }))
                              }
                              className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-theme-surface border border-theme-border hover:border-theme-accent text-theme-subtle hover:text-theme-accent cursor-pointer"
                            >
                              {opt}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </form>
            )}

            {/* Primary Spotlight + Instant Multi-Day Preview */}
            {primaryDest && (
              <div className="grid lg:grid-cols-12 gap-5 items-start">
                <div className="lg:col-span-5 space-y-3 p-4 rounded-xl bg-theme-bg border border-theme-border">
                  <div className="flex items-start gap-3">
                    <img
                      src={getDestinationImage(primaryDest)}
                      alt={primaryDest.name}
                      className="w-20 h-20 rounded-lg object-cover border border-theme-border shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant={formatFreshnessLabel(primaryDest.dataSource).variant}>
                          {formatFreshnessLabel(primaryDest.dataSource).label}
                        </Badge>
                      </div>
                      <h3 className="font-display font-bold text-lg text-theme-text mt-1 truncate">
                        {primaryDest.name}
                      </h3>
                      <p className="text-xs text-theme-subtle flex items-center gap-1">
                        <Globe size={12} className="text-theme-accent" />{' '}
                        {localizePlaceLabel(primaryDest.country, language)}
                      </p>
                    </div>
                  </div>
                  <p className="text-xs text-theme-subtle leading-relaxed">{primaryDest.summary}</p>

                  {preview?.budgetSummary && (
                    <div className="p-3 rounded-lg bg-theme-surface border border-theme-border/80 flex items-center justify-between text-xs">
                      <span className="flex items-center gap-1.5 text-theme-subtle">
                        <Wallet size={13} className="text-theme-accent" />
                        <span>
                          Est. {eff.defaultDurationDays || 5}d ({preview.budgetSummary.groupSize || 1} pax)
                        </span>
                      </span>
                      <span className="font-mono font-bold text-theme-text">
                        {formatMoney(preview.budgetSummary.grandTotal, preview.budgetSummary.currencyCode, locale)}
                      </span>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button
                      icon={Sparkles}
                      loading={saveTripOp.isRunning && creatingTripSlug === (primaryDest.slug || primaryDest.id)}
                      disabled={saveTripOp.isRunning || saveTripOp.isCoolingDown}
                      onClick={() => handleSaveAsTrip(primaryDest)}
                    >
                      {t('landing.saveAsTrip')}
                    </Button>
                    {saveTripOp.isRunning && (
                      <Button size="sm" variant="danger" icon={Square} onClick={saveTripOp.stop}>
                        {t('aiGuard.stopBtn')}
                      </Button>
                    )}
                    <Link to={`/destinations/${primaryDest.slug || primaryDest.id}`}>
                      <Button variant="secondary" icon={Compass}>
                        Inspect Region
                      </Button>
                    </Link>
                  </div>
                </div>

                {/* Live Route + Initial Day Plans Preview */}
                <div className="lg:col-span-7 space-y-3">
                  {preview?.routeSegments?.length > 0 && (
                    <div className="p-3.5 rounded-xl bg-theme-bg border border-theme-border space-y-2">
                      <span className="text-xs font-mono font-bold uppercase tracking-wider text-theme-accent flex items-center gap-1.5">
                        <Route size={13} /> Multi-Modal Approach & Local Segments
                      </span>
                      <div className="flex flex-wrap gap-2">
                        {preview.routeSegments.slice(0, 4).map((seg) => (
                          <div
                            key={seg.id}
                            className="px-2.5 py-1.5 rounded-lg bg-theme-surface border border-theme-border text-xs"
                          >
                            <span className="font-mono uppercase text-[10px] text-theme-accent font-bold">
                              {seg.mode.replace('_', ' ')}
                            </span>{' '}
                            <span className="text-theme-text font-medium">{seg.title}</span>{' '}
                            <span className="text-theme-subtle">
                              ({formatDistance(seg.distanceKm, unitSystem, locale)})
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {preview?.dayPlans?.length > 0 && (
                    <div className="p-3.5 rounded-xl bg-theme-bg border border-theme-border space-y-2.5">
                      <span className="text-xs font-mono font-bold uppercase tracking-wider text-theme-text flex items-center gap-1.5">
                        <Calendar size={13} className="text-theme-accent" /> {t('landing.suggestedPlanSummary')}
                      </span>
                      <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                        {preview.dayPlans.map((dp) => (
                          <div
                            key={dp.dayNumber}
                            className="p-2.5 rounded-lg bg-theme-surface border border-theme-border/70 text-xs space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2 font-semibold text-theme-text">
                              <span>{dp.title}</span>
                              <span className="font-mono text-[11px] text-theme-subtle">
                                {formatDistance(dp.distanceKm, unitSystem, locale)}
                              </span>
                            </div>
                            <p className="text-[11px] text-theme-subtle">
                              {(dp.activities || []).map((a) => `${a.timeSlot}: ${a.title}`).join(' · ')}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Additional Ranked Catalog Candidates */}
            {ranked.length > 1 && (
              <div className="space-y-2">
                <span className="text-xs font-mono uppercase tracking-wider text-theme-subtle block">
                  Also Recommended ({ranked.length - 1} alternatives)
                </span>
                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {ranked.slice(1, 4).map((item) => {
                    const costs = normalizeDailyCosts(item.destination.baselineDailyCosts);
                    return (
                      <div
                        key={item.destination.id}
                        className="p-3 rounded-xl bg-theme-bg border border-theme-border flex flex-col justify-between gap-2"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-sm text-theme-text truncate">
                              {item.destination.name}
                            </span>
                            <Badge variant="verified">
                              {Math.round(item.totalScore * 100)}%
                            </Badge>
                          </div>
                          <p className="text-[11px] text-theme-subtle mt-1 line-clamp-2">
                            {item.explanation}
                          </p>
                        </div>
                        <div className="flex items-center justify-between text-[11px] pt-1 border-t border-theme-border/50">
                          <span className="font-mono text-theme-text">
                            {formatMoney(item.estimatedGroundTotal, item.currencyCode || costs.currencyCode, locale)}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleSaveAsTrip(item.destination)}
                            className="text-theme-accent font-semibold hover:underline cursor-pointer inline-flex items-center gap-1"
                          >
                            <span>Plan</span>
                            <ArrowRight size={11} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
