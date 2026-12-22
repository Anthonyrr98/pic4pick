import SwiftUI
import Photos
import MapKit
import ImageIO
import UniformTypeIdentifiers

struct PhotoViewer: View {
    @EnvironmentObject private var store: GalleryStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.galleryAppearance) private var theme
    @ScaledMetric(relativeTo: .subheadline) private var sectionTextSize: CGFloat = 15
    private let originalIDs: [String]
    private let originalFilmIDs: Set<String>
    @State private var pages: PhotoPageOrder
    let transition: PhotoPreviewSession?
    @State private var selectedID: String
    @State private var infoExpanded = false
    @State private var infoSection: PhotoInfoSection = .geography
    @State private var motion: PhotoViewerMotion
    @State private var preparedPhotoID: String?
    @State private var prewarmedMapPhotoID: String?
    @State private var activeMapPhotoID: String?
    @State private var liveMetadataPhotoID: String?
    @State private var metadataTask: Task<Void, Never>?
    @State private var saveTask: Task<Void, Never>?
    @State private var saveID = UUID()
    @State private var saveTitle = ""
    @State private var downloadPercent: Int?
    @State private var writingToLibrary = false
    @State private var saveMessage: String?
    @StateObject private var spatial = SpatialSceneModel()

    init(photos: [Photo], initialID: String, transition: PhotoPreviewSession? = nil) {
        let ids = photos.map(\.id)
        originalIDs = ids
        originalFilmIDs = Set(photos.lazy.filter(\.isFilm).map(\.id))
        _pages = State(initialValue: PhotoPageOrder(ids: ids))
        self.transition = transition
        _motion = State(initialValue: PhotoViewerMotion(native: transition != nil))
        _selectedID = State(initialValue: initialID)
    }
    private var photo: Photo? { scopedPhoto(withID: selectedID) }

    private func scopedPhoto(withID id: String) -> Photo? {
        guard let photo = store.photo(withID: id), photo.isFilm == originalFilmIDs.contains(id) else { return nil }
        return photo
    }
    private var previewScene: UIWindowScene? { transition?.controller?.viewIfLoaded?.window?.windowScene }
    private var isSceneActive: Bool {
        if let previewScene { return previewScene.activationState == .foregroundActive }
        return scenePhase == .active
    }

    var body: some View {
        GeometryReader { geometry in
            let sectionControlHeight = max(44, ceil(sectionTextSize * 1.25) + 8)
            let layout = PhotoViewerLayout(availableHeight: Double(geometry.size.height), safeBottom: Double(geometry.safeAreaInsets.bottom),
                safeTop: Double(geometry.safeAreaInsets.top), additionalCompactHeight: Double(sectionControlHeight - 44))
            ZStack(alignment: .bottom) {
                PhotoViewerBackdrop(photo: photo)
                // Cover the bare background too; controls and the photo's own
                // scroll view remain above this local gesture surface.
                if transition == nil {
                    PhotoPanelGestureSurface(interaction: photoPanelInteraction(layout: layout))
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .allowsHitTesting(!infoExpanded).accessibilityHidden(true)
                }
                picture(layout: layout)
                    .animation(nil, value: infoExpanded)
                    .frame(width: geometry.size.width, height: CGFloat(layout.photoHeight))
                    .clipped().contentShape(Rectangle())
                    .position(x: geometry.size.width / 2, y: CGFloat(layout.photoTop + layout.photoHeight / 2))
                    .modifier(PhotoViewerMovingLayer(motion: motion, layout: layout, expanded: infoExpanded, role: .picture, sharedPhoto: transition != nil))
                    .allowsHitTesting(!infoExpanded)
                    .accessibilityHidden(infoExpanded)
                    .animation(panelAnimation, value: infoExpanded)
                if let photo {
                    Group {
                        if let transition { PhotoPanelHeaderAnchor(session: transition) }
                        else {
                            PhotoImage(photo: photo, config: store.config, cardFill: true).id(photo.id)
                                .modifier(PhotoViewerMovingLayer(motion: motion, layout: layout, expanded: infoExpanded, role: .preview))
                        }
                    }
                        .frame(width: geometry.size.width, height: CGFloat(layout.expandedPreviewHeight))
                        .clipped().allowsHitTesting(false).accessibilityHidden(true)
                        .position(x: geometry.size.width / 2,
                            y: CGFloat(layout.expandedPreviewHeight / 2 - layout.safeTop))
                    if transition == nil {
                        PhotoPanelGestureSurface(interaction: photoPanelInteraction(layout: layout))
                            .frame(width: geometry.size.width, height: CGFloat(layout.expandedPreviewHeight))
                            .position(x: geometry.size.width / 2,
                                y: CGFloat(layout.expandedPreviewHeight / 2 - layout.safeTop))
                            .allowsHitTesting(infoExpanded).accessibilityHidden(true)
                    }
                    infoPanel(photo, layout: layout, controlHeight: sectionControlHeight)
                        .id(photo.geographyKey)
                        .padding(.bottom, -geometry.safeAreaInsets.bottom)
                        .animation(panelAnimation, value: infoExpanded)
                }
                if let transition {
                    PhotoPanelPictureBridge(layout: layout, expanded: infoExpanded, session: transition,
                        interaction: photoPanelInteraction(layout: layout), motion: motion)
                        .frame(width: 0, height: 0)
                        .allowsHitTesting(false).accessibilityHidden(true)
                }
            }
            .overlay(alignment: .topLeading) {
                Button { close() } label: {
                    FloatingGlassControl(symbol: "chevron.backward")
                }.buttonStyle(.plain).accessibilityLabel(transition?.selection.returnLabel ?? "返回图库")
                    .accessibilityIdentifier("closePhoto").padding(.leading, 4).padding(.top, 4)
                    .modifier(PhotoViewerMovingLayer(motion: motion, layout: layout, expanded: infoExpanded, role: .back))
                    .allowsHitTesting(!infoExpanded)
                    .accessibilityHidden(infoExpanded)
            }
            .overlay(alignment: .topTrailing) {
                VStack(alignment: .trailing) {
                    if saveTask != nil { saveStatus }
                    spatialStatus
                }.padding(.trailing, 12).padding(.top, 4)
            }
        }
        .foregroundStyle(theme.ink).tint(theme.accent).preferredColorScheme(theme == .dark ? .dark : .light)
        .statusBarHidden(false)
        .accessibilityAction(.escape) {
            if infoExpanded { infoExpanded = false } else { close() }
        }
        .onAppear { transition?.select(selectedID); prepareSpatial() }
        .onDisappear {
            metadataTask?.cancel()
            spatial.stop()
            if !writingToLibrary { saveTask?.cancel() }
        }
        .task(id: photo?.id) {
            guard let id = photo?.id else { return }
            await transition?.waitUntilPresented()
            guard !Task.isCancelled, transition?.phase != .finished else { return }
            do { try await Task.sleep(for: .milliseconds(160)) } catch { return }
            guard !Task.isCancelled, photo?.id == id else { return }
            preparedPhotoID = id
            do { try await Task.sleep(for: .milliseconds(400)) } catch { return }
            let power = ProcessInfo.processInfo
            guard !Task.isCancelled, photo?.id == id, photo?.hasCoordinate == true,
                  isSceneActive, !infoExpanded, motion.gesture.owner == nil,
                  transition?.canStartPaging != false, !power.isLowPowerModeEnabled,
                  power.thermalState != .serious, power.thermalState != .critical else { return }
            prewarmedMapPhotoID = id // Only the local HTML; tiles wait until the panel opens.
        }
        .onChange(of: store.photoListRevision, initial: true) { _, _ in
            let available = originalIDs.filter { scopedPhoto(withID: $0) != nil }
            if pages.ids != available { pages = PhotoPageOrder(ids: available) }
        }
        .onChange(of: photo?.renderKey) { old, new in
            if old?.source.id == new?.source.id {
                // A replacement image or frame invalidates the existing depth scene.
                prepareSpatial()
                return
            }
            transition?.select(selectedID)
            metadataTask?.cancel(); activeMapPhotoID = nil; liveMetadataPhotoID = nil
            preparedPhotoID = nil; prewarmedMapPhotoID = nil
            infoExpanded = false; motion.reset(); prepareSpatial()
        }
        .onChange(of: scenePhase) { _, phase in
            if transition == nil { updateSceneActivity(active: phase == .active) }
        }
        .onReceive(NotificationCenter.default.publisher(for: UIScene.didActivateNotification)) { notification in
            if let previewScene, notification.object as? UIWindowScene === previewScene { updateSceneActivity(active: true) }
        }
        .onReceive(NotificationCenter.default.publisher(for: UIScene.willDeactivateNotification)) { notification in
            if let previewScene, notification.object as? UIWindowScene === previewScene { updateSceneActivity(active: false) }
        }
        .onChange(of: reduceMotion) { _, _ in prepareSpatial() }
        .onReceive(NotificationCenter.default.publisher(for: .NSProcessInfoPowerStateDidChange)) { _ in
            spatial.updatePrefetchPolicy()
        }
        .onReceive(NotificationCenter.default.publisher(for: ProcessInfo.thermalStateDidChangeNotification)) { _ in
            spatial.updatePrefetchPolicy()
        }
        .onChange(of: infoExpanded) { _, presented in
            if presented { spatial.stop() }
            else if spatial.content == nil && !spatial.loading { prepareSpatial() }
            if presented { preparedPhotoID = photo?.id }
            scheduleMetadataActivity()
        }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.didReceiveMemoryWarningNotification)) { _ in
            spatial.stop()
            Task { await store.spatialClient?.clearCache() }
        }
        .alert("保存「\(saveTitle)」", isPresented: Binding(get: { saveMessage != nil }, set: { if !$0 { saveMessage = nil } })) {
            Button("好", role: .cancel) { saveMessage = nil }
        } message: { Text(saveMessage ?? "") }
    }

    @ViewBuilder private func picture(layout: PhotoViewerLayout) -> some View {
        if let content = spatial.content, content.photoID == photo?.id {
            SpatialMetalView(content: content, tilt: spatial.tiltEnabled, calibration: spatial.calibration) { message in
                spatial.rendererFailed(message, photoID: content.photoID)
            }.id(content.photoID)
        } else if photo != nil, let transition {
            PhotoViewerPaging(pages: pages, selectedID: $selectedID, session: transition) { id in
                if let item = scopedPhoto(withID: id) { pagingPhoto(item, layout: layout) }
            }
        } else if photo != nil {
            let center = pages.index(of: selectedID) ?? 0
            TabView(selection: $selectedID) {
                ForEach(pages.ids, id: \.self) { id in
                    Group {
                        if let index = pages.index(of: id), abs(index - center) <= 2,
                           let item = scopedPhoto(withID: id) {
                            pagingPhoto(item, layout: layout)
                        }
                        else { Color.clear }
                    }.tag(id)
                }
            }.tabViewStyle(.page(indexDisplayMode: .never))
        } else {
            ContentUnavailableView("作品已更新", systemImage: "photo", description: Text("请返回作品列表。"))
        }
    }

    private func pagingPhoto(_ item: Photo, layout: PhotoViewerLayout) -> some View {
        PhotoImage(photo: item, config: store.config, detail: true,
            isSelectedPage: item.id == selectedID,
            panelInteraction: transition == nil && item.id == selectedID ? photoPanelInteraction(layout: layout) : nil,
            transition: transition)
    }

    private func photoPanelInteraction(layout: PhotoViewerLayout) -> PhotoPanelInteraction {
        PhotoPanelInteraction(expanded: infoExpanded, enabled: spatial.content == nil && !spatial.loading,
            changed: { sample in
                let translation = sample.vertical
                let unclaimed = motion.gesture.owner == nil
                guard let route = motion.gesture.claim(expanded: infoExpanded || transition?.hasInformationMotion == true, vertical: translation,
                    velocity: Double(sample.velocity.y), returning: transition?.phase == .settling) else { return }
                if unclaimed { PhotoPreviewDiagnostics.event("gesture \(String(describing: route))") }
                if route == .information, let transition {
                    if !transition.isInformationDragging { metadataTask?.cancel() }
                    if preparedPhotoID != photo?.id { preparedPhotoID = photo?.id }
                    if transition.dragInformation(sample, layout: layout) { return }
                }
                if route == .dismissal, let transition {
                    if !transition.isDragging { metadataTask?.cancel() }
                    if transition.drag(sample) { return }
                }
                guard !reduceMotion else { return }
                if !motion.values.dragging { metadataTask?.cancel() }
                if route == .dismissal { motion.update(infoDrag: 0, dismissDrag: translation) }
                else {
                    if preparedPhotoID != photo?.id { preparedPhotoID = photo?.id }
                    motion.update(infoDrag: -translation, dismissDrag: 0)
                }
            },
            ended: { sample in
                if let transition, transition.isInformationDragging {
                    infoExpanded = transition.endInformation(sample); motion.reset(); scheduleMetadataActivity(); return
                }
                if let transition, transition.isDragging { transition.endDrag(sample); motion.reset(); scheduleMetadataActivity(); return }
                let translation = sample.vertical, predicted = sample.predictedVertical
                if !infoExpanded && motion.gesture.owner != .information &&
                    PhotoTransitionTuning.shouldDismiss(translation: translation, velocity: Double(sample.velocity.y)) {
                    spatial.stop()
                    close()
                } else {
                    let destination = layout.destination(expanded: infoExpanded, translation: translation, predictedTranslation: predicted)
                    let changesState = destination != infoExpanded
                    withAnimation(panelAnimation) {
                        infoExpanded = destination; motion.reset()
                    }
                    if !changesState { scheduleMetadataActivity() }
                }
            }, cancelled: {
                if let transition, transition.isInformationDragging { infoExpanded = transition.endInformation(nil, cancelled: true) }
                transition?.cancelDrag()
                withAnimation(panelAnimation) { motion.reset() }
                scheduleMetadataActivity()
            }, currentZoomScale: { transition?.currentZoomScale ?? 1 })
    }

    private var panelAnimation: Animation? {
        reduceMotion ? nil : .spring(response: PhotoTransitionTuning.panelSpringResponse,
            dampingFraction: PhotoTransitionTuning.panelSpringDamping)
    }

    private func close() {
        spatial.stop()
        if let transition { transition.close() } else { dismiss() }
    }

    private func updateSceneActivity(active: Bool) {
        if active {
            prepareSpatial()
            scheduleMetadataActivity()
        } else {
            transition?.cancelDrag()
            metadataTask?.cancel()
            activeMapPhotoID = nil
            liveMetadataPhotoID = nil
            spatial.stop()
        }
    }

    private func scheduleMetadataActivity() {
        metadataTask?.cancel()
        let expectedID = photo?.id
        let activate = infoExpanded && isSceneActive
        let targetID = activate ? expectedID : nil
        if !activate { activeMapPhotoID = nil }
        guard liveMetadataPhotoID != targetID || activeMapPhotoID != targetID else { return }
        // The engine and metadata queries must not compete with the panel spring.
        let delay = activate ? (reduceMotion ? 0 : PhotoTransitionTuning.panelSettleDuration)
            : PhotoTransitionTuning.panelSettleDuration + 0.20
        metadataTask = Task { @MainActor in
            do {
                try await Task.sleep(for: .seconds(delay))
                if activate, let transition {
                    while !transition.isInformationSettled {
                        guard transition.phase == .visible, infoExpanded, isSceneActive, photo?.id == expectedID else { return }
                        try await Task.sleep(for: .milliseconds(16))
                    }
                    try await Task.sleep(for: .milliseconds(140))
                    guard transition.isInformationSettled else { return }
                }
            } catch { return }
            guard !Task.isCancelled, photo?.id == expectedID, (infoExpanded && isSceneActive) == activate else { return }
            activeMapPhotoID = targetID
            liveMetadataPhotoID = targetID
        }
    }

    @ViewBuilder private var spatialStatus: some View {
        if spatial.loading {
            ProgressView().frame(width: 36, height: 36).background(.thinMaterial, in: Circle())
        } else if !spatial.message.isEmpty {
            Text(spatial.message).font(.caption).multilineTextAlignment(.trailing).frame(maxWidth: 230)
                .padding(10).background(.thinMaterial, in: RoundedRectangle(cornerRadius: 12))
        }
    }

    private func movePhoto(_ offset: Int) {
        if let next = pages.neighbor(of: selectedID, offset: offset), scopedPhoto(withID: next) != nil {
            selectedID = next
        }
    }

    private func prepareSpatial() {
        spatial.select(photo?.id, client: store.spatialClient, prefetch: !reduceMotion && isSceneActive && !infoExpanded)
    }

    private func infoPanel(_ photo: Photo, layout: PhotoViewerLayout, controlHeight: CGFloat) -> some View {
        PhotoViewerInfoPanel(photo: photo, section: $infoSection, expanded: $infoExpanded,
            motion: motion, layout: layout, prepared: preparedPhotoID == photo.id,
            prewarmMap: prewarmedMapPhotoID == photo.id,
            mapActive: activeMapPhotoID == photo.id, liveMetadata: liveMetadataPhotoID == photo.id,
            interaction: photoPanelInteraction(layout: layout), session: transition,
            sectionTextSize: sectionTextSize, sectionControlHeight: controlHeight) {
            moreActions(photo)
        }
    }

    private func moreActions(_ photo: Photo) -> some View {
        Menu {
            Button {
                guard saveTask == nil else { return }
                saveID = UUID()
                saveTitle = photo.displayTitle
                saveTask = Task { await save(photo) }
            } label: {
                Label(saveTask == nil ? "保存原图到相册" : "正在保存…", systemImage: "arrow.down.to.line")
            }.disabled(saveTask != nil)
            Divider()
            Button {
                infoExpanded = false
                spatial.toggle(photo: photo, config: store.config, client: store.spatialClient)
            } label: {
                Label(spatial.loading ? "取消加载" : spatial.content != nil ? "关闭空间场景" : "空间场景", systemImage: "square.3.layers.3d")
            }.disabled(reduceMotion)
            if !infoExpanded, spatial.content != nil {
                Button(spatial.tiltEnabled ? "关闭倾斜控制" : "开启倾斜控制", systemImage: "iphone.radiowaves.left.and.right") { spatial.tiltEnabled.toggle() }
                Button("重新校准", systemImage: "scope") { spatial.recenter() }
                Button("上一张", systemImage: "chevron.left") { movePhoto(-1) }
                    .disabled(pages.neighbor(of: selectedID, offset: -1) == nil)
                Button("下一张", systemImage: "chevron.right") { movePhoto(1) }
                    .disabled(pages.neighbor(of: selectedID, offset: 1) == nil)
            }
        } label: { FloatingGlassControl(symbol: "ellipsis") }
            .accessibilityLabel("更多照片操作")
    }

    private var saveStatus: some View {
        HStack(spacing: 8) {
            ProgressView().controlSize(.small)
            VStack(alignment: .leading, spacing: 2) {
                Text(saveTitle).lineLimit(1)
                if writingToLibrary { Text("正在写入相册…") }
                else if let downloadPercent {
                    Text(downloadPercent == 0 ? "正在下载原图…" : "正在下载 \(downloadPercent)%")
                } else { Text("正在准备原图…") }
            }.font(.caption).frame(maxWidth: 140, alignment: .leading)
            if !writingToLibrary {
                Button("取消") { saveTask?.cancel() }.frame(minHeight: 44)
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 4)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 14))
    }

    private func save(_ photo: Photo) async {
        defer { saveTask = nil; downloadPercent = nil; writingToLibrary = false }
        guard let url = store.config?.mediaURL(GalleryCatalogEngine.media(photo, detail: true).original) else {
            saveMessage = "找不到这张照片的原图。"
            return
        }
        do {
            try Task.checkCancellation()
            let permission = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
            try Task.checkCancellation()
            guard permission == .authorized || permission == .limited else {
                throw ClientError.message("请在系统设置中允许见远方添加照片。")
            }
            // Download to disk instead of decoding a potentially 100 MB original into memory.
            let operation = saveID
            downloadPercent = 0
            let delegate = OriginalDownloadProgress { percent in
                if saveID == operation && saveTask != nil && !writingToLibrary && percent > (downloadPercent ?? 0) {
                    downloadPercent = percent
                }
            }
            let (temporary, response) = try await URLSession.shared.download(from: url, delegate: delegate)
            defer { try? FileManager.default.removeItem(at: temporary) }
            try Task.checkCancellation()
            guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
                throw ClientError.message("原图下载失败，请稍后重试。")
            }
            guard let source = CGImageSourceCreateWithURL(temporary as CFURL, nil),
                  CGImageSourceGetStatus(source) == .statusComplete,
                  let identifier = CGImageSourceGetType(source) as String?,
                  let type = UTType(identifier), type.conforms(to: .image),
                  let fileExtension = type.preferredFilenameExtension else {
                throw ClientError.message("下载的原图无法读取，请稍后重试。")
            }

            let imageFile = temporary.appendingPathExtension(fileExtension)
            try FileManager.default.moveItem(at: temporary, to: imageFile)
            defer { try? FileManager.default.removeItem(at: imageFile) }
            let originalFilename = url.deletingPathExtension().lastPathComponent + "." + fileExtension
            try Task.checkCancellation()
            guard scopedPhoto(withID: photo.id)?.imageURL == photo.imageURL else {
                throw ClientError.message("作品已更新，请重新打开后保存。")
            }
            // Photos cannot cancel a transaction once submitted.
            writingToLibrary = true
            try await PHPhotoLibrary.shared().performChanges {
                let request = PHAssetCreationRequest.forAsset()
                let options = PHAssetResourceCreationOptions()
                options.originalFilename = originalFilename
                if #available(iOS 26.0, *) {
                    options.contentType = type
                } else {
                    options.uniformTypeIdentifier = identifier
                }
                request.addResource(with: .photo, fileURL: imageFile, options: options)
            }
            saveMessage = "原图已保存到相册。"
        } catch is CancellationError {
            return
        } catch let error as URLError where error.code == .cancelled {
            return
        } catch let error as PHPhotosError where error.code == .invalidResource {
            saveMessage = "系统相册无法导入这张原图。"
        } catch {
            saveMessage = error.localizedDescription
        }
    }
}

private final class OriginalDownloadProgress: NSObject, URLSessionDownloadDelegate {
    private let report: @MainActor @Sendable (Int) -> Void
    init(report: @escaping @MainActor @Sendable (Int) -> Void) { self.report = report }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask,
                    didWriteData bytesWritten: Int64, totalBytesWritten: Int64, totalBytesExpectedToWrite total: Int64) {
        guard total > 0 else { return }
        let percent = Int(min(100, 100 * Double(totalBytesWritten) / Double(total)))
        // Only enqueue a main-thread update when crossing a percentage boundary.
        guard Double(percent) > 100 * Double(totalBytesWritten - bytesWritten) / Double(total) else { return }
        Task { @MainActor [report] in report(percent) }
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        // The async download call owns the temporary file.
    }
}

