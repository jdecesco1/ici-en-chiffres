import SwiftUI

@main
struct GeoBODACCApp: App {
    var body: some Scene {
        WindowGroup {
            CommuneSearchView()
        }
    }
}

private struct CommuneSearchView: View {
    private enum SearchState {
        case idle, loading, results([Commune]), failed
    }

    @State private var query = ""
    @State private var retry = 0
    @State private var state = SearchState.idle
    private let client = BODACCClient()

    private var term: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        NavigationStack {
            List {
                switch state {
                case .idle:
                    ContentUnavailableView(
                        "Choisir une commune",
                        systemImage: "mappin.and.ellipse",
                        description: Text("Saisissez un nom ou un code postal pour consulter les avis BODACC.")
                    )
                case .loading:
                    ProgressView("Recherche des communes…")
                case .results(let communes):
                    if communes.isEmpty {
                        ContentUnavailableView("Aucune commune trouvée", systemImage: "magnifyingglass")
                    }
                    ForEach(communes) { commune in
                        NavigationLink(value: commune) {
                            VStack(alignment: .leading, spacing: 4) {
                                Text(commune.nom)
                                    .font(.headline)
                                if let department = commune.codeDepartement {
                                    Text("Département \(department)")
                                        .font(.subheadline)
                                        .foregroundStyle(.secondary)
                                }
                            }
                        }
                    }
                case .failed:
                    Text("La recherche de communes est momentanément indisponible.")
                    Button("Réessayer") { retry += 1 }
                        .buttonStyle(.borderless)
                }
            }
            .navigationTitle("GéoBODACC")
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always),
                        prompt: "Commune ou code postal")
            .navigationDestination(for: Commune.self) { commune in
                NoticeListView(commune: commune)
            }
            .task(id: SearchRequest(term: term, retry: retry)) {
                await search(term)
            }
        }
        .environment(\.locale, Locale(identifier: "fr_FR"))
    }

    private func search(_ term: String) async {
        guard term.count >= 2 else {
            state = .idle
            return
        }
        state = .loading
        do {
            try await Task.sleep(for: .milliseconds(300))
            let communes = try await client.communes(matching: term)
            try Task.checkCancellation()
            state = .results(communes)
        } catch {
            if !Task.isCancelled {
                state = .failed
            }
        }
    }

    private struct SearchRequest: Hashable {
        let term: String
        let retry: Int
    }
}

private struct NoticeListView: View {
    let commune: Commune
    private let client = BODACCClient()

    @State private var notices: [Notice] = []
    @State private var nextOffset: Int? = 0
    @State private var loadRequest = 0
    @State private var isLoading = true
    @State private var failed = false
    @State private var asOf = Date()

    var body: some View {
        List {
            Section("Avis BODACC · 12 derniers mois") {
                ForEach(notices) { notice in
                    Link(destination: notice.url) {
                        VStack(alignment: .leading, spacing: 5) {
                            Text(notice.publicationDate, format: .dateTime.day().month().year())
                                .font(.caption)
                                .foregroundStyle(.secondary)
                            Text(notice.title)
                                .font(.headline)
                                .foregroundStyle(.primary)
                            if let label = notice.family ?? notice.kind {
                                Text(label)
                                    .font(.subheadline)
                                    .foregroundStyle(.secondary)
                            }
                            Label("Lire l’avis officiel", systemImage: "arrow.up.right")
                                .font(.subheadline)
                        }
                        .padding(.vertical, 4)
                        .accessibilityElement(children: .combine)
                    }
                }
                if isLoading {
                    ProgressView("Chargement des avis…")
                } else if failed {
                    Text("Les avis BODACC sont momentanément indisponibles.")
                    Button("Réessayer", action: requestPage)
                        .buttonStyle(.borderless)
                } else if nextOffset != nil {
                    Button("Afficher plus d’avis", action: requestPage)
                } else if notices.isEmpty {
                    ContentUnavailableView("Aucun avis trouvé", systemImage: "doc.text.magnifyingglass")
                }
            }
        }
        .navigationTitle(commune.nom)
        .navigationBarTitleDisplayMode(.inline)
        .environment(\.timeZone, TimeZone(secondsFromGMT: 0)!)
        .task(id: loadRequest) {
            await load()
        }
    }

    private func requestPage() {
        isLoading = true
        failed = false
        loadRequest += 1
    }

    private func load() async {
        guard let offset = nextOffset else { return }
        isLoading = true
        defer { isLoading = false }
        do {
            let page = try await client.notices(in: commune, offset: offset, asOf: asOf)
            try Task.checkCancellation()
            var seen = Set(notices.map(\.id))
            notices.append(contentsOf: page.notices.filter { seen.insert($0.id).inserted })
            nextOffset = page.nextOffset
        } catch {
            if !Task.isCancelled {
                failed = true
            }
        }
    }
}
