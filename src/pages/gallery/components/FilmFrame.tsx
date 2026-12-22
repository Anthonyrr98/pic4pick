import { useEffect, type CSSProperties, type ReactNode } from 'react';
import { decodeArtwork, filmControls, filmDesktop, useFilmArtwork, warmArtwork } from './filmArtwork';

type FrameArtwork = {
  src: string;
  width: number;
  height: number;
  edges: Partial<Record<'top' | 'right' | 'bottom' | 'left', string>>;
  sourceWidth?: number;
  sourceHeight?: number;
  transform?: string;
};

// Crop the supplied artwork at render time. The opaque centre is never placed
// over a photograph, and the source PNG files remain unchanged.
const frames: Record<'landscape' | 'portrait', FrameArtwork> = {
  landscape: {
    src: '/film-frames/135-landscape.png', width: 1536, height: 1024,
    edges: {
      top: '80 76 1376 123', right: '1414 199 42 618',
      bottom: '80 817 1376 125', left: '80 199 44 618',
    },
  },
  portrait: {
    src: '/film-frames/135-portrait.png', width: 1024, height: 1536,
    edges: {
      top: '64 65 896 65', right: '828 130 132 1276',
      bottom: '64 1406 896 63', left: '64 130 134 1276',
    },
  },
};

function stockFrame(src: string, top: number, bottom: number) {
  const width = 1536;
  const height = 1024;
  const artwork: Record<'landscape' | 'portrait', FrameArtwork> = {
    landscape: {
      src, width, height,
      edges: { top: `0 0 ${width} ${top}`, bottom: `0 ${height - bottom} ${width} ${bottom}` },
    },
    portrait: {
      src, width: height, height: width, sourceWidth: width, sourceHeight: height,
      transform: `translate(${height} 0) rotate(90)`,
      edges: { right: `${height - top} 0 ${top} ${width}`, left: `0 0 ${bottom} ${width}` },
    },
  };
  return { artwork, top, bottom, width };
}

const stockFrames = {
  'fuji-c200': stockFrame('/film-frames/fuji-c200.png', 160, 168),
  'kodak-gold-200': stockFrame('/film-frames/kodak-gold-200.png', 160, 182),
  'fuji-simple-ace': stockFrame('/film-frames/fuji-simple-ace.png', 160, 198),
  'fomapan-400': stockFrame('/film-frames/fomapan-400.png', 144, 140),
  'kodak-ultramax-400': stockFrame('/film-frames/kodak-ultramax-400.png', 128, 129),
};

export const getFilmFrameStock = (filmStock = '') => {
  const stock = filmStock.trim();
  if (/^fuji\s*c200$/i.test(stock)) return 'fuji-c200';
  if (/^kodak\s+gold\s*200$/i.test(stock)) return 'kodak-gold-200';
  if (/^富士(?:胶片)?一次性相机$|^(?:fuji(?:film)?\s+)?simple\s*ace(?:\s*400)?$/i.test(stock)) return 'fuji-simple-ace';
  if (/^foma\s*pan\s*400(?:\s+action)?$/i.test(stock)) return 'fomapan-400';
  if (/^(?:[柯科]达\s*)?全能\s*400$|^(?:kodak\s*)?ultra\s*max\s*400$/i.test(stock)) return 'kodak-ultramax-400';
  return '';
};

export function getFilmFrameEdgeRatio(stock: ReturnType<typeof getFilmFrameStock>) {
  return stock ? stockFrames[stock].bottom / stockFrames[stock].top : undefined;
}

function artworkFor(filmStock: string) {
  const stock = getFilmFrameStock(filmStock);
  return stock ? stockFrames[stock].artwork : frames;
}

export function preloadFilmArtwork(filmStocks: readonly string[] = []) {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (connection?.saveData) return;
  warmArtwork(filmDesktop);
  warmArtwork(filmControls);
  for (const stock of filmStocks) {
    const artwork = artworkFor(stock);
    // Named films use one scan for both directions. For the generic border
    // wait until the actual orientation is known to avoid fetching both PNGs.
    if (artwork.landscape.src === artwork.portrait.src) warmArtwork(artwork.landscape.src);
  }
}

export function decodeFilmFrame(filmStock: string, aspectRatio: number | null): Promise<void> {
  return decodeArtwork(artworkFor(filmStock)[filmFrameOrientation(aspectRatio)].src);
}

export function FilmFrameEdges({ orientation = 'landscape', filmStock = '', repeatHorizontal = false, repeatVertical = false }: {
  orientation?: 'landscape' | 'portrait';
  filmStock?: string;
  repeatHorizontal?: boolean;
  repeatVertical?: boolean;
}) {
  const frame = artworkFor(filmStock)[orientation];
  const source = useFilmArtwork(frame.src);
  const image = <image {...source} width={frame.sourceWidth ?? frame.width}
    height={frame.sourceHeight ?? frame.height} transform={frame.transform} />;
  return <>{Object.entries(frame.edges).map(([edge, viewBox]) => {
    if (!viewBox) return null;
    // Wide panels repeat full strips so the perforations and lettering retain
    // their original proportions instead of stretching across the dialog.
    if (repeatHorizontal && (edge === 'top' || edge === 'bottom')) {
      const [x, y, width, height] = viewBox.split(' ').map(Number);
      const leftCrop = Number(frame.edges.left?.split(' ')[2] ?? 0);
      const rightCrop = Number(frame.edges.right?.split(' ')[2] ?? 0);
      const tileWidth = width - leftCrop - rightCrop;
      const tileViewBox = [x + leftCrop, y, tileWidth, height].join(' ');
      return (
        <div key={edge} className={`film-negative-edge film-negative-edge--${edge} film-negative-edge--repeated`}
          aria-hidden="true">
          {Array.from({ length: 12 }, (_, index) => (
            <svg key={index} className="film-negative-edge-tile" viewBox={tileViewBox}
              style={{ width: `calc(var(--film-edge-${edge}) * ${tileWidth / height})` }}
              aria-hidden="true" focusable="false">
              {image}
            </svg>
          ))}
        </div>
      );
    }
    if (repeatVertical && (edge === 'left' || edge === 'right')) {
      const [, , width, height] = viewBox.split(' ').map(Number);
      return (
        <div key={edge} className={`film-negative-edge film-negative-edge--${edge} film-negative-edge--repeated-vertical`}
          aria-hidden="true">
          {Array.from({ length: 12 }, (_, index) => (
            <svg key={index} className="film-negative-edge-tile" viewBox={viewBox}
              style={{ width: '100%', height: `calc(var(--film-edge-${edge}) * ${height / width})` }}
              aria-hidden="true" focusable="false">
              {image}
            </svg>
          ))}
        </div>
      );
    }
    return <svg key={edge} className={`film-negative-edge film-negative-edge--${edge}`}
      viewBox={viewBox} preserveAspectRatio="none" aria-hidden="true" focusable="false">
      {image}
    </svg>;
  })}</>;
}

// Keep the supplied control artwork intact; exclude only its transparent margins.
export function FilmControlFrame() {
  const source = useFilmArtwork(filmControls);
  // A keyboard shortcut or direct visit may have bypassed intent preloading.
  // Monitor the CSS backdrop too, so a failed WebP still gets its original.
  useEffect(() => { warmArtwork(filmDesktop); }, []);
  return (
    <svg className="film-control-frame" viewBox="57 194 1666 492"
      preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <image {...source} width="1774" height="887" />
    </svg>
  );
}

export const filmFrameOrientation = (aspectRatio: number | null) =>
  aspectRatio != null && aspectRatio > 0 && aspectRatio < 1 ? 'portrait' : 'landscape';

export function FilmFrame({ enabled, aspectRatio, filmStock = '', children }: {
  enabled: boolean;
  aspectRatio: number;
  filmStock?: string;
  children: ReactNode;
}) {
  if (!enabled) return <>{children}</>;
  const orientation = filmFrameOrientation(aspectRatio);
  const stock = getFilmFrameStock(filmStock);
  const strip = stock ? stockFrames[stock] : null;
  const style = {
    '--film-photo-ratio': aspectRatio,
    '--film-strip-width': strip?.width,
    '--film-strip-top': strip?.top,
    '--film-strip-bottom': strip?.bottom,
  } as CSSProperties;
  return (
    <div className={`film-negative film-negative--${orientation}${stock ? ` film-negative--stock film-negative--${stock}` : ''}`}
      style={style}>
      {children}
      <FilmFrameEdges orientation={orientation} filmStock={filmStock} />
    </div>
  );
}
