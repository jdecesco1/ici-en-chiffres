import MapKit
import SwiftUI

struct MapHighlight: Identifiable {
    enum Layer {
        case bodacc, urbanisme, works
    }

    let id = UUID()
    let layer: Layer
    let title: String
    let address: PublishedAddress
}

private struct ShowMapHighlightKey: EnvironmentKey {
    static let defaultValue: ((MapHighlight) -> Void)? = nil
}

extension EnvironmentValues {
    var showMapHighlight: ((MapHighlight) -> Void)? {
        get { self[ShowMapHighlightKey.self] }
        set { self[ShowMapHighlightKey.self] = newValue }
    }
}

struct CommuneMapView: View {
    private enum Layer: String, CaseIterable {
        case bodacc = "BODACC"
        case urbanisme = "Urbanisme"
        case works = "Travaux publics"
    }

    private enum LoadState {
        case loading, loaded(MapDataset.Result), failed
    }

    let commune: Commune?
    let region: MKCoordinateRegion?
    let locationMessage: String?
    @Binding var highlight: MapHighlight?
    @State private var camera: MapCameraPosition
    @State private var layer = Layer.bodacc
    @State private var selected: String?
    @State private var loads: [Layer: LoadState] = [:]
    @State private var reload = 0
    @State private var highlightCoordinate: CLLocationCoordinate2D?
    @State private var highlightFailed = false
    @State private var highlightRetry = 0

    init(commune: Commune?, region: MKCoordinateRegion?, locationMessage: String?, highlight: Binding<MapHighlight?>) {
        self.commune = commune
        self.region = region
        self.locationMessage = locationMessage
        _highlight = highlight
        let france = MKCoordinateRegion(center: CLLocationCoordinate2D(latitude: 46.5, longitude: 2.5),
                                        latitudinalMeters: 1_100_000, longitudinalMeters: 1_100_000)
        _camera = State(initialValue: .region(region ?? france))
    }

    private var pins: [MapDataset.Pin] {
        guard case let .loaded(data) = loads[layer] else { return [] }
        return data.pins
    }

    var body: some View {
        Map(position: $camera, selection: $selected) {
            UserAnnotation()
            ForEach(pins.filter { highlightCoordinate == nil || $0.id != highlight?.address.key }) { pin in
                Marker(pin.address.label, systemImage: pin.style.symbol, coordinate: pin.coordinate)
                    .tint(pin.style.tint)
                    .annotationTitles(.hidden)
                    .tag(pin.id)
            }
            if let highlight, let coordinate = highlightCoordinate {
                Annotation(highlight.title, coordinate: coordinate, anchor: .bottom) {
                    Image(systemName: "mappin.circle.fill")
                        .font(.system(size: 38))
                        .foregroundStyle(.white, .orange)
                        .background(.white, in: Circle())
                        .shadow(radius: 3)
                        .accessibilityLabel(highlight.title)
                }
                .annotationTitles(.hidden)
            }
        }
        .mapControls {
            MapCompass()
            MapScaleView()
        }
        .safeAreaInset(edge: .top, spacing: 0) { layerControls }
        .toolbar {
            if let region {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Recentrer la commune", systemImage: "scope") {
                        camera = .region(region)
                    }
                }
            }
        }
        .sheet(item: Binding(get: { pins.first { $0.id == selected } },
                             set: { selected = $0?.id })) { pin in
            MapPinDetails(pin: pin)
                .presentationDetents([.medium, .large])
        }
        .onChange(of: layer) { _, newLayer in
            selected = nil
            if let highlight, newLayer != layerForHighlight(highlight.layer) {
                self.highlight = nil
            }
        }
        .task(id: "\(highlight?.id.uuidString ?? "")-\(highlightRetry)") {
            await focusHighlight()
        }
        .task(id: Request(layer: layer, reload: reload)) {
            await load(layer)
        }
    }

    private var layerControls: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let commune {
                Text(commune.nom).font(.headline)
                if let highlight {
                    HStack(alignment: .top) {
                        VStack(alignment: .leading, spacing: 3) {
                            Label(highlight.title, systemImage: "mappin.circle.fill")
                                .font(.subheadline.weight(.semibold))
                            Text(highlight.address.label)
                                .font(.caption).foregroundStyle(.secondary)
                            if highlight.address.isStreetLevel {
                                Text("Repère indicatif sur la voie publiée")
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                            if highlightFailed {
                                Button("Adresse introuvable · Réessayer") { highlightRetry += 1 }
                                    .font(.footnote)
                            } else if highlightCoordinate == nil {
                                ProgressView("Localisation de l’adresse…").font(.footnote)
                            }
                        }
                        Spacer()
                        Button("Retirer le repère", systemImage: "xmark.circle") { self.highlight = nil }
                            .labelStyle(.iconOnly)
                    }
                }
                Picker("Données cartographiées", selection: $layer) {
                    ForEach(Layer.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                }
                .pickerStyle(.segmented)

                switch loads[layer] {
                case .loading, nil:
                    ProgressView("Recherche des adresses…")
                        .font(.footnote)
                case .failed:
                    HStack {
                        Text("Données cartographiques indisponibles.")
                        Spacer()
                        Button("Réessayer") { retry() }
                    }
                    .font(.footnote)
                case .loaded(let data):
                    Text(summary(data))
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                    if data.partial {
                        Button("Certaines adresses sont indisponibles. Réessayer") { retry() }
                            .font(.footnote)
                    }
                }
                if layer == .works {
                    NavigationLink("Voir les avis et les marchés attribués") {
                        ContractListView(commune: commune)
                    }
                    .font(.footnote)
                }
            } else {
                Text(locationMessage ?? "Choisissez une commune pour afficher ses données.")
                    .font(.footnote)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16))
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
    }

    private func summary(_ data: MapDataset.Result) -> String {
        let count = data.pins.count
        if let notices = data.workNotices {
            let places = count == 1 ? "1 lieu cartographié" : "\(count) lieux cartographiés"
            let publications = notices == 1 ? "1 avis local trouvé" : "\(notices) avis locaux trouvés"
            return "\(places) · \(publications)"
        }
        if count == 0 { return "Aucune adresse récente localisée." }
        return count == 1 ? "1 adresse récente localisée" : "\(count) adresses récentes localisées"
    }

    private func retry() {
        loads[layer] = nil
        reload += 1
    }

    private func layerForHighlight(_ kind: MapHighlight.Layer) -> Layer {
        switch kind {
        case .bodacc: .bodacc
        case .urbanisme: .urbanisme
        case .works: .works
        }
    }

    private func focusHighlight() async {
        highlightCoordinate = nil
        highlightFailed = false
        guard let highlight else { return }
        selected = nil
        layer = layerForHighlight(highlight.layer)
        do {
            guard let point = try await BODACCClient().coordinate(for: highlight.address),
                  point.coordinates.count >= 2 else {
                try Task.checkCancellation()
                highlightFailed = true
                return
            }
            let coordinate = CLLocationCoordinate2D(latitude: point.coordinates[1], longitude: point.coordinates[0])
            try Task.checkCancellation()
            guard CLLocationCoordinate2DIsValid(coordinate) else {
                highlightFailed = true
                return
            }
            highlightCoordinate = coordinate
            let distance: CLLocationDistance = highlight.address.isStreetLevel ? 2500 : 1200
            camera = .region(MKCoordinateRegion(center: coordinate, latitudinalMeters: distance,
                                                longitudinalMeters: distance))
        } catch {
            if !Task.isCancelled { highlightFailed = true }
        }
    }

    private func load(_ layer: Layer) async {
        guard let commune else { return }
        if case .loaded = loads[layer] { return }
        loads[layer] = .loading
        do {
            let result: MapDataset.Result
            switch layer {
            case .bodacc: result = try await MapDataset.bodacc(in: commune)
            case .urbanisme: result = try await MapDataset.permits(in: commune)
            case .works: result = try await MapDataset.publicWorks(in: commune)
            }
            try Task.checkCancellation()
            loads[layer] = .loaded(result)
        } catch {
            if !Task.isCancelled { loads[layer] = .failed }
        }
    }

    private struct Request: Hashable {
        let layer: Layer
        let reload: Int
    }
}

private struct MapPinDetails: View {
    let pin: MapDataset.Pin
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                Section(pin.address.label) {
                    if pin.address.isStreetLevel {
                        Label("Repère indicatif sur la voie publiée", systemImage: "location")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                    ForEach(pin.entries) { entry in
                        Link(destination: entry.source) {
                            VStack(alignment: .leading, spacing: 5) {
                                Label(entry.title, systemImage: entry.style.symbol)
                                    .font(.headline).foregroundStyle(.primary)
                                Text(entry.subtitle).font(.subheadline).foregroundStyle(.secondary)
                                Text(recordDate(entry.date)).font(.caption).foregroundStyle(.secondary)
                                ForEach(entry.details, id: \.label) { fact in
                                    Text("\(fact.label) · \(fact.value)").font(.subheadline)
                                        .foregroundStyle(.secondary)
                                }
                                Label(entry.linkLabel, systemImage: "arrow.up.right").font(.subheadline)
                            }
                            .padding(.vertical, 3)
                        }
                    }
                }
            }
            .navigationTitle("Publications à cette adresse")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Fermer") { dismiss() }
                }
            }
        }
    }
}

private enum MapDataset {
    enum PinStyle: Equatable, Sendable {
        case bodacc(Notice.Category)
        case permit(Permit.Kind)
        case publicWorks
        case mixed

        var symbol: String {
            switch self {
            case .bodacc(let category): category.symbol
            case .permit(let kind): kind.symbol
            case .publicWorks: "wrench.and.screwdriver"
            case .mixed: "square.stack"
            }
        }

        var tint: Color {
            switch self {
            case .bodacc(.creation), .bodacc(.immatriculation): .teal
            case .bodacc(.modification), .permit(.DP): .indigo
            case .bodacc(.vente), .publicWorks: .orange
            case .bodacc(.collective), .permit(.PD): .red
            case .bodacc(.conciliation): .purple
            case .bodacc(.radiation), .bodacc(.dpc), .bodacc(.other), .mixed: .gray
            case .permit(.PC): .blue
            case .permit(.PA): .green
            }
        }
    }

    struct Entry: Identifiable, Sendable {
        let id: String
        let title: String
        let subtitle: String
        let style: PinStyle
        let date: String
        let linkLabel: String
        let source: URL
        var details: [Contract.Fact] = []
    }

    struct Pin: Identifiable, Sendable {
        let address: PublishedAddress
        let latitude: Double
        let longitude: Double
        let entries: [Entry]

        var id: String { address.key }
        var style: PinStyle {
            guard let first = entries.first?.style, entries.allSatisfy({ $0.style == first }) else { return .mixed }
            return first
        }
        var coordinate: CLLocationCoordinate2D { CLLocationCoordinate2D(latitude: latitude, longitude: longitude) }
    }

    struct Result: Sendable {
        let pins: [Pin]
        let partial: Bool
        var workNotices: Int? = nil
    }

    private struct AddressGroup: Sendable {
        let address: PublishedAddress
        var entries: [Entry]
    }

    static func bodacc(in commune: Commune) async throws -> Result {
        let client = BODACCClient()
        let asOf = Date()
        let first = try await client.notices(in: commune, asOf: asOf)
        var notices = first.notices
        var partial = false
        if let offset = first.nextOffset {
            do {
                let more = try await client.notices(in: commune, offset: offset, asOf: asOf)
                notices.append(contentsOf: more.notices)
            } catch {
                try Task.checkCancellation()
                partial = true
            }
        }
        let formatter = OpenData.dateFormatter()
        let entries = notices.flatMap { notice in
            notice.mapAddresses.map {
                ($0, Entry(id: notice.id, title: notice.title, subtitle: notice.kind ?? notice.family ?? "Avis BODACC",
                           style: .bodacc(notice.category), date: formatter.string(from: notice.publicationDate),
                           linkLabel: "Avis officiel BODACC", source: notice.url))
            }
        }
        return try await locate(entries, partial: partial)
    }

    static func permits(in commune: Commune) async throws -> Result {
        let report = try await Permit.load(for: commune)
        let entries = report.records.compactMap { permit -> (PublishedAddress, Entry)? in
            guard let address = permit.mapAddress, let source = permit.sources.first else { return nil }
            let subtitle = [permit.status?.label, permit.number].compactMap { $0 }.joined(separator: " · ")
            return (address, Entry(id: permit.id, title: permit.kind.label, subtitle: subtitle,
                                   style: .permit(permit.kind), date: permit.authorized, linkLabel: "Dossier officiel Sitadel", source: source.url))
        }
        return try await locate(entries, partial: report.partial)
    }

    static func publicWorks(in commune: Commune) async throws -> Result {
        let area = try await Contract.area(for: commune, kind: .tender)
        let since = OpenData.since(years: 1)
        var records: [Contract] = []
        var seen: Set<String> = []
        var offset = 0
        var partial = false
        for _ in 0..<4 {
            do {
                let page = try await Contract.load(kind: .tender, area: area, since: since, offset: offset)
                records.append(contentsOf: page.records.filter { seen.insert($0.id).inserted })
                guard let next = page.next else { break }
                offset = next
            } catch {
                try Task.checkCancellation()
                guard offset > 0 else { throw error }
                partial = true
                break
            }
        }

        let entries = records.flatMap { record in
            record.executionAddresses.map { address in
                (address, Entry(id: record.id, title: record.title, subtitle: "Avis de travaux publics",
                                style: .publicWorks, date: record.date, linkLabel: "Avis officiel BOAMP",
                                source: record.source, details: record.facts.filter { $0.label != "Lieu d’exécution" }))
            }
        }
        var result = try await locate(entries, partial: partial)
        result.workNotices = records.count
        return result
    }

    private static func locate(_ entries: [(PublishedAddress, Entry)], partial: Bool) async throws -> Result {
        var addresses: [AddressGroup] = []
        var indexes: [String: Int] = [:]
        for (address, entry) in entries {
            if let index = indexes[address.key] {
                if !addresses[index].entries.contains(where: { $0.id == entry.id }) {
                    addresses[index].entries.append(entry)
                }
            } else if addresses.count < 30 {
                indexes[address.key] = addresses.count
                addresses.append(AddressGroup(address: address, entries: [entry]))
            }
        }

        let client = BODACCClient()
        var pins: [Pin] = []
        var incomplete = partial
        var resolvedRequests = 0
        for start in stride(from: 0, to: addresses.count, by: 4) {
            try Task.checkCancellation()
            let batch = addresses[start..<min(start + 4, addresses.count)]
            await withTaskGroup(of: (Pin?, Bool).self) { tasks in
                for group in batch {
                    tasks.addTask {
                        do {
                            guard let point = try await client.coordinate(for: group.address),
                                  point.coordinates.count >= 2 else { return (nil, false) }
                            let coordinate = CLLocationCoordinate2D(latitude: point.coordinates[1],
                                                                    longitude: point.coordinates[0])
                            guard CLLocationCoordinate2DIsValid(coordinate) else { return (nil, false) }
                            return (Pin(address: group.address, latitude: coordinate.latitude,
                                        longitude: coordinate.longitude, entries: group.entries), false)
                        } catch {
                            return (nil, true)
                        }
                    }
                }
                for await (pin, failed) in tasks {
                    if let pin { pins.append(pin) }
                    if failed { incomplete = true } else { resolvedRequests += 1 }
                }
            }
        }
        try Task.checkCancellation()
        if !addresses.isEmpty && resolvedRequests == 0 { throw URLError(.badServerResponse) }
        return Result(pins: pins.sorted { $0.id < $1.id }, partial: incomplete)
    }
}
