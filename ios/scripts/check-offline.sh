#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .build/checks
swiftc -O Sources/Pic4Pick/WelcomeParticles.swift Tests/WelcomeParticleChecks.swift -o .build/checks/welcome-particles
.build/checks/welcome-particles
swiftc Sources/Pic4Pick/Photo.swift Sources/Pic4Pick/WelcomePhoto.swift Tests/WelcomePhotoChecks.swift -o .build/checks/welcome-photo
.build/checks/welcome-photo
swiftc Sources/Pic4Pick/DiskImageCache.swift Tests/DiskImageCacheChecks.swift -o .build/checks/disk-image-cache-checks
.build/checks/disk-image-cache-checks
swiftc Sources/Pic4Pick/Photo.swift Tests/PhotoChecks.swift -o .build/checks/photo-checks
.build/checks/photo-checks
swiftc Sources/Pic4Pick/JSONValue.swift Sources/Pic4Pick/GalleryInteraction.swift Tests/GalleryInteractionChecks.swift -o .build/checks/gallery-interaction-checks
.build/checks/gallery-interaction-checks
swiftc Sources/Pic4Pick/Photo.swift Sources/Pic4Pick/GalleryDiskCache.swift Tests/GalleryDiskCacheChecks.swift -o .build/checks/gallery-disk-cache-checks
.build/checks/gallery-disk-cache-checks
swiftc Sources/Pic4Pick/Photo.swift Sources/Pic4Pick/PanelSnapPolicy.swift Sources/Pic4Pick/ExploreDiscoveryModel.swift Tests/ExploreDiscoveryChecks.swift -o .build/checks/explore-discovery-checks
.build/checks/explore-discovery-checks
swiftc Sources/Pic4Pick/PanelSnapPolicy.swift Sources/Pic4Pick/PhotoViewerLayout.swift Tests/PhotoViewerLayoutChecks.swift -o .build/checks/photo-viewer-layout-checks
.build/checks/photo-viewer-layout-checks
swiftc Sources/Pic4Pick/PhotoPanelPanPolicy.swift Tests/PhotoPanelPanChecks.swift -o .build/checks/photo-panel-pan-checks
.build/checks/photo-panel-pan-checks
swiftc Sources/Pic4Pick/PhotoTransitionMath.swift Tests/PhotoTransitionChecks.swift -o .build/checks/photo-transition-checks
.build/checks/photo-transition-checks
swiftc Sources/Pic4Pick/SpatialMath.swift Sources/Pic4Pick/SpatialDepthPrefetch.swift Tests/SpatialChecks.swift -o .build/checks/spatial-checks
.build/checks/spatial-checks
swiftc Sources/Pic4Pick/FilmDevelopmentHistory.swift Tests/FilmDevelopmentChecks.swift -o .build/checks/film-development-checks
.build/checks/film-development-checks
swiftc Sources/Pic4Pick/DisplayRefreshPolicy.swift Tests/CategoryRefreshChecks.swift -o .build/checks/category-refresh-checks
.build/checks/category-refresh-checks
python3 scripts/check-display-config.py
python3 scripts/check-liquid-glass.py
swiftc Sources/Pic4Pick/AppSection.swift Tests/AppNavigationChecks.swift -o .build/checks/app-navigation-checks
.build/checks/app-navigation-checks
python3 scripts/check-bottom-navigation.py
swiftc Sources/Pic4Pick/PhotoPresentationPolicy.swift Tests/PhotoPresentationChecks.swift -o .build/checks/photo-presentation-checks
.build/checks/photo-presentation-checks
