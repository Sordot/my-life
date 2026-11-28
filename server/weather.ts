import type {
  TemperatureUnit,
  WeatherForecastDay,
  WeatherLocation,
  WeatherLocationWithReading,
  WeatherReading,
  WeatherSearchResult,
} from '../shared/types.js';

interface CachedWeather {
  reading: WeatherReading;
  fetchedAt: number;
}

const WEATHER_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const weatherCache = new Map<string, CachedWeather>();

const WMO_CONDITIONS: Record<number, string> = {
  0: 'Clear',
  1: 'Mostly Clear',
  2: 'Partly Cloudy',
  3: 'Overcast',
  45: 'Fog',
  48: 'Rime Fog',
  51: 'Light Drizzle',
  53: 'Drizzle',
  55: 'Heavy Drizzle',
  56: 'Freezing Drizzle',
  57: 'Freezing Drizzle',
  61: 'Light Rain',
  63: 'Rain',
  65: 'Heavy Rain',
  66: 'Freezing Rain',
  67: 'Freezing Rain',
  71: 'Light Snow',
  73: 'Snow',
  75: 'Heavy Snow',
  77: 'Snow Grains',
  80: 'Rain Showers',
  81: 'Showers',
  82: 'Heavy Showers',
  85: 'Snow Showers',
  86: 'Heavy Snow Showers',
  95: 'Thunderstorm',
  96: 'Thunderstorm & Hail',
  99: 'Severe Storm',
};

export function describeWeatherCode(code: number): string {
  return WMO_CONDITIONS[code] ?? 'Conditions';
}

interface OpenMeteoForecastResponse {
  current?: {
    temperature_2m?: number;
    apparent_temperature?: number;
    relative_humidity_2m?: number;
    wind_speed_10m?: number;
    weather_code?: number;
    is_day?: number;
  };
  daily?: {
    time?: string[];
    weather_code?: number[];
    temperature_2m_max?: number[];
    temperature_2m_min?: number[];
    precipitation_probability_max?: number[];
  };
}

interface OpenMeteoGeocodingResponse {
  results?: Array<{
    name?: string;
    admin1?: string;
    country?: string;
    latitude?: number;
    longitude?: number;
  }>;
}

interface GeoJsResponse {
  city?: string;
  region?: string;
  country?: string;
  latitude?: string;
  longitude?: string;
}

export async function detectApproximateLocation(): Promise<WeatherSearchResult | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch('https://get.geojs.io/v1/ip/geo.json', {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as GeoJsResponse;
    const lat = Number(data.latitude);
    const lon = Number(data.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

    return {
      name: data.city || 'Local',
      region: data.region || undefined,
      country: data.country || undefined,
      latitude: Number(lat.toFixed(4)),
      longitude: Number(lon.toFixed(4)),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function searchWeatherLocations(query: string): Promise<WeatherSearchResult[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
    trimmed
  )}&count=6&language=en&format=json`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as OpenMeteoGeocodingResponse;
    return (data.results ?? [])
      .filter(
        (r): r is Required<Pick<typeof r, 'name' | 'latitude' | 'longitude'>> & typeof r =>
          typeof r.name === 'string' &&
          typeof r.latitude === 'number' &&
          typeof r.longitude === 'number'
      )
      .map((r) => ({
        name: r.name,
        region: r.admin1 || undefined,
        country: r.country || undefined,
        latitude: Number(r.latitude.toFixed(4)),
        longitude: Number(r.longitude.toFixed(4)),
      }));
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchOpenMeteo(
  latitude: number,
  longitude: number,
  unit: TemperatureUnit
): Promise<WeatherReading | null> {
  const windUnit = unit === 'fahrenheit' ? 'mph' : 'kmh';
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}` +
    `&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,weather_code,wind_speed_10m` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_days=7` +
    `&temperature_unit=${unit}&wind_speed_unit=${windUnit}&timezone=auto`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as OpenMeteoForecastResponse;
    const current = data.current;
    if (!current || typeof current.temperature_2m !== 'number') return null;

    const code = typeof current.weather_code === 'number' ? current.weather_code : 0;
    const temp = Math.round(current.temperature_2m);
    const high =
      typeof data.daily?.temperature_2m_max?.[0] === 'number'
        ? Math.round(data.daily.temperature_2m_max[0])
        : temp;
    const low =
      typeof data.daily?.temperature_2m_min?.[0] === 'number'
        ? Math.round(data.daily.temperature_2m_min[0])
        : temp;
    const precipToday =
      typeof data.daily?.precipitation_probability_max?.[0] === 'number'
        ? Math.round(data.daily.precipitation_probability_max[0])
        : 0;

    const times = data.daily?.time ?? [];
    const forecast: WeatherForecastDay[] = times.slice(0, 7).map((date, idx) => {
      const dayCode = data.daily?.weather_code?.[idx] ?? 0;
      const dayHigh = data.daily?.temperature_2m_max?.[idx];
      const dayLow = data.daily?.temperature_2m_min?.[idx];
      const dayPrecip = data.daily?.precipitation_probability_max?.[idx];
      return {
        date,
        high: typeof dayHigh === 'number' ? Math.round(dayHigh) : temp,
        low: typeof dayLow === 'number' ? Math.round(dayLow) : temp,
        weatherCode: dayCode,
        condition: describeWeatherCode(dayCode),
        precipProbability: typeof dayPrecip === 'number' ? Math.round(dayPrecip) : 0,
      };
    });

    return {
      temperature: temp,
      apparentTemperature:
        typeof current.apparent_temperature === 'number'
          ? Math.round(current.apparent_temperature)
          : temp,
      high,
      low,
      humidity:
        typeof current.relative_humidity_2m === 'number'
          ? Math.round(current.relative_humidity_2m)
          : 0,
      windSpeed:
        typeof current.wind_speed_10m === 'number' ? Math.round(current.wind_speed_10m) : 0,
      weatherCode: code,
      condition: describeWeatherCode(code),
      isDay: current.is_day !== 0,
      precipProbability: precipToday,
      forecast,
      unit,
      updatedAt: new Date().toISOString(),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function getWeatherForLocation(
  location: WeatherLocation,
  unit: TemperatureUnit,
  forceRefresh = false
): Promise<WeatherReading | null> {
  const key = `${location.latitude.toFixed(3)},${location.longitude.toFixed(3)}:${unit}`;
  const now = Date.now();
  const cached = weatherCache.get(key);

  if (!forceRefresh && cached && now - cached.fetchedAt < WEATHER_CACHE_TTL_MS) {
    return cached.reading;
  }

  const live = await fetchOpenMeteo(location.latitude, location.longitude, unit);
  if (live) {
    weatherCache.set(key, { reading: live, fetchedAt: now });
    return live;
  }

  return cached?.reading ?? null;
}

export async function enrichWeatherLocations(
  locations: WeatherLocation[],
  unit: TemperatureUnit,
  forceRefresh = false
): Promise<WeatherLocationWithReading[]> {
  return Promise.all(
    locations.map(async (loc) => {
      const reading = await getWeatherForLocation(loc, unit, forceRefresh);
      return {
        ...loc,
        reading: reading ?? undefined,
      };
    })
  );
}
