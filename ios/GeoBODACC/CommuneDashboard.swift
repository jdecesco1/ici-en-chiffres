import CoreLocation
import MapKit
import SwiftUI

@MainActor
struct CommuneDashboard: View {
    private enum Tab: Hashable { case commune, map, data }
    private enum Topic: String, CaseIterable, Identifiable {
        case bodacc = "BODACC"
        case permits = "Urbanisme"
        case contracts = "Marchés publics"
        case insee = "Chiffres Insee"

        var id: String { rawValue }

        var icon: String {
            switch self {
            case .bodacc: "doc.text"
            case .permits: "building.2"
            case .contracts: "briefcase"
            case .insee: "chart.bar.xaxis"
            }
        }
    }

    @Environment(\.scenePhase) private var scenePhase
    @AppStorage("lastCommune") private var savedCommune = Data()
    @StateObject private var location = StartupLocation()
    @State private var commune: Commune?
    @State private var didStart = false
    @State private var showSearch = false
    @State private var tab = Tab.commune

    private let accent = Color(red: 0.08, green: 0.34, blue: 0.24)

    var body: some View {
        TabView(selection: $tab) {
            NavigationStack {
                Group {
                    if let commune {
                        overview(commune)
                    } else {
                        ContentUnavailableView {
                            Label("Choisir une commune", systemImage: "mappin.and.ellipse")
                        } description: {
                            Text(location.state.message ?? "Recherchez une commune ou utilisez votre position.")
                        } actions: {
                            Button("Rechercher") { showSearch = true }
                                .buttonStyle(.borderedProminent)
                            Button("Utiliser ma position", systemImage: "location") { location.request() }
                                .disabled(location.state.isBusy)
                        }
                    }
                }
                .navigationTitle("GéoBODACC")
                .toolbar { locationToolbar }
            }
            .tabItem { Label("Commune", systemImage: "house") }
            .tag(Tab.commune)

            NavigationStack {
                Group {
                    if let commune, let region = mapRegion(commune) {
                        Map(initialPosition: .region(region)) {
                            Marker(commune.nom, coordinate: region.center)
                        }
                        .id(commune.code)
                    } else {
                        ContentUnavailableView("Carte indisponible", systemImage: "map",
                                               description: Text("Choisissez une commune pour ouvrir la carte."))
                    }
                }
                .navigationTitle("Carte")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { locationToolbar }
            }
            .tabItem { Label("Carte", systemImage: "map") }
            .tag(Tab.map)

            NavigationStack {
                List {
                    if let commune {
                        Section(commune.nom) {
                            ForEach(Topic.allCases) { topic in
                                NavigationLink {
                                    destination(topic, commune: commune)
                                        .id(commune.id)
                                } label: {
                                    Label(topic.rawValue, systemImage: topic.icon)
                                }
                            }
                        }
                    } else {
                        ContentUnavailableView("Choisir une commune", systemImage: "chart.bar.xaxis")
                    }
                }
                .navigationTitle("Données")
                .toolbar { locationToolbar }
            }
            .tabItem { Label("Données", systemImage: "chart.bar.xaxis") }
            .tag(Tab.data)
        }
        .tint(accent)
        .environment(\.locale, Locale(identifier: "fr_FR"))
        .sheet(isPresented: $showSearch) {
            PlaceSearchView { selection in
                location.cancel()
                select(selection)
                showSearch = false
            }
        }
        .onChange(of: scenePhase, initial: true) { _, phase in
            guard phase == .active, !didStart else { return }
            didStart = true
            commune = try? JSONDecoder().decode(Commune.self, from: savedCommune)
            location.request()
        }
        .onChange(of: location.state) { _, state in
            if case let .located(selection) = state {
                select(selection)
            }
        }
    }

    @ToolbarContentBuilder
    private var locationToolbar: some ToolbarContent {
        ToolbarItem(placement: .topBarTrailing) {
            Button("Ma position", systemImage: "location") { location.request() }
                .disabled(location.state.isBusy)
        }
        ToolbarItem(placement: .topBarTrailing) {
            Button("Changer de commune", systemImage: "magnifyingglass") { showSearch = true }
        }
    }

    private func overview(_ commune: Commune) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                VStack(alignment: .leading, spacing: 6) {
                    Text(commune.nom)
                        .font(.largeTitle.bold())
                        .accessibilityAddTraits(.isHeader)
                    if let message = location.state.message {
                        Text(message)
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                }

                if let region = mapRegion(commune) {
                    Button {
                        tab = .map
                    } label: {
                        Map(initialPosition: .region(region), interactionModes: []) {
                            Marker(commune.nom, coordinate: region.center)
                        }
                        .id(commune.code)
                        .frame(height: 185)
                        .clipShape(RoundedRectangle(cornerRadius: 18))
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Ouvrir la carte de \(commune.nom)")
                }

                let width: CGFloat = 142
                LazyVGrid(columns: [GridItem(.adaptive(minimum: width), spacing: 12)], spacing: 12) {
                    ForEach(Topic.allCases) { topic in
                        NavigationLink {
                            destination(topic, commune: commune)
                                .id(commune.id)
                        } label: {
                            VStack(alignment: .leading, spacing: 10) {
                                Image(systemName: topic.icon)
                                    .font(.title2)
                                    .foregroundStyle(accent)
                                Text(topic.rawValue)
                                    .font(.headline)
                                    .foregroundStyle(.primary)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                            .frame(maxWidth: .infinity, minHeight: 76, alignment: .leading)
                            .padding(14)
                            .background(.background, in: RoundedRectangle(cornerRadius: 18))
                            .overlay {
                                RoundedRectangle(cornerRadius: 18).strokeBorder(.quaternary)
                            }
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            .padding(18)
        }
        .background(Color(uiColor: .systemGroupedBackground))
    }

    private func mapRegion(_ commune: Commune) -> MKCoordinateRegion? {
        guard let values = commune.centre?.coordinates, values.count > 1 else { return nil }
        let coordinate = CLLocationCoordinate2D(latitude: values[1], longitude: values[0])
        guard CLLocationCoordinate2DIsValid(coordinate) else { return nil }
        return MKCoordinateRegion(center: coordinate, latitudinalMeters: 8_000, longitudinalMeters: 8_000)
    }

    @ViewBuilder
    private func destination(_ topic: Topic, commune: Commune) -> some View {
        switch topic {
        case .bodacc: BodaccView(commune: commune)
        case .permits: PermitListView(commune: commune)
        case .contracts: ContractListView(commune: commune)
        case .insee: InseeView(commune: commune)
        }
    }

    private func select(_ selection: Commune) {
        commune = selection
        if let data = try? JSONEncoder().encode(selection) {
            savedCommune = data
        }
    }
}

@MainActor
private final class StartupLocation: NSObject, ObservableObject, @preconcurrency CLLocationManagerDelegate {
    enum State: Equatable {
        case idle, waitingForPermission, locating, resolving, denied, unavailable, outside, located(Commune)

        var isBusy: Bool {
            switch self {
            case .waitingForPermission, .locating, .resolving: true
            default: false
            }
        }

        var message: String? {
            switch self {
            case .waitingForPermission, .locating, .resolving: "Recherche de votre commune…"
            case .denied: "Localisation désactivée. Vous pouvez choisir une commune."
            case .unavailable: "Position indisponible. Vous pouvez choisir une commune."
            case .outside: "Aucune commune trouvée à cette position."
            case .idle, .located: nil
            }
        }
    }

    @Published private(set) var state = State.idle
    private let manager = CLLocationManager()
    private var resolution: Task<Void, Never>?

    override init() {
        super.init()
        manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
        manager.delegate = self
    }

    func request() {
        guard !state.isBusy else { return }
        state = .waitingForPermission
        if manager.authorizationStatus == .notDetermined {
            manager.requestWhenInUseAuthorization()
        } else {
            locationManagerDidChangeAuthorization(manager)
        }
    }

    func cancel() {
        manager.stopUpdatingLocation()
        resolution?.cancel()
        resolution = nil
        state = .idle
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        guard state == .waitingForPermission else { return }
        switch manager.authorizationStatus {
        case .authorizedWhenInUse, .authorizedAlways:
            state = .locating
            manager.requestLocation()
        case .denied, .restricted:
            state = .denied
        case .notDetermined:
            break
        @unknown default:
            state = .unavailable
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard state == .locating else { return }
        guard let location = locations.last, CLLocationCoordinate2DIsValid(location.coordinate),
              location.horizontalAccuracy >= 0 else {
            state = .unavailable
            return
        }
        state = .resolving
        resolution = Task { [weak self] in
            let coordinate = location.coordinate
            do {
                let commune = try await BODACCClient().commune(latitude: coordinate.latitude,
                                                               longitude: coordinate.longitude)
                try Task.checkCancellation()
                self?.state = commune.map(State.located) ?? .outside
            } catch {
                if !Task.isCancelled {
                    self?.state = .unavailable
                }
            }
        }
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: any Error) {
        guard state == .locating else { return }
        state = (error as? CLError)?.code == .denied ? .denied : .unavailable
    }
}
