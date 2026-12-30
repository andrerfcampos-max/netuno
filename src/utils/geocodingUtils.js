const normalizeGeoText = (val) =>
  String(val || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();

const isGenericGeoLabel = (candidate, raHint) => {
  const c = normalizeGeoText(candidate);
  if (!c) return true;
  if (c === 'BRASILIA' || c === 'DISTRITO FEDERAL' || c === 'BRASIL') return true;
  if (raHint && c === normalizeGeoText(raHint)) return true;
  return false;
};

/**
 * Executa geocodificação reversa via Nominatim (OpenStreetMap) para coordenadas do DF,
 * retornando endereço e ponto de referência limpos (logradouro + condomínio/bairro/POI).
 */
export async function reverseGeocodeCoords(lat, lng, raHint = '') {
  const numLat = parseFloat(lat);
  const numLng = parseFloat(lng);
  if (!Number.isFinite(numLat) || !Number.isFinite(numLng)) {
    return null;
  }

  const res = await fetch(
    `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${numLat}&lon=${numLng}&zoom=18&addressdetails=1`,
    { headers: { 'Accept-Language': 'pt-BR,pt;q=0.9' } }
  );
  if (!res.ok) return null;

  const data = await res.json();
  const addr = data?.address || {};

  const road = addr.road && !isGenericGeoLabel(addr.road, raHint) ? String(addr.road).trim() : '';
  const condoOrNeigh =
    [addr.residential, addr.neighbourhood, addr.quarter, addr.suburb, addr.hamlet, addr.village]
      .map((v) => (v ? String(v).trim() : ''))
      .find((v) => v && !isGenericGeoLabel(v, raHint)) || '';
  const poi = data?.name && !isGenericGeoLabel(data.name, raHint) ? String(data.name).trim() : '';
  const localRA =
    raHint ||
    addr.town ||
    addr.city_district ||
    addr.city ||
    'Distrito Federal';

  let address = '';
  if (road && condoOrNeigh && !normalizeGeoText(road).includes(normalizeGeoText(condoOrNeigh))) {
    address = `${road} (${condoOrNeigh}) - ${localRA}, Brasília - DF`;
  } else if (road) {
    address = `${road} - ${localRA}, Brasília - DF`;
  } else if (condoOrNeigh) {
    address = `${condoOrNeigh} - ${localRA}, Brasília - DF`;
  } else if (poi) {
    address = `Próx. a ${poi} - ${localRA}, Brasília - DF`;
  }

  const refParts = [];
  if (condoOrNeigh) refParts.push(condoOrNeigh);
  if (poi && normalizeGeoText(poi) !== normalizeGeoText(condoOrNeigh) && normalizeGeoText(poi) !== normalizeGeoText(road)) {
    refParts.push(`Próx. a ${poi}`);
  }
  if (addr.postcode && !address) {
    refParts.push(`CEP ${addr.postcode}`);
  }

  return {
    address,
    reference: refParts.join(' | '),
    postcode: addr.postcode || '',
    rawDisplayName: data?.display_name || '',
  };
}
