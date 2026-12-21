export const INTRO_MOTION = { hold: 0.42, fade: 0.18, mark: 0.22, sheen: 0.34, ease: 'power2.out' };
export const ENTRY_MOTION = { duration: 0.28, ease: 'power3.out', headerGap: 0.035,
  rowGap: 0.04, maxRowDelay: 0.12, offset: 5, append: 0.18 };
export const MENU_MOTION = { duration: 0.22, ease: 'power2.out', offset: -8,
  itemDuration: 0.18, itemGap: 0.035 };
export const HOVER_MOTION = {
  duration: 0.18, ease: 'power3.out', cityTilt: 3, cityDepth: 8,
  photoTilt: 1.5, photoLift: 3, photoShift: 2, filmLift: 2,
};
export const LIKE_MOTION = {
  press: 0.1, settle: 0.16, ease: 'power2.out', addScale: 1.14, removeScale: 0.94,
  countOffset: 3, burstStagger: 0.025,
};
export const TAB_MOTION = { duration: 0.22, ease: 'power3.out' };
export const LAYOUT_MOTION = { duration: 0.28, ease: 'power3.out' };
export const PANEL_MOTION = { duration: 0.3, ease: 'power3.out', contentOffset: 5 };
export const FEEDBACK_MOTION = { duration: 0.18, ease: 'power2.out', offset: 3, progress: 0.28 };
export const PRESENCE_MOTION = { duration: 0.18, panelDuration: 0.26, ease: 'power2.out',
  panelEase: 'power3.out', mobileOffset: 32, desktopOffset: 16, noticeOffset: -10 };
export const LIGHTBOX_MOTION = { duration: 0.24, exitDuration: 0.2, ease: 'power2.out', offset: 18, exitOffset: 12 };
export const LIGHTBOX_SWIPE_MOTION = {
  slop: 8, gap: 12, threshold: 56, flickDistance: 32, flickVelocity: 0.5,
  dismissDistance: 156, dismissFlickDistance: 64, dismissVelocity: 0.65,
  settle: 0.22, decodeGrace: 0.06, ease: 'power3.out',
};
export const SHARED_PHOTO_MOTION = { enter: 0.3, exit: PRESENCE_MOTION.duration, ease: 'power3.inOut' };
export const VIEW_MOTION = { leave: 0.08, enter: 0.18, ease: 'power2.out' };
export const FILM_MOTION = { duration: 3.2, negativeDuration: 2.75, imageDuration: 2.8,
  grainDuration: 2.8, ease: 'sine.inOut' };
export const THEME_MOTION = { opacity: 0.06,
  paper: { duration: 0.24, ease: 'power2.out' },
  film: { duration: 0.28, ease: 'power2.out' },
  darkroom: { duration: 0.26, ease: 'power2.out' } };
