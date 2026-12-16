/**
 * 照片管理 Hook
 * 处理照片的增删改查、审核等操作
 */

import { useState, useCallback, useRef } from 'react';
import { Storage, STORAGE_KEYS } from '../utils/storage';
import { mapSupabaseRowToPhoto, deleteOSSFile } from '../utils/adminUtils';
import { handleError, formatErrorMessage, ErrorType } from '../utils/errorHandler';
import { ensureHttps } from '../utils/urlUtils';
import { deleteAdminPhoto, updateAdminPhoto } from '../utils/adminApi';
import { reviewPatch } from '../../packages/shared/adminWorkflow';

const storageKeys = {
  pending: STORAGE_KEYS.ADMIN_UPLOADS,
  approved: STORAGE_KEYS.APPROVED_PHOTOS,
  rejected: STORAGE_KEYS.REJECTED_PHOTOS,
};

function loadLocalPhotos(status) {
  return Storage.get(storageKeys[status], []).map(photo => ({
    ...photo,
    image: ensureHttps(photo.image || ''),
    thumbnail: ensureHttps(photo.thumbnail || photo.preview || ''),
    preview: ensureHttps(photo.preview || photo.thumbnail || ''),
  }));
}

// A failed list read must never undo a confirmed write or invite a duplicate submission.
async function refreshAfterWrite(refresh) {
  try {
    return await refresh() !== false;
  } catch (error) {
    handleError(error, { context: 'refreshAfterWrite', type: ErrorType.NETWORK });
    return false;
  }
}

const reviewMessages = {
  approve: '作品已通过审核',
  reject: '作品已拒绝',
  resubmit: '作品已重新提交审核',
};

export const usePhotoManagement = (supabase, refreshSupabaseData, setSubmitMessage) => {
  const activeIds = useRef(new Set());
  const [adminUploads, setAdminUploads] = useState(() => loadLocalPhotos('pending'));
  const [approvedPhotos, setApprovedPhotos] = useState(() => loadLocalPhotos('approved'));
  const [rejectedPhotos, setRejectedPhotos] = useState(() => loadLocalPhotos('rejected'));

  const handleReview = useCallback(async (id, action, { batch = false } = {}) => {
    const source = action === 'resubmit' ? 'rejected' : 'pending';
    const from = source === 'pending' ? adminUploads : rejectedPhotos;
    const position = from.findIndex(photo => photo.id === id);
    if (position === -1 || activeIds.current.has(id)) return false;
    activeIds.current.add(id);

    const item = from[position];
    const patch = reviewPatch(action);
    const setters = { pending: setAdminUploads, approved: setApprovedPhotos, rejected: setRejectedPhotos };
    // Remove immediately for continuous review. Only publish to the destination
    // from the returned row, which may include edits from another session.
    setters[source](prev => prev.filter(photo => photo.id !== id));
    try {
      let saved;
      if (supabase) {
        const [row] = await updateAdminPhoto(id, patch);
        saved = mapSupabaseRowToPhoto(row);
        // An earlier list request may have restored this row while the PATCH was in flight.
        setters[source](prev => prev.some(photo => photo.id === id) ? prev.filter(photo => photo.id !== id) : prev);
      } else {
        saved = { ...item, ...patch };
        const key = storageKeys[patch.status];
        const entries = Storage.get(key, []);
        const sourceKey = storageKeys[source];
        const remaining = Storage.get(sourceKey, from).filter(photo => photo.id !== id);
        if (!Storage.set(key, [saved, ...entries.filter(photo => photo.id !== id)])) {
          throw new Error('无法保存本地审核结果');
        }
        if (!Storage.set(sourceKey, remaining)) {
          Storage.set(key, entries);
          throw new Error('无法更新本地审核列表');
        }
      }
      setters[patch.status](prev => [saved, ...prev.filter(photo => photo.id !== id)]);
      if (!batch) {
        const refreshed = !supabase || await refreshAfterWrite(refreshSupabaseData);
        setSubmitMessage({
          type: refreshed ? 'success' : 'info',
          text: reviewMessages[action] + (refreshed ? '' : '，但列表刷新失败，请刷新页面。'),
        });
      }
      return true;
    } catch (error) {
      handleError(error, { context: 'handleReview', type: ErrorType.NETWORK });
      const conflict = supabase && (error?.status === 409 || error?.status === 404);
      const reconciled = conflict && !batch && await refreshAfterWrite(refreshSupabaseData);
      if (!reconciled) {
        setters[source](prev => {
          if (prev.some(photo => photo.id === id)) return prev;
          const restored = [...prev];
          restored.splice(Math.min(position, restored.length), 0, item);
          return restored;
        });
      }
      if (!batch) setSubmitMessage({
        type: 'error',
        text: reconciled ? '作品已删除或审核状态已变化，已刷新列表。' : `操作失败：${formatErrorMessage(error)}`,
      });
      return false;
    } finally {
      activeIds.current.delete(id);
    }
  }, [adminUploads, rejectedPhotos, supabase, refreshSupabaseData, setSubmitMessage]);

  const handleDelete = useCallback(async (id, source = 'pending', { batch = false } = {}) => {
    const entries = { pending: adminUploads, approved: approvedPhotos, rejected: rejectedPhotos }[source];
    const item = entries?.find(photo => photo.id === id);
    if (!item || activeIds.current.has(id)) return false;
    activeIds.current.add(id);
    try {
      let cleanupPending;
      if (supabase) {
        // The server persists cleanup intent and removes the record before OSS.
        const result = await deleteAdminPhoto(id);
        cleanupPending = result.cleanupPending;
      } else {
        // Persist removal before trying to delete files. Batch calls share an
        // older React snapshot, so always start from the latest stored list.
        const key = storageKeys[source];
        const stored = Storage.get(key, entries);
        if (!Storage.set(key, stored.filter(photo => photo.id !== id))) {
          throw new Error('无法保存本地删除结果');
        }
        const urls = [...new Set([item.image, item.thumbnail].filter(Boolean))];
        const results = await Promise.allSettled(urls.map(deleteOSSFile));
        cleanupPending = results.some(result => result.status === 'rejected');
      }
      const setters = { pending: setAdminUploads, approved: setApprovedPhotos, rejected: setRejectedPhotos };
      setters[source](prev => prev.filter(photo => photo.id !== id));
      if (!batch) {
        const refreshed = !supabase || await refreshAfterWrite(refreshSupabaseData);
        const text = cleanupPending
          ? (supabase ? '作品已删除，云端图片清理暂未完成，后台会自动重试。' : '作品已从本地删除，但云端图片清理失败。')
          : '作品已删除，图片清理完成。';
        setSubmitMessage({
          type: cleanupPending || !refreshed ? 'info' : 'success',
          text: text + (refreshed ? '' : '列表刷新失败，请刷新页面。'),
        });
      }
      return { deleted: true, cleanupPending };
    } catch (error) {
      handleError(error, { context: 'handleDelete', type: ErrorType.NETWORK });
      if (!batch) setSubmitMessage({ type: 'error', text: '删除失败，请重试' });
      return false;
    } finally {
      activeIds.current.delete(id);
    }
  }, [adminUploads, approvedPhotos, rejectedPhotos, supabase, refreshSupabaseData, setSubmitMessage]);

  return {
    adminUploads,
    setAdminUploads,
    approvedPhotos,
    setApprovedPhotos,
    rejectedPhotos,
    setRejectedPhotos,
    handleApprove: (id, options) => handleReview(id, 'approve', options),
    handleReject: (id, options) => handleReview(id, 'reject', options),
    handleResubmit: (id, options) => handleReview(id, 'resubmit', options),
    handleDelete,
  };
};

