/**
 * EXIF 数据读取和浏览器位置获取 Hooks
 */

import { useCallback, useEffect, useState } from 'react';
import { getOriginalMediaUrl } from '../../../utils/urlUtils';
import { GalleryPhoto } from '../utils/photoDataUtils';
import type { BrowserLocation } from '../utils/photoFilterUtils';
export type { BrowserLocation } from '../utils/photoFilterUtils';

export interface ExifData {
  latitude: number;
  longitude: number;
  GPSAltitude?: number;
}

// 通过经纬度获取海拔（免费 API：Open-Meteo Elevation）
export const useAltitudeFromCoords = (lat?: number | null, lon?: number | null) => {
  const [result, setResult] = useState<{ lat: number; lon: number; value: number } | null>(null);
  const altitude = result && result.lat === lat && result.lon === lon ? result.value : null;

  useEffect(() => {
    if (altitude != null || lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon)
      || Math.abs(lat) > 90 || Math.abs(lon) > 180) return;

    const controller = new AbortController();

    const loadAltitude = async () => {
      try {
        const response = await fetch(
          `https://api.open-meteo.com/v1/elevation?latitude=${encodeURIComponent(
            String(lat)
          )}&longitude=${encodeURIComponent(String(lon))}`,
          { signal: controller.signal }
        );
        if (!response.ok) {
          throw new Error(`elevation-api-${response.status}`);
        }
        const data = await response.json();
        const value = Array.isArray(data?.elevation) ? data.elevation[0] : data?.elevation;
        if (!controller.signal.aborted && typeof value === 'number' && Number.isFinite(value)) {
          setResult({ lat, lon, value });
        }
      } catch { /* Elevation is optional. Leave it unknown when offline. */ }
    };

    loadAltitude();
    return () => controller.abort();
  }, [lat, lon, altitude]);

  return altitude;
};

// Cache just GPS fields, including a confirmed absence of GPS. Concurrent
// viewers can share a read, but a failed request is retried on the next open.
const exifReads = new Map<string, Promise<ExifData | null>>();

function readExif(image: string) {
  const existing = exifReads.get(image);
  if (existing) return existing;
  const request = import('exifr').then(async ({ default: exifr }) => {
    const exif = await exifr.parse(image, { gps: true, translateKeys: false });
    const latitude = exif?.latitude ?? exif?.GPSLatitude;
    const longitude = exif?.longitude ?? exif?.GPSLongitude;
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)
      || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
    return { latitude, longitude, GPSAltitude: exif.GPSAltitude };
  }).catch(() => {
    if (exifReads.get(image) === request) exifReads.delete(image);
    return null;
  });
  if (exifReads.size >= 64) exifReads.delete(exifReads.keys().next().value!);
  exifReads.set(image, request);
  return request;
}

export const useExifData = (photo: GalleryPhoto | null) => {
  const [loaded, setLoaded] = useState<{ image: string; data: ExifData | null } | null>(null);
  const image = photo?.image ? getOriginalMediaUrl(photo) : '';

  useEffect(() => {
    if (!image) return;
    let cancelled = false;

    void readExif(image).then(data => { if (!cancelled) setLoaded({ image, data }); });
    return () => { cancelled = true; };
  }, [image]);

  return { data: loaded && loaded.image === image ? loaded.data : null, ready: !image || loaded?.image === image };
};

// 获取浏览器位置
export const useBrowserLocation = () => {
  const [browserLocation, setBrowserLocation] = useState<BrowserLocation | null>(null);
  const [locationStatus, setLocationStatus] = useState<'idle' | 'loading' | 'ready' | 'denied' | 'error' | 'unsupported'>('idle');

  const requestLocation = useCallback(() => {
    if ('geolocation' in navigator) {
      setLocationStatus('loading');
      navigator.geolocation.getCurrentPosition(
        (position) => {
          setBrowserLocation({
            lat: position.coords.latitude,
            lon: position.coords.longitude,
          });
          setLocationStatus('ready');
        },
        (error) => {
          setLocationStatus(error.code === 1 ? 'denied' : 'error');
          console.log('无法获取浏览器位置:', error.message);
        },
        {
          // 关闭高精度可避免 Chrome 请求 Google 网络定位（国内常被 403 拦截）
          enableHighAccuracy: false,
          timeout: 10000,
          maximumAge: 600000,
        }
      );
    } else {
      setLocationStatus('unsupported');
    }
  }, []);

  useEffect(() => { requestLocation(); }, [requestLocation]);

  return { browserLocation, requestLocation, locationStatus };
};
