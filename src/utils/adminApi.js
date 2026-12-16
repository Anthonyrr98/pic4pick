import { getAuthToken } from './auth';
import { getApiUrl } from './apiUrl';
import { invalidatePublicPhotoCache } from './galleryPhotoSource';



export const requestAdminApi = async (path, options = {}) => {
  const token = getAuthToken();
  if (!token) {
    throw new Error('未登录：请先登录管理后台');
  }

  const response = await fetch(getApiUrl(path), {
    method: options.method || 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const rawBody = await response.text();
  let payload = null;
  if (rawBody) {
    try {
      payload = JSON.parse(rawBody);
    } catch {
      payload = { error: rawBody };
    }
  }

  if (!response.ok || payload?.success === false) {
    const error = new Error(payload?.error || payload?.message || `管理端 API 请求失败: ${response.status}`);
    error.status = response.status;
    throw error;
  }

  if ((options.method || 'GET') !== 'GET' && /^\/api\/admin\/photos(?:\/|$)/.test(path)) {
    invalidatePublicPhotoCache();
  }
  return payload;
};

export const fetchAdminPhotos = async () => {
  const payload = await requestAdminApi('/api/admin/photos');
  if (!Array.isArray(payload?.data)) throw new Error('作品列表返回格式错误');
  return payload.data;
};

export const createAdminPhoto = async (photo, uploadId) => {
  const payload = await requestAdminApi('/api/admin/photos', {
    method: 'POST',
    body: uploadId ? { ...photo, upload_id: uploadId } : photo,
  });
  return payload.data;
};

export const updateAdminPhoto = async (id, patch) => {
  const payload = await requestAdminApi(`/api/admin/photos/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: patch,
  });
  const rows = payload?.data;
  if (!Array.isArray(rows) || rows.length !== 1 || rows[0]?.id !== id
      || (patch.status && rows[0].status !== patch.status)) {
    throw new Error('无法确认作品更新结果，请刷新列表');
  }
  return rows;
};

export const deleteAdminPhoto = async (id) => {
  const payload = await requestAdminApi(`/api/admin/photos/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  return { data: payload.data || [], cleanupPending: Boolean(payload.cleanup?.pending) };
};

export const fetchAdminSetting = async (id) => {
  const payload = await requestAdminApi(`/api/admin/app-settings/${encodeURIComponent(id)}`);
  return payload.data || null;
};

export const upsertAdminSetting = async (id, data) => {
  const payload = await requestAdminApi(`/api/admin/app-settings/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: { data },
  });
  return payload.data;
};

export const upsertBrandSettings = async (id, patch) => {
  const payload = await requestAdminApi(`/api/admin/brand-settings/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: patch,
  });
  return payload.data;
};

export const deleteBrandSettings = async (id) => {
  const payload = await requestAdminApi(`/api/admin/brand-settings/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  return payload.data;
};

export const upsertGearPreset = async (type, name) => {
  const payload = await requestAdminApi('/api/admin/gear-presets', {
    method: 'POST',
    body: { type, name },
  });
  return payload.data;
};
