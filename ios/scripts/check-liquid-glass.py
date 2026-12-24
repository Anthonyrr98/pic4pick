from pathlib import Path

# Source contract only: actual optical appearance and touch feedback require iOS.
root = Path(__file__).resolve().parents[1]
bar = (root / "Sources/Pic4Pick/GalleryFilterBar.swift").read_text(encoding="utf-8")
assert 'Picker("作品分类", selection: selection)' in bar
assert ".pickerStyle(.segmented)" in bar
assert "ForEach(GalleryFilter.allCases)" in bar and "Text(filter.rawValue).tag(filter)" in bar
assert "Image(uiImage: image)" in bar and "segmentImage.accessibilityLabel = filter.rawValue" in bar
assert "Binding(get: { store.filter }, set: { onSelect($0) })" in bar
assert "if typeSize >= .xxxLarge" in bar and "accessibleCategories" in bar
assert not any(custom in bar for custom in ("DragGesture", ".glassEffect", "CategorySelectionIndicator"))
print("Category control checks passed: native segmented picker, shared selection and large-type layout.")
