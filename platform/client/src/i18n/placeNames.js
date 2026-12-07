/**
 * Presentation-layer localization helpers for country and geographic display names.
 * Canonical identifiers, database records, and slugs remain untouched internally.
 */

const EN_SCRIPT_NORMALIZATION = {
  'नेपाल': 'Nepal',
  'भारत': 'India',
  'जापान': 'Japan',
  'दिल्ली': 'Delhi',
  'नई दिल्ली': 'New Delhi',
};

const HI_COUNTRY_LABELS = {
  india: 'भारत',
  nepal: 'नेपाल',
  japan: 'जापान',
  switzerland: 'स्विट्ज़रलैंड',
  italy: 'इटली',
  france: 'फ़्रांस',
  peru: 'पेरू',
  greece: 'यूनान',
  thailand: 'थाईलैंड',
  indonesia: 'इंडोनेशिया',
  vietnam: 'वियतनाम',
  scotland: 'स्कॉटलैंड',
  morocco: 'मोरक्को',
  portugal: 'पुर्तगाल',
  iceland: 'आइसलैंड',
  norway: 'नॉर्वे',
  newzealand: 'न्यूज़ीलैंड',
  'new zealand': 'न्यूज़ीलैंड',
  'united kingdom': 'यूनाइटेड किंगडम',
  'united states': 'संयुक्त राज्य अमेरिका',
  'sri lanka': 'श्रीलंका',
};

/**
 * Render a country or destination display label appropriate for the active UI language
 * while guaranteeing English mode never exposes leaked Devanagari script artifacts.
 */
export function localizePlaceLabel(rawLabel, language = 'en') {
  if (!rawLabel || typeof rawLabel !== 'string') return '';
  const trimmed = rawLabel.trim();

  if (language !== 'hi') {
    if (EN_SCRIPT_NORMALIZATION[trimmed]) {
      return EN_SCRIPT_NORMALIZATION[trimmed];
    }
    // Check substring script fixes e.g. "Kathmandu, नेपाल" -> "Kathmandu, Nepal"
    let cleaned = trimmed;
    for (const [dev, eng] of Object.entries(EN_SCRIPT_NORMALIZATION)) {
      if (cleaned.includes(dev)) {
        cleaned = cleaned.replaceAll(dev, eng);
      }
    }
    return cleaned;
  }

  // In Hindi mode, translate known country tokens cleanly while preserving proper nouns
  const parts = trimmed.split(/\s*[—–,-]\s*/);
  if (parts.length > 1) {
    const translatedParts = parts.map((p) => HI_COUNTRY_LABELS[p.toLowerCase()] || p);
    return translatedParts.join(' — ');
  }
  return HI_COUNTRY_LABELS[trimmed.toLowerCase()] || trimmed;
}
