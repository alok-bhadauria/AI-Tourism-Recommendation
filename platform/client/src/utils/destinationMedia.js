const DESTINATION_PHOTO_MAP = {
  // Himalayas & high alpine mountain corridors
  'annapurna-circuit-nepal': '/images/destinations/himalayan-pass.jpg',
  'langtang-valley-nepal': '/images/destinations/himalayan-pass.jpg',
  'everest-base-camp-nepal': '/images/destinations/himalayan-pass.jpg',
  'spiti-valley-india': '/images/destinations/himalayan-pass.jpg',
  'ladakh-leh-markha-india': '/images/destinations/himalayan-pass.jpg',
  'valley-of-flowers-india': '/images/destinations/himalayan-pass.jpg',

  // Alpine glacial valleys, Rockies & Patagonia
  'lauterbrunnen-swiss-alps': '/images/destinations/alpine-valley.jpg',
  'tour-du-mont-blanc-europe': '/images/destinations/alpine-valley.jpg',
  'banff-jasper-canada': '/images/destinations/alpine-valley.jpg',
  'queenstown-milford-nz': '/images/destinations/alpine-valley.jpg',
  'torres-del-paine-chile': '/images/destinations/alpine-valley.jpg',
  'iceland-ring-road': '/images/destinations/alpine-valley.jpg',

  // East & Southeast Asia heritage sanctuaries
  'kyoto-japan': '/images/destinations/heritage-east-asia.jpg',
  'tokyo-japan': '/images/destinations/heritage-east-asia.jpg',
  'seoul-south-korea': '/images/destinations/heritage-east-asia.jpg',
  'luang-prabang-laos': '/images/destinations/heritage-east-asia.jpg',

  // Heritage Rajasthan, monuments, medinas & canyons
  'jaipur-amber-india': '/images/destinations/rajasthan-heritage.jpg',
  'udaipur-kumbhalgarh-india': '/images/destinations/rajasthan-heritage.jpg',
  'hampi-karnataka-india': '/images/destinations/rajasthan-heritage.jpg',
  'varanasi-ganges-india': '/images/destinations/rajasthan-heritage.jpg',
  'marrakech-atlas-morocco': '/images/destinations/rajasthan-heritage.jpg',
  'petra-wadi-rum-jordan': '/images/destinations/rajasthan-heritage.jpg',

  // European terracotta old towns & coasts
  'lisbon-portugal': '/images/destinations/europe-old-town.jpg',
  'prague-czechia': '/images/destinations/europe-old-town.jpg',
  'edinburgh-highlands-scotland': '/images/destinations/europe-old-town.jpg',

  // Sunlit coastal islands & calderas
  'santorini-cyclades-greece': '/images/destinations/coastal-island.jpg',
  'gokarna-karnataka-india': '/images/destinations/coastal-island.jpg',
  'zanzibar-stone-town-tanzania': '/images/destinations/coastal-island.jpg',

  // Lush misty tea & tropical highlands
  'kochi-munnar-india': '/images/destinations/misty-highlands.jpg',
  'ziro-valley-arunachal-india': '/images/destinations/misty-highlands.jpg',
  'chiang-mai-thailand': '/images/destinations/misty-highlands.jpg',
  'bali-ubud-indonesia': '/images/destinations/misty-highlands.jpg',
  'dharamshala-mcleodganj-india': '/images/destinations/misty-highlands.jpg',
  'almora-binsar-india': '/images/destinations/misty-highlands.jpg',
  'rishikesh-uttarakhand-india': '/images/destinations/misty-highlands.jpg',
  'hanoi-ha-giang-vietnam': '/images/destinations/misty-highlands.jpg',

  // Andean cloud forest & Sierra highlands
  'cusco-inca-trail-peru': '/images/destinations/andean-cloud-forest.jpg',
  'oaxaca-mexico': '/images/destinations/andean-cloud-forest.jpg',
};

export function getDestinationImage(dest) {
  if (!dest) return '/images/destinations/himalayan-pass.jpg';
  const slug = dest.slug || '';
  if (DESTINATION_PHOTO_MAP[slug]) {
    return DESTINATION_PHOTO_MAP[slug];
  }
  const region = dest.regionType || dest.region_type || 'region';
  const tags = [...(dest.terrainTags || dest.terrain_tags || []), ...(dest.tags || [])]
    .join(' ')
    .toLowerCase();

  if (region === 'island' || tags.includes('coast') || tags.includes('beach')) {
    return '/images/destinations/coastal-island.jpg';
  }
  if (region === 'trek_corridor' || tags.includes('himalaya') || tags.includes('glacier')) {
    return '/images/destinations/himalayan-pass.jpg';
  }
  if (region === 'city' || tags.includes('heritage') || tags.includes('urban')) {
    return '/images/destinations/europe-old-town.jpg';
  }
  return '/images/destinations/misty-highlands.jpg';
}
