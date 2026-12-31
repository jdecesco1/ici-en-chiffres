import CoreLocation
import MapKit
import SwiftUI

@MainActor
struct CommuneDashboard: View {
    private enum Tab: Hashable { case commune, map }
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.colorScheme) private var colorScheme
    @AppStorage("lastCommune") private var savedCommune = Data()
    @StateObject private var location = StartupLocation()
    @State private var commune: Commune?
    @State private var didStart = false
    @State private var showSearch = false
    @State private var tab = Tab.map
    @State private var locationRefresh = 0
    @State private var mapHighlight: MapHighlight?

    private var accent: Color {
        colorScheme == .dark
            ? Color(red: 0.50, green: 0.84, blue: 0.65)
            : Color(red: 0.08, green: 0.34, blue: 0.24)
    }

    var body: some View {
        TabView(selection: $tab) {
            NavigationStack {
                CommuneMapView(commune: commune, region: commune.flatMap(mapRegion),
                               locationMessage: location.state.message, highlight: $mapHighlight)
                    .id(commune?.id)
                    .id(locationRefresh)
                    .navigationTitle("Carte")
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        informationToolbar
                        ToolbarItem(placement: .topBarTrailing) {
                            Button("Ma position", systemImage: "location") { location.request() }
                                .disabled(location.state.isBusy)
                        }
                        ToolbarItem(placement: .topBarTrailing) {
                            Button("Changer de commune", systemImage: "magnifyingglass") { showSearch = true }
                        }
                    }
            }
            .tabItem { Label("Carte", systemImage: "map") }
            .tag(Tab.map)

            NavigationStack {
                Group {
                    if let commune {
                        CommuneOverview(commune: commune, locationMessage: location.state.message) { highlight in
                            mapHighlight = highlight
                            tab = .map
                        }
                            .id(commune.id)
                            .id(locationRefresh)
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
                .navigationTitle(commune?.nom ?? "GéoBODACC")
                .toolbar { locationToolbar }
            }
            .environment(\.showMapHighlight) { highlight in
                mapHighlight = highlight
                tab = .map
            }
            .tabItem { Label("Données", systemImage: "house") }
            .tag(Tab.commune)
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
                locationRefresh += 1
            }
        }
    }

    @ToolbarContentBuilder
    private var locationToolbar: some ToolbarContent {
        informationToolbar
        ToolbarItem(placement: .topBarTrailing) {
            Button("Ma position", systemImage: "location") { location.request() }
                .disabled(location.state.isBusy)
        }
        ToolbarItem(placement: .topBarTrailing) {
            Button("Changer de commune", systemImage: "magnifyingglass") { showSearch = true }
        }
    }

    @ToolbarContentBuilder
    private var informationToolbar: some ToolbarContent {
        ToolbarItem(placement: .topBarLeading) {
            Menu("Informations", systemImage: "info.circle") {
                Link("Confidentialité", destination: URL(string: "https://ici-en-chiffres.a-deux-pas.workers.dev/privacy")!)
                Link("Assistance", destination: URL(string: "https://ici-en-chiffres.a-deux-pas.workers.dev/support")!)
            }
        }
    }

    private func mapRegion(_ commune: Commune) -> MKCoordinateRegion? {
        guard let values = commune.centre?.coordinates, values.count > 1 else { return nil }
        let coordinate = CLLocationCoordinate2D(latitude: values[1], longitude: values[0])
        guard CLLocationCoordinate2DIsValid(coordinate) else { return nil }
        return MKCoordinateRegion(center: coordinate, latitudinalMeters: 8_000, longitudinalMeters: 8_000)
    }

    private func select(_ selection: Commune) {
        mapHighlight = nil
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
