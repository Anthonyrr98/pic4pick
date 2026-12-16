/**
 * 时间相关工具函数
 */

export interface ShotTimeInfo {
  yearsAgoText: string;
  dateText: string;
}

// 根据拍摄日期计算"几年前"和格式化日期
export const getShotTimeInfo = (shotDateValue: string | null | undefined): ShotTimeInfo => {
  if (!shotDateValue) {
    return { yearsAgoText: '未知', dateText: '拍摄日期未设置' };
  }

  // A SQL date represents a calendar day. JS parses ISO dates at UTC midnight.
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(shotDateValue);
  const date = new Date(shotDateValue);
  if (Number.isNaN(date.getTime()) || (dateOnly && date.toISOString().slice(0, 10) !== shotDateValue)) {
    return { yearsAgoText: '未知', dateText: '拍摄日期格式不正确' };
  }

  const year = dateOnly ? date.getUTCFullYear() : date.getFullYear();
  const month = (dateOnly ? date.getUTCMonth() : date.getMonth()) + 1;
  const day = dateOnly ? date.getUTCDate() : date.getDate();
  const now = new Date();
  // 按自然年展示“几年前”：跨年即计入一年，避免出现“2025年在2026年仍显示今年”
  const diffYears = now.getFullYear() - year;

  let yearsAgoText: string;
  if (diffYears < 0) {
    yearsAgoText = '未来';
  } else if (diffYears === 0) {
    yearsAgoText = '今年';
  } else if (diffYears === 1) {
    yearsAgoText = '1 年前';
  } else {
    yearsAgoText = `${diffYears} 年前`;
  }

  const dateText = `${year}年${month}月${day}日`;

  return { yearsAgoText, dateText };
};

// 获取照片排序的时间值
export const getTimeValue = (photo: any): number => {
  if (photo.shotDate) {
    const t = new Date(photo.shotDate).getTime();
    if (!Number.isNaN(t)) return t;
  }
  if (photo.createdAt) {
    const t = new Date(photo.createdAt).getTime();
    if (!Number.isNaN(t)) return t;
  }
  if (typeof photo.id === 'number') return photo.id;
  if (typeof photo.id === 'string') {
    const n = Number(photo.id);
    if (!Number.isNaN(n)) return n;
  }
  return 0;
};

