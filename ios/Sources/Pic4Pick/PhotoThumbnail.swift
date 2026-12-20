import SwiftUI

struct PhotoThumbnail: View {
    let photo: Photo
    let config: ClientConfig
    @State private var image: (source: Photo.ImageSource, bitmap: UIImage)?
    var body: some View {
        Group {
            if let image, image.source == photo.imageSource {
                Image(uiImage: image.bitmap).resizable().scaledToFill()
            } else {
                Image(systemName: "photo").foregroundStyle(.secondary)
            }
        }
            .frame(width: 68, height: 68)
            .background(.quaternary)
            .clipShape(RoundedRectangle(cornerRadius: 7))
            .task(id: photo.imageSource) {
                guard image?.source != photo.imageSource,
                      let url = config.mediaURL(photo.thumbnailURL.isEmpty ? photo.imageURL : photo.thumbnailURL),
                      let loaded = try? await ImageCache.shared.load(url, size: 240), !Task.isCancelled else { return }
                image = (photo.imageSource, loaded)
            }
    }
}
