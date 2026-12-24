import SwiftUI

// Keep categories in the same fixed header as the brand, outside the photo scroll view.
struct GalleryFilterBar: View {
    static let minimumHeight: CGFloat = 56

    @EnvironmentObject private var store: GalleryStore
    let onSelect: (GalleryFilter) -> Void
    @Environment(\.galleryAppearance) private var theme
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.colorSchemeContrast) private var contrast
    @ScaledMetric(relativeTo: .subheadline) private var labelSize: CGFloat = 15

    private var selection: Binding<GalleryFilter> {
        Binding(get: { store.filter }, set: { onSelect($0) })
    }

    private var softensSegmentedTrack: Bool {
        if #available(iOS 26.0, *), !reduceTransparency, contrast != .increased {
            return true
        }
        return false
    }

    var body: some View {
        Group {
            if typeSize >= .xxxLarge {
                accessibleCategories
            } else {
                Picker("作品分类", selection: selection) {
                    ForEach(GalleryFilter.allCases) { filter in
                        if let image = Self.segmentImages[filter] {
                            Image(uiImage: image)
                                .renderingMode(.template)
                                .accessibilityLabel(Text(filter.rawValue))
                                .tag(filter)
                        } else {
                            Text(filter.rawValue).tag(filter)
                        }
                    }
                }
                .pickerStyle(.segmented)
                .controlSize(.large)
                // Bring the neutral track toward the page tone while retaining contrast at either end.
                .contrast(softensSegmentedTrack ? 1.12 : 1)
                .opacity(softensSegmentedTrack ? 0.88 : 1)
            }
        }
        .frame(maxWidth: .infinity, minHeight: Self.minimumHeight)
    }

    // System pickers accept one image per segment. Compose the symbol and caption
    // into that image so iOS still owns the whole selected capsule and drag.
    private static let segmentImages: [GalleryFilter: UIImage] = {
        var images: [GalleryFilter: UIImage] = [:]
        for filter in GalleryFilter.allCases {
            let renderer = ImageRenderer(content: SegmentArtwork(filter: filter))
            renderer.scale = 3
            if let image = renderer.uiImage {
                let segmentImage = image.withRenderingMode(.alwaysTemplate)
                segmentImage.accessibilityLabel = filter.rawValue
                images[filter] = segmentImage
            }
        }
        return images
    }()

    private struct SegmentArtwork: View {
        let filter: GalleryFilter

        var body: some View {
            VStack(spacing: 3) {
                Image(systemName: symbol(for: filter))
                    .font(.system(size: 17, weight: .medium))
                    .frame(height: 18)
                Text(filter.rawValue)
                    .font(.system(size: 11, weight: .semibold))
            }
            .foregroundStyle(.black)
        }
    }

    private static func symbol(for filter: GalleryFilter) -> String {
        switch filter {
        case .latest: "clock"
        case .random: "shuffle"
        case .nearby: "location"
        case .far: "globe.asia.australia"
        case .film: "film"
        }
    }

    private var accessibleCategories: some View {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 4), count: 3), spacing: 4) {
            ForEach(GalleryFilter.allCases) { filter in
                let selected = store.filter == filter
                Button { onSelect(filter) } label: {
                    Label(filter.rawValue, systemImage: Self.symbol(for: filter))
                        .font(.system(size: labelSize, weight: selected ? .semibold : .medium))
                        .lineLimit(2)
                        .padding(.vertical, 4)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .foregroundStyle(selected ? theme.selectionForeground : theme.ink)
                        .background {
                            if selected { Capsule().fill(theme.selectionFill) }
                        }
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(selected ? [.isSelected] : [])
            }
        }
        .padding(4)
        .background(theme.surface, in: RoundedRectangle(cornerRadius: 22))
        .accessibilityElement(children: .contain)
        .accessibilityLabel("作品分类")
    }
}
