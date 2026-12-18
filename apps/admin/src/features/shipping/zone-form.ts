import {
  SHIPPING_FLAT_RATE_MAX_MINOR,
  SHIPPING_FREE_OVER_MAX_MINOR,
  SHIPPING_WEIGHT_MAX_G,
  ZIP_PREFIX_REGEX,
  ZONE_DAYS_MAX,
  type CreateShippingZoneRequest,
  type DeliveryWay,
  type ShippingZoneView,
  type UsState,
} from '@shopnetic/contracts';
import { AdminApiError } from '@/features/admin-api/client';
import { minorToDollars, parseDollarsToMinor } from '@/lib/dollars';

/** The zone form as typed: amounts in dollars, weights in kg. */
export interface ZoneForm {
  name: string;
  states: UsState[];
  zips: string;
  delivers: boolean;
  way: DeliveryWay;
  baseFee: string;
  baseKg: string;
  extraKg: string;
  freeOver: string;
  daysMin: string;
  daysMax: string;
}
export type ZoneFormErrors = Partial<Record<keyof ZoneForm, string>>;

export const gramsToKg = (g: number): string => String(g / 1000);

/** Grams, or `null` when it is not a weight from 1 g to 1,000 kg. */
export function parseKg(text: string): number | null {
  const value = text.trim();
  if (!/^\d+(\.\d{1,3})?$/.test(value)) return null;
  const g = Math.round(Number(value) * 1000);
  return g >= 1 && g <= SHIPPING_WEIGHT_MAX_G ? g : null;
}

/** Cents, or the message key of what is wrong. */
export function parseAmount(text: string, max: number, min = 0): number | string {
  const parsed = parseDollarsToMinor(text);
  if (!parsed.success) {
    if (parsed.error === 'required') return 'amountRequired';
    return parsed.error === 'decimals' ? 'amountDecimals' : 'amountInvalid';
  }
  if (parsed.minor < min) return 'amountMin';
  return parsed.minor > max ? 'amountMax' : parsed.minor;
}

function parseDays(text: string): number | null {
  const value = text.trim();
  return /^\d{1,3}$/.test(value) && Number(value) <= ZONE_DAYS_MAX ? Number(value) : null;
}

export const splitZips = (text: string): string[] => [
  ...new Set(text.split(/[\s,;]+/).filter(Boolean)),
];

export function toZoneForm(zone: ShippingZoneView | null): ZoneForm {
  if (!zone) {
    return {
      name: '',
      states: [],
      zips: '',
      delivers: true,
      way: 'own_staff',
      baseFee: '',
      baseKg: '1',
      extraKg: '0.00',
      freeOver: '',
      daysMin: '2',
      daysMax: '5',
    };
  }
  return {
    name: zone.name,
    states: zone.states,
    zips: zone.zipPrefixes.join(', '),
    delivers: zone.delivers,
    way: zone.way,
    baseFee: minorToDollars(zone.baseFeeMinor),
    baseKg: gramsToKg(zone.baseWeightG),
    extraKg: minorToDollars(zone.extraKgMinor),
    freeOver: zone.freeOverMinor === null ? '' : minorToDollars(zone.freeOverMinor),
    daysMin: String(zone.daysMin),
    daysMax: String(zone.daysMax),
  };
}

/** The request, or one message key per wrong field. Prices are asked for a closed zone too: it can be opened again. */
export function parseZoneForm(
  form: ZoneForm,
  isRest: boolean,
): { body: CreateShippingZoneRequest; errors: null } | { body: null; errors: ZoneFormErrors } {
  const errors: ZoneFormErrors = {};
  const name = form.name.trim();
  if (name === '') errors.name = 'nameRequired';
  else if (name.length > 80) errors.name = 'nameLong';

  const zipPrefixes = isRest ? [] : splitZips(form.zips);
  const states = isRest ? [] : form.states;
  if (zipPrefixes.some((z) => !ZIP_PREFIX_REGEX.test(z))) errors.zips = 'zipInvalid';
  else if (zipPrefixes.length > 1000) errors.zips = 'zipTooMany';
  else if (!isRest && states.length + zipPrefixes.length === 0) errors.states = 'areaRequired';

  const baseFeeMinor = parseAmount(form.baseFee, SHIPPING_FLAT_RATE_MAX_MINOR);
  if (typeof baseFeeMinor === 'string') errors.baseFee = baseFeeMinor;
  const extraKgMinor = parseAmount(form.extraKg, SHIPPING_FLAT_RATE_MAX_MINOR);
  if (typeof extraKgMinor === 'string') errors.extraKg = extraKgMinor;
  const freeOverMinor =
    form.freeOver.trim() === ''
      ? null
      : parseAmount(form.freeOver, SHIPPING_FREE_OVER_MAX_MINOR, 1);
  if (typeof freeOverMinor === 'string') errors.freeOver = freeOverMinor;
  const baseWeightG = parseKg(form.baseKg);
  if (baseWeightG === null) errors.baseKg = 'weightInvalid';

  const daysMin = parseDays(form.daysMin);
  const daysMax = parseDays(form.daysMax);
  if (daysMin === null) errors.daysMin = 'daysInvalid';
  if (daysMax === null) errors.daysMax = 'daysInvalid';
  else if (daysMin !== null && daysMax < daysMin) errors.daysMax = 'daysOrder';

  if (
    Object.keys(errors).length > 0 ||
    typeof baseFeeMinor === 'string' ||
    typeof extraKgMinor === 'string' ||
    typeof freeOverMinor === 'string' ||
    baseWeightG === null ||
    daysMin === null ||
    daysMax === null
  ) {
    return { body: null, errors };
  }
  return {
    errors: null,
    body: {
      name,
      states,
      zipPrefixes,
      delivers: form.delivers,
      way: form.way,
      baseFeeMinor,
      baseWeightG,
      extraKgMinor,
      freeOverMinor,
      daysMin,
      daysMax,
    },
  };
}

const ERROR_KEYS: Partial<Record<string, string>> = {
  OFFLINE: 'offline',
  CONFLICT: 'stale',
  NOT_FOUND: 'gone',
  FORBIDDEN: 'forbidden',
  RATE_LIMITED: 'rateLimited',
  ZONE_AREA_TAKEN: 'areaTaken',
  CARRIER_NOT_AVAILABLE: 'carrierOff',
};

/** Message key under `shipping.errors`; `taken` names each area and the zone that has it. */
export function shippingError(err: unknown): { key: string; taken: string } {
  if (!(err instanceof AdminApiError)) return { key: 'failed', taken: '' };
  const taken = (err.details?.errors ?? [])
    .filter((e) => e.rule === 'taken')
    .map((e) => `${e.field} (${e.message})`)
    .join(', ');
  return { key: ERROR_KEYS[err.code] ?? 'failed', taken };
}
