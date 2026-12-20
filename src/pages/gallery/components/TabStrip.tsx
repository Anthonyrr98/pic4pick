/**
 * 标签页组件 - 显示筛选标签
 */

import React, { useRef } from 'react';
import { gsap } from 'gsap';
import { useGSAP } from '@gsap/react';
import { TAB_MOTION } from '../../../constants/motionPresets';
import { tabs } from '../constants/locationData';
import { FilterType } from '../utils/photoFilterUtils';
import { FilmControlFrame } from './FilmFrame';

gsap.registerPlugin(useGSAP);

interface TabStripProps {
  activeFilter: FilterType;
  onFilterChange: (filter: FilterType, animate?: boolean) => void;
  onFilmIntent?: () => void;
}

export const TabStrip: React.FC<TabStripProps> = ({
  activeFilter,
  onFilterChange,
  onFilmIntent,
}) => {
  const tabStripRef = useRef<HTMLDivElement>(null);
  const indicatorRef = useRef<HTMLSpanElement>(null);
  const animateRef = useRef(true);
  const updateRef = useRef<((animate: boolean) => void) | null>(null);

  useGSAP(() => {
    const strip = tabStripRef.current;
    const indicator = indicatorRef.current;
    if (!strip || !indicator) return;
    const media = gsap.matchMedia();
    media.add({ reduce: '(prefers-reduced-motion: reduce)', animate: '(prefers-reduced-motion: no-preference)' }, (_context, contextSafe) => {
      let previous: { x: number; width: number; film: boolean } | null = null;
      const update = contextSafe!((animate: boolean) => {
        const activeTab = strip.querySelector<HTMLElement>('.tab.active');
        if (!activeTab || activeTab.offsetWidth === 0) return;
        const x = activeTab.offsetLeft;
        const width = activeTab.offsetWidth;
        const film = strip.classList.contains('film-label-selected');
        if (previous?.x === x && previous.width === width && previous.film === film) return;
        // The film control hides the indicator. On return it should already
        // be under the selected label, without travelling across other tabs.
        if (animate && previous && !previous.film && !film && !_context.conditions?.reduce && !document.hidden) {
          const currentWidth = indicator.getBoundingClientRect().width;
          gsap.set(indicator, { width, scaleX: currentWidth / width });
          gsap.to(indicator, { x, scaleX: 1, ...TAB_MOTION, overwrite: true });
        } else {
          gsap.set(indicator, { x, width, scaleX: 1, overwrite: true });
        }
        previous = { x, width, film };
      }) as (animate: boolean) => void;
      updateRef.current = update;
      update(false);
      const resize = () => update(false);
      const observer = new ResizeObserver(resize);
      observer.observe(strip);
      strip.querySelectorAll('.tab').forEach(tab => observer.observe(tab));
      document.fonts.addEventListener('loadingdone', resize);
      return () => {
        observer.disconnect();
        document.fonts.removeEventListener('loadingdone', resize);
        updateRef.current = null;
      };
    }, strip);
    return () => media.revert();
  }, { scope: tabStripRef });

  useGSAP(() => {
    updateRef.current?.(animateRef.current);
    animateRef.current = true;
  }, { dependencies: [activeFilter] });

  const select = (filter: FilterType, animate: boolean) => {
    if (filter === activeFilter) return;
    animateRef.current = animate;
    onFilterChange(filter, animate);
  };

  return (
    <div className={`tab-strip${activeFilter === 'film' ? ' film-label-selected' : ''}`} ref={tabStripRef} role="tablist" aria-label="作品分类">
      <span ref={indicatorRef} className="tab-indicator" aria-hidden="true" />
      {tabs.map((tab) => (
        <button
          key={tab.id}
          onPointerEnter={tab.id === 'film' ? onFilmIntent : undefined}
          onFocus={tab.id === 'film' ? onFilmIntent : undefined}
          className={`tab ${activeFilter === tab.id ? 'active' : ''}${tab.id === 'film' && activeFilter === 'film' ? ' tab--film' : ''}`}
          onClick={event => select(tab.id as FilterType, event.detail !== 0)}
          onKeyDown={(event) => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const currentIndex = tabs.findIndex((item) => item.id === tab.id);
            const nextIndex = event.key === 'Home'
              ? 0
              : event.key === 'End'
                ? tabs.length - 1
                : (currentIndex + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
            select(tabs[nextIndex].id as FilterType, false);
            const buttons = tabStripRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
            buttons?.[nextIndex]?.focus();
          }}
          role="tab"
          aria-selected={activeFilter === tab.id}
          tabIndex={activeFilter === tab.id ? 0 : -1}
        >
          <span className="tab-label">{tab.label}</span>
        </button>
      ))}
      {activeFilter === 'film' && <FilmControlFrame />}
    </div>
  );
};
