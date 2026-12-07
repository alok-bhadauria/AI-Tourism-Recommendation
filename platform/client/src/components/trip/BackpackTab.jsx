import React, { useMemo, useState } from 'react';
import {
  Backpack,
  BookmarkPlus,
  CheckSquare,
  Edit3,
  FileText,
  FolderOpen,
  HeartPulse,
  PhoneCall,
  PlugZap,
  Plus,
  RefreshCw,
  ShieldAlert,
  Square,
  Trash2,
  Wallet,
} from 'lucide-react';
import { formatEpistemicBadge } from '../../utils/formatters';
import { useTranslation } from '../../i18n';
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Select } from '../primitives';

const BACKPACK_CATEGORIES = [
  { key: 'essentialDocuments', description: 'Passports, IDs, conservation permits, visas, travel insurance.' },
  { key: 'clothing', description: 'Base layers, outer shells, seasonal attire, and extra layers.' },
  { key: 'footwear', description: 'Broken-in walking/hiking shoes, camp sandals, wool socks.' },
  { key: 'personalCare', description: 'Toiletries, sunscreen, lip balm, quick-dry towel.' },
  { key: 'electronics', description: 'Power bank, adapters, headlamp, cables, offline map device.' },
  { key: 'firstAidMedication', description: 'Prescriptions, oral rehydration, blister care, altitude/motion meds.' },
  { key: 'trekkingAdventure', description: 'Daypack, hydration bottles, trekking poles, terrain hardware.' },
  { key: 'destinationSpecific', description: 'Modesty scarves, monsoon covers, insect repellent, cash/forex.' },
  { key: 'optionalConvenience', description: 'Camera kit, journal, travel pillow, comfort extras.' },
];

export function BackpackTab({
  backpack = {},
  essentials = null,
  travelerType = 'solo_backpacker',
  packingTemplates = [],
  onToggleItem,
  onAddCustomItem,
  onEditCustomItem,
  onDeleteCustomItem,
  onSaveTemplate,
  onApplyTemplate,
  onDeleteTemplate,
  onRegenerateSection,
  isBusy = false,
  isAiRunning = false,
  onStopAi,
}) {
  const { t } = useTranslation();
  const [filterMode, setFilterMode] = useState('all');
  const [instructions, setInstructions] = useState('');
  const [newItemInputs, setNewItemInputs] = useState({});
  const [editingItem, setEditingItem] = useState(null);
  const [templateName, setTemplateName] = useState('');
  const [selectedTemplateId, setSelectedTemplateId] = useState('');

  // Seamlessly normalize any legacy 5-bucket payload into the 9 structured categories
  const normalizedBackpack = useMemo(() => {
    const out = {};
    BACKPACK_CATEGORIES.forEach((b) => {
      out[b.key] = [...(backpack?.[b.key] || [])];
    });
    if (backpack?.documentsPermitsEssentials?.length) {
      out.essentialDocuments.push(...backpack.documentsPermitsEssentials);
    }
    if (backpack?.mustCarry?.length) {
      out.clothing.push(...backpack.mustCarry);
    }
    if (backpack?.recommended?.length) {
      out.personalCare.push(...backpack.recommended);
    }
    if (backpack?.destinationSpecificEquipment?.length) {
      out.trekkingAdventure.push(...backpack.destinationSpecificEquipment);
    }
    if (backpack?.optional?.length) {
      out.optionalConvenience.push(...backpack.optional);
    }
    return out;
  }, [backpack]);

  const stats = useMemo(() => {
    let total = 0;
    let checked = 0;
    BACKPACK_CATEGORIES.forEach((b) => {
      const items = normalizedBackpack[b.key] || [];
      total += items.length;
      checked += items.filter((item) => item.checked).length;
    });
    const pct = total > 0 ? Math.round((checked / total) * 100) : 0;
    return { total, checked, pct };
  }, [normalizedBackpack]);

  const handleAddSubmit = (e, bucketKey) => {
    e.preventDefault();
    const label = (newItemInputs[bucketKey] || '').trim();
    if (!label || !onAddCustomItem) return;
    onAddCustomItem(bucketKey, label, 'Custom traveler entry');
    setNewItemInputs((prev) => ({ ...prev, [bucketKey]: '' }));
  };

  const handleSaveTemplateSubmit = (e) => {
    e.preventDefault();
    if (!templateName.trim() || !onSaveTemplate) return;
    onSaveTemplate({
      name: templateName.trim(),
      travelerType,
      description: `Saved ${stats.total}-item checklist`,
      categories: normalizedBackpack,
    });
    setTemplateName('');
  };

  const activeTemplateObj = packingTemplates.find((tpl) => tpl.id === selectedTemplateId);

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Backpack size={16} className="text-theme-accent" />
                {t('workspace.backpackTitle')}
              </CardTitle>
              <CardDescription>
                Tailored to destination terrain, elevation advisories, traveler profile, and local climate.
              </CardDescription>
            </div>
            <div className="text-right">
              <span className="font-mono text-lg font-bold text-theme-text">
                {stats.checked} / {stats.total} packed ({stats.pct}%)
              </span>
              <div className="w-44 h-2 bg-theme-bg border border-theme-border rounded-full overflow-hidden mt-1 ml-auto">
                <div
                  className="h-full bg-theme-accent transition-all duration-300"
                  style={{ width: `${stats.pct}%` }}
                />
              </div>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {[
              { id: 'all', label: 'All Items' },
              { id: 'unpacked', label: 'Remaining' },
              { id: 'packed', label: 'Packed' },
            ].map((mode) => (
              <button
                key={mode.id}
                type="button"
                onClick={() => setFilterMode(mode.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${
                  filterMode === mode.id
                    ? 'bg-theme-accent text-white'
                    : 'bg-theme-bg border border-theme-border text-theme-subtle hover:text-theme-text'
                }`}
              >
                {mode.label}
              </button>
            ))}
          </div>

          {/* Reusable Packing Templates Toolbar */}
          {(onSaveTemplate || onApplyTemplate) && (
            <div className="p-3.5 rounded-xl bg-theme-bg border border-theme-border grid lg:grid-cols-2 gap-3 items-end">
              {onSaveTemplate && (
                <form onSubmit={handleSaveTemplateSubmit} className="flex gap-2 items-end">
                  <div className="flex-1">
                    <Input
                      label={t('workspace.packingTemplates')}
                      placeholder="Template name (e.g., Winter Himalayan Kit)..."
                      value={templateName}
                      onChange={(e) => setTemplateName(e.target.value)}
                    />
                  </div>
                  <Button type="submit" size="sm" variant="secondary" icon={BookmarkPlus} loading={isBusy}>
                    {t('workspace.saveAsTemplate')}
                  </Button>
                </form>
              )}

              {onApplyTemplate && (
                <div className="flex gap-2 items-end">
                  <div className="flex-1 space-y-1.5">
                    <span className="text-xs font-semibold text-theme-text block">Load Saved Template</span>
                    <Select
                      size="sm"
                      ariaLabel="Select packing template"
                      placeholder={
                        packingTemplates.length ? 'Choose saved template…' : 'No saved templates yet'
                      }
                      value={selectedTemplateId}
                      options={packingTemplates.map((tpl) => ({
                        value: tpl.id,
                        label: tpl.name,
                        hint: t(`travelerTypes.${tpl.travelerType}`, tpl.travelerType),
                      }))}
                      onChange={setSelectedTemplateId}
                    />
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    icon={FolderOpen}
                    disabled={!activeTemplateObj}
                    loading={isBusy}
                    onClick={() => activeTemplateObj && onApplyTemplate(activeTemplateObj)}
                  >
                    {t('workspace.applyTemplate')}
                  </Button>
                  {onDeleteTemplate && activeTemplateObj && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="text-rose-500"
                      onClick={() => {
                        onDeleteTemplate(activeTemplateObj.id);
                        setSelectedTemplateId('');
                      }}
                    >
                      <Trash2 size={14} />
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {essentials && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <ShieldAlert size={16} className="text-theme-accent" />
              Entry Requirements, Safety &amp; Local Essentials
            </CardTitle>
            <CardDescription>
              End-to-end documentation, permits, health precautions, local payments, SIM/plug standards, and emergency helplines.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid md:grid-cols-2 xl:grid-cols-3 gap-4 text-xs">
            {[
              { key: 'visaAndEntry', title: 'Visa & Entry Documents', icon: FileText },
              { key: 'permitsAndFees', title: 'Permits & Local Authorizations', icon: CheckSquare },
              { key: 'healthAndSafety', title: 'Health, Hydration & Altitude', icon: HeartPulse },
              { key: 'moneyAndPayments', title: 'Money, Cards & Cash Tips', icon: Wallet },
              { key: 'connectivityAndPower', title: 'SIM, Offline Maps & Power Plugs', icon: PlugZap },
              { key: 'localCustomsAndRules', title: 'Local Customs, Dress & Rules', icon: ShieldAlert },
            ].map(({ key, title, icon: SecIcon }) => {
              const rows = essentials[key] || [];
              if (!rows.length) return null;
              return (
                <div key={key} className="p-3.5 rounded-xl bg-theme-bg border border-theme-border space-y-2">
                  <div className="flex items-center gap-2 font-semibold text-theme-text">
                    <SecIcon size={14} className="text-theme-accent shrink-0" aria-hidden="true" />
                    <span>{title}</span>
                  </div>
                  <ul className="space-y-1.5 text-theme-subtle leading-relaxed list-disc list-inside">
                    {rows.map((bullet, idx) => (
                      <li key={idx} className="text-theme-text/90">
                        {bullet}
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}

            {essentials.emergencyNumbers?.length > 0 && (
              <div className="md:col-span-2 xl:col-span-3 p-3.5 rounded-xl bg-rose-500/8 border border-rose-500/25 flex flex-wrap items-center gap-3">
                <span className="inline-flex items-center gap-1.5 font-semibold text-rose-700 dark:text-rose-300">
                  <PhoneCall size={14} aria-hidden="true" />
                  Emergency Contacts:
                </span>
                <div className="flex flex-wrap gap-2">
                  {essentials.emergencyNumbers.map((num, idx) => (
                    <Badge key={idx} variant="danger" className="font-mono">
                      {num}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-5">
        {BACKPACK_CATEGORIES.map((bucket) => {
          const rawItems = normalizedBackpack[bucket.key] || [];
          const filtered = rawItems.filter((item) => {
            if (filterMode === 'unpacked') return !item.checked;
            if (filterMode === 'packed') return Boolean(item.checked);
            return true;
          });

          const IconComp = bucket.key === 'essentialDocuments' ? FileText : Backpack;

          return (
            <Card key={bucket.key} className="flex flex-col justify-between">
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-sm">
                    <IconComp size={15} className="text-theme-accent shrink-0" />
                    <span>{t(`backpackCategories.${bucket.key}`)}</span>
                  </CardTitle>
                  <Badge variant="neutral">
                    {rawItems.filter((i) => i.checked).length}/{rawItems.length}
                  </Badge>
                </div>
                <CardDescription className="text-xs">{bucket.description}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 flex-1 flex flex-col justify-between">
                {filtered.length === 0 ? (
                  <p className="text-xs text-theme-subtle italic">No items in this view.</p>
                ) : (
                  <div className="space-y-2">
                    {filtered.map((item) => {
                      const prov = formatEpistemicBadge(item.provenance || 'estimated');
                      const isEditing =
                        editingItem?.bucket === bucket.key && editingItem?.id === item.id;

                      if (isEditing) {
                        return (
                          <div
                            key={item.id || item.item}
                            className="p-2.5 rounded-xl bg-theme-bg border border-theme-accent/60 space-y-2"
                          >
                            <Input
                              value={editingItem.item}
                              onChange={(e) =>
                                setEditingItem((prev) => ({ ...prev, item: e.target.value }))
                              }
                            />
                            <Input
                              placeholder="Note (optional)"
                              value={editingItem.categoryNote}
                              onChange={(e) =>
                                setEditingItem((prev) => ({ ...prev, categoryNote: e.target.value }))
                              }
                            />
                            <div className="flex justify-end gap-1.5">
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => setEditingItem(null)}
                              >
                                {t('app.cancel')}
                              </Button>
                              <Button
                                size="sm"
                                onClick={() => {
                                  if (onEditCustomItem && editingItem.item.trim()) {
                                    onEditCustomItem(
                                      bucket.key,
                                      item.id,
                                      editingItem.item.trim(),
                                      editingItem.categoryNote.trim(),
                                      item.checked
                                    );
                                  }
                                  setEditingItem(null);
                                }}
                              >
                                {t('app.save')}
                              </Button>
                            </div>
                          </div>
                        );
                      }

                      return (
                        <div
                          key={item.id || item.item}
                          className="flex items-start gap-2.5 p-2.5 rounded-xl bg-theme-bg/70 hover:bg-theme-bg border border-theme-border/60 transition-colors"
                        >
                          <button
                            type="button"
                            disabled={!onToggleItem}
                            onClick={() =>
                              onToggleItem && onToggleItem(bucket.key, item.id, !item.checked)
                            }
                            className="mt-0.5 shrink-0 cursor-pointer disabled:cursor-default"
                            aria-label={`Toggle ${item.item}`}
                          >
                            {item.checked ? (
                              <CheckSquare size={16} className="text-emerald-500" />
                            ) : (
                              <Square size={16} className="text-theme-subtle" />
                            )}
                          </button>

                          <div className="flex-1 min-w-0">
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <span
                                className={`text-xs font-semibold ${
                                  item.checked ? 'line-through text-theme-subtle' : 'text-theme-text'
                                }`}
                              >
                                {item.item}
                              </span>
                              <Badge variant={prov.variant} className="text-[10px]">
                                {prov.label}
                              </Badge>
                            </div>
                            {item.categoryNote && (
                              <p className="text-[11px] text-theme-subtle mt-0.5">
                                {item.categoryNote}
                              </p>
                            )}
                          </div>

                          {(onEditCustomItem || onDeleteCustomItem) && (
                            <div className="flex items-center gap-0.5 shrink-0">
                              {onEditCustomItem && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditingItem({
                                      bucket: bucket.key,
                                      id: item.id,
                                      item: item.item,
                                      categoryNote: item.categoryNote || '',
                                    })
                                  }
                                  className="p-1 text-theme-subtle hover:text-theme-text cursor-pointer"
                                  aria-label={`Edit ${item.item}`}
                                >
                                  <Edit3 size={12} />
                                </button>
                              )}
                              {onDeleteCustomItem && (
                                <button
                                  type="button"
                                  onClick={() => onDeleteCustomItem(bucket.key, item.id)}
                                  className="p-1 text-rose-500 hover:text-rose-600 cursor-pointer"
                                  aria-label={`Delete ${item.item}`}
                                >
                                  <Trash2 size={12} />
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {onAddCustomItem && (
                  <form
                    onSubmit={(e) => handleAddSubmit(e, bucket.key)}
                    className="flex gap-1.5 pt-2 border-t border-theme-border/50"
                  >
                    <input
                      type="text"
                      placeholder={t('workspace.addItemPlaceholder')}
                      value={newItemInputs[bucket.key] || ''}
                      onChange={(e) =>
                        setNewItemInputs((prev) => ({ ...prev, [bucket.key]: e.target.value }))
                      }
                      className="flex-1 min-w-0 bg-theme-bg border border-theme-border rounded-lg px-2.5 py-1.5 text-xs text-theme-text outline-none focus:border-theme-accent"
                    />
                    <Button type="submit" size="sm" variant="secondary" icon={Plus}>
                      {t('app.add')}
                    </Button>
                  </form>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>

      {onRegenerateSection && (
        <div className="flex flex-col sm:flex-row gap-2 bg-theme-surface border border-theme-border rounded-2xl p-4">
          <Input
            placeholder="Add packing focus (e.g., Carrying toddler gear or winter photography camera kit)..."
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
            Regenerate Backpack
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
    </div>
  );
}
