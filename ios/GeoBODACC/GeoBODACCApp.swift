import SwiftUI

@main
struct GeoBODACCApp: App {
    var body: some Scene {
        WindowGroup {
            CommuneDashboard()
        }
    }
}

struct PlaceSearchView: View {
    private enum Mode: String, CaseIterable {
        case commune = "Commune"
        case address = "Adresse"
    }

    let onSelect: (Commune) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @State private var mode = Mode.commune
    @State private var communes: [Commune] = []
    @State private var addresses: [AddressResult] = []
    @State private var isLoading = false
    @State private var isResolving = false
    @State private var failed = false
    @State private var retry = 0
    @State private var pendingAddress: AddressResult?
    private let client = BODACCClient()

    private var term: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var minimumLength: Int { mode == .address ? 3 : 2 }

    var body: some View {
        NavigationStack {
            List {
                Picker("Type de recherche", selection: $mode) {
                    ForEach(Mode.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                }
                .pickerStyle(.segmented)
                .disabled(isResolving)

                if isResolving {
                    ProgressView("Recherche de la commune…")
                } else if term.count < minimumLength {
                    Text(mode == .commune ? "Saisissez un nom ou un code postal." : "Saisissez une adresse.")
                        .foregroundStyle(.secondary)
                } else if isLoading {
                    ProgressView("Recherche…")
                } else if failed {
                    Text("La recherche est momentanément indisponible.")
                    Button("Réessayer") { retry += 1 }
                        .buttonStyle(.borderless)
                } else if mode == .commune {
                    if communes.isEmpty { Text("Aucune commune trouvée.").foregroundStyle(.secondary) }
                    ForEach(communes) { commune in
                        Button {
                            onSelect(commune)
                        } label: {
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
                } else {
                    if addresses.isEmpty { Text("Aucune adresse trouvée.").foregroundStyle(.secondary) }
                    ForEach(addresses) { address in
                        Button(address.properties.label) { pendingAddress = address }
                    }
                }
            }
            .navigationTitle("Changer de commune")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Fermer") { dismiss() }
                }
            }
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always),
                        prompt: mode == .commune ? "Commune ou code postal" : "Adresse")
            .task(id: SearchRequest(term: term, mode: mode, retry: retry)) {
                await search(term, mode: mode)
            }
            .task(id: pendingAddress?.id) {
                guard let address = pendingAddress else { return }
                await resolve(address)
            }
        }
    }

    private func search(_ term: String, mode: Mode) async {
        failed = false
        communes = []
        addresses = []
        guard term.count >= minimumLength else {
            isLoading = false
            return
        }
        isLoading = true
        do {
            try await Task.sleep(for: .milliseconds(300))
            switch mode {
            case .commune:
                let matches = try await client.communes(matching: term)
                try Task.checkCancellation()
                communes = matches
            case .address:
                let matches = try await client.addresses(matching: term)
                try Task.checkCancellation()
                addresses = matches
            }
        } catch {
            if !Task.isCancelled { failed = true }
        }
        if !Task.isCancelled { isLoading = false }
    }

    private func resolve(_ address: AddressResult) async {
        isResolving = true
        defer {
            pendingAddress = nil
            isResolving = false
        }
        do {
            let commune = try await client.commune(code: address.properties.citycode)
            try Task.checkCancellation()
            onSelect(commune)
        } catch {
            if !Task.isCancelled { failed = true }
        }
    }

    private struct SearchRequest: Hashable {
        let term: String
        let mode: Mode
        let retry: Int
    }
}

struct BodaccView: View {
    let commune: Commune
    @State private var showSearch = false

    var body: some View {
        NoticeListView(commune: commune)
            .navigationTitle("BODACC")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Rechercher une entreprise", systemImage: "magnifyingglass") { showSearch = true }
                }
            }
            .sheet(isPresented: $showSearch) {
                CompanySearchView(commune: commune)
            }
    }
}

private struct CompanySearchView: View {
    let commune: Commune
    @Environment(\.dismiss) private var dismiss
    @State private var term = ""
    @State private var nationwide = false
    @State private var submitted: CompanySearch?
    @State private var invalid = false

    var body: some View {
        NavigationStack {
            Form {
                TextField("Entreprise ou numéro SIREN", text: $term)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .submitLabel(.search)
                    .onSubmit(submit)
                Picker("Périmètre", selection: $nationwide) {
                    Text(commune.nom).tag(false)
                    Text("France entière").tag(true)
                }
                if invalid { Text("Saisissez un nom ou un numéro SIREN à 9 chiffres.").foregroundStyle(.secondary) }
                Button("Rechercher", action: submit)
            }
            .navigationTitle("Recherche BODACC")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Fermer") { dismiss() }
                }
            }
            .navigationDestination(item: $submitted) { search in
                NoticeListView(commune: nationwide ? nil : commune, search: search)
                    .navigationTitle(search.value)
            }
        }
    }

    private func submit() {
        submitted = CompanySearch(term)
        invalid = submitted == nil
    }
}

private struct NoticeListView: View {
    let commune: Commune?
    var search: CompanySearch? = nil
    @Environment(\.showMapHighlight) private var showMapHighlight
    private let client = BODACCClient()

    @State private var notices: [Notice] = []
    @State private var nextOffset: Int? = 0
    @State private var loadRequest = 0
    @State private var isLoading = true
    @State private var failed = false
    @State private var asOf = Date()

    var body: some View {
        List {
            Section(search == nil ? "Avis BODACC · 12 derniers mois" : "Avis BODACC · 2 dernières années") {
                ForEach(notices) { notice in
                    VStack(alignment: .leading, spacing: 8) {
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
                        if commune != nil, let showMapHighlight {
                            MapHighlightButton(addresses: notice.mapAddresses, title: notice.title,
                                               layer: .bodacc, onShow: showMapHighlight)
                        }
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
            let page = try await client.notices(in: commune, search: search, offset: offset, asOf: asOf)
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
