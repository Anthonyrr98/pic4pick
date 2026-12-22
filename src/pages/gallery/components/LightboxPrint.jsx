import { FilmFrameEdges, filmFrameOrientation, getFilmFrameEdgeRatio, getFilmFrameStock } from './FilmFrame';

// Both pages of a swipe use the same aperture geometry and film edge artwork.
function lightboxPanelClass(film, portrait, frame) {
  const base = 'lightbox-panel lightbox-panel--photo-only';
  if (!film) return base;
  return base + ' lightbox-panel--film' + (portrait ? ' lightbox-panel--film-portrait' : '')
    + (frame ? ' lightbox-panel--stock-film lightbox-panel--' + frame : '');
}

function LightboxFilmFrame({ portrait, stock }) {
  return <div className="lightbox-film-frame" aria-hidden="true">
    <FilmFrameEdges orientation={portrait ? 'portrait' : 'landscape'} filmStock={stock}
      repeatHorizontal={!portrait} repeatVertical={portrait} />
  </div>;
}

export function LightboxPanel({ film, portrait, stock, aspect, showFrame, children, neighbor = false, ...props }) {
  const frame = film ? getFilmFrameStock(stock) : '';
  return (
    <div className={lightboxPanelClass(film, portrait, frame) + (neighbor ? ' lightbox-neighbor' : '')}
      style={{ '--lightbox-aspect-ratio': aspect || undefined, '--film-strip-edge-ratio': getFilmFrameEdgeRatio(frame) }} {...props}>
      {!neighbor && <div className="lightbox-drag-shade" aria-hidden="true" />}
      {film && showFrame && <LightboxFilmFrame portrait={portrait} stock={stock} />}
      {children}
    </div>
  );
}

export function LightboxWatermark() {
  return <span className="lightbox-watermark-frame" aria-hidden="true">
    <span className="lightbox-watermark" />
  </span>;
}

export function LightboxNeighbor({ preview, film }) {
  const { aspect, src, filmStock, attach } = preview;
  const portrait = filmFrameOrientation(aspect) === 'portrait';
  return (
    <LightboxPanel film={film} portrait={portrait} stock={filmStock} aspect={aspect}
      showFrame neighbor ref={attach} aria-hidden="true" inert>
      <div className="lightbox-content-wrapper">
        <div className="lightbox-media aspect-fit">
          <img src={src} alt="" referrerPolicy="no-referrer" draggable={false} />
          <LightboxWatermark />
        </div>
      </div>
    </LightboxPanel>
  );
}
