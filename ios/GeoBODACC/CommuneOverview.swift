import SwiftUI

struct CommuneOverview: View {
    let commune: Commune
    let locationMessage: String?
    let onShowOnMap: (MapHighlight) -> Void

    var body: some View {
        List {
            notices
            permits
            contracts(.tender)
            contracts(.award)
            CommuneIndicators(commune: commune)
            InseeSection(commune: commune)
            CollapsibleCategory("Informations sur la commune") {
                if let department = commune.codeDepartement {
                    LabeledContent("Département", value: department)
                }
                LabeledContent("Code Insee", value: commune.code)
                if let postcodes = commune.codesPostaux, !postcodes.isEmpty {
                    LabeledContent("Codes postaux", value: postcodes.joined(separator: " · "))
                }
                if let locationMessage {
                    Text(locationMessage)
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            }
        }
    }

    private var notices: some View {
        RecentSection("Derniers avis BODACC", emptyMessage: "Aucun avis trouvé pour cette commune.") {
            let page = try await BODACCClient().notices(in: commune, asOf: Date(), includeDetails: true)
            return RecentResults(records: Array(page.notices.prefix(5)))
        } row: { notice in
            VStack(alignment: .leading, spacing: 8) {
                NoticeSummary(notice: notice)
                mapButton(notice.mapAddresses, title: notice.title, layer: .bodacc)
            }
        } more: {
            NavigationLink("Tous les avis et recherche d’entreprise") {
                BodaccView(commune: commune)
            }
        }
    }

    private var permits: some View {
        RecentSection("Dernières autorisations d’urbanisme", emptyMessage: "Aucun dossier trouvé pour cette commune.") {
            let report = try await Permit.load(for: commune)
            return RecentResults(records: Array(report.records.prefix(5)), partial: report.partial)
        } row: { permit in
            VStack(alignment: .leading, spacing: 8) {
                Label(permit.kind.label, systemImage: permit.kind.symbol).font(.headline)
                PermitFacts(permit: permit)
                    .font(.subheadline)
                mapButton(permit.mapAddress.map { [$0] } ?? [], title: permit.kind.label, layer: .urbanisme)
                ForEach(permit.sources, id: \.self) { source in
                    Link("Dossier Sitadel · \(source.label)", destination: source.url)
                        .buttonStyle(.borderless)
                        .font(.subheadline)
                }
            }
            .padding(.vertical, 6)
        } more: {
            NavigationLink("Tous les dossiers et filtres") {
                PermitListView(commune: commune)
            }
        }
    }

    private func contracts(_ kind: Contract.Kind) -> some View {
        let tenders = kind == .tender
        return RecentSection(tenders ? "Derniers avis de travaux publics" : "Derniers marchés de travaux attribués",
                             emptyMessage: "Aucun marché trouvé pour cette commune.") {
            let area = try await Contract.area(for: commune, kind: kind)
            let since = OpenData.since(years: 1)
            var records: [Contract] = []
            var seen: Set<String> = []
            var offset = 0
            var partial = false
            for _ in 0..<3 {
                do {
                    let page = try await Contract.load(kind: kind, area: area, since: since, offset: offset)
                    records.append(contentsOf: page.records.filter { seen.insert($0.id).inserted })
                    guard records.count < 5, let next = page.next else { break }
                    offset = next
                } catch {
                    try Task.checkCancellation()
                    guard !records.isEmpty else { throw error }
                    partial = true
                    break
                }
            }
            return RecentResults(records: Array(records.prefix(5)), partial: partial)
        } row: { record in
            VStack(alignment: .leading, spacing: 8) {
                Text(record.title).font(.headline)
                ContractFacts(record: record, kind: kind)
                    .font(.subheadline)
                if tenders {
                    mapButton(record.executionAddresses, title: record.title, layer: .works)
                }
                Link(tenders ? "Avis officiel BOAMP" : "Données officielles DECP", destination: record.source)
                    .buttonStyle(.borderless)
                    .font(.subheadline)
            }
            .padding(.vertical, 6)
        } more: {
            NavigationLink(tenders ? "Tous les avis de marché" : "Tous les marchés attribués") {
                ContractListView(commune: commune, kind: kind)
            }
        }
    }

    private func mapButton(_ addresses: [PublishedAddress], title: String, layer: MapHighlight.Layer) -> some View {
        MapHighlightButton(addresses: addresses, title: title, layer: layer, onShow: onShowOnMap)
    }
}

struct MapHighlightButton: View {
    let addresses: [PublishedAddress]
    let title: String
    let layer: MapHighlight.Layer
    let onShow: (MapHighlight) -> Void

    private var uniqueAddresses: [PublishedAddress] {
        var seen = Set<String>()
        return addresses.filter { seen.insert($0.key).inserted }
    }

    var body: some View {
        if uniqueAddresses.count == 1, let address = uniqueAddresses.first {
            Button {
                onShow(MapHighlight(layer: layer, title: title, address: address))
            } label: {
                Label("Voir sur la carte", systemImage: "map")
            }
            .buttonStyle(.borderless)
        } else if !uniqueAddresses.isEmpty {
            Menu {
                ForEach(uniqueAddresses, id: \.key) { address in
                    Button(address.label) {
                        onShow(MapHighlight(layer: layer, title: title, address: address))
                    }
                }
            } label: {
                Label("Voir sur la carte", systemImage: "map")
            }
            .buttonStyle(.borderless)
        } else {
            Text("Adresse non disponible sur la carte")
                .font(.footnote).foregroundStyle(.secondary)
        }
    }
}

private struct NoticeSummary: View {
    let notice: Notice
    @Environment(\.timeZone) private var timeZone

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Label(notice.title, systemImage: notice.category.symbol).font(.headline)
            let categories = [notice.family, notice.kind].compactMap { $0 }
            if !categories.isEmpty {
                Text(categories.joined(separator: " · ")).font(.subheadline)
            }
            LabeledContent("Publication") {
                Text(notice.publicationDate, format: .dateTime.day().month().year())
                    .environment(\.timeZone, TimeZone(secondsFromGMT: 0) ?? timeZone)
            }
            .font(.subheadline)
            if let details = notice.details {
                fact("Siège social", details.offices.joined(separator: " · "))
                fact("Activité", details.activities.joined(separator: " · "))
                fact("Jugement", [details.judgment, details.judgmentDate.map(recordDate)]
                    .compactMap { $0 }.joined(separator: " · "))
                fact("Commentaire BODACC", details.comments.joined(separator: "\n\n"))
            }
            Link("Lire l’avis officiel", destination: notice.url)
                .buttonStyle(.borderless)
                .font(.subheadline)
        }
        .padding(.vertical, 6)
    }

    @ViewBuilder
    private func fact(_ label: String, _ value: String) -> some View {
        if !value.isEmpty {
            VStack(alignment: .leading, spacing: 3) {
                Text(label).font(.caption).foregroundStyle(.secondary)
                Text(value).font(.subheadline)
            }
        }
    }
}

struct CollapsibleCategory<Content: View>: View {
    let title: String
    let icon: String?
    @ViewBuilder let content: () -> Content
    @State private var expanded = false

    init(_ title: String, icon: String? = nil, @ViewBuilder content: @escaping () -> Content) {
        self.title = title
        self.icon = icon
        self.content = content
    }

    var body: some View {
        DisclosureGroup(isExpanded: $expanded) {
            if expanded { content() }
        } label: {
            if let icon {
                Label(title, systemImage: icon)
            } else {
                Text(title)
            }
        }
    }
}

private struct RecentResults<Record> {
    let records: [Record]
    var partial = false
}

private struct RecentSection<Record: Identifiable, Row: View, More: View>: View {
    private enum LoadState {
        case loading, loaded(RecentResults<Record>), failed
    }

    let title: String
    let emptyMessage: String
    let load: () async throws -> RecentResults<Record>
    let row: (Record) -> Row
    let more: () -> More
    @State private var state = LoadState.loading
    @State private var retry = 0

    init(_ title: String, emptyMessage: String, load: @escaping () async throws -> RecentResults<Record>,
         @ViewBuilder row: @escaping (Record) -> Row, @ViewBuilder more: @escaping () -> More) {
        self.title = title
        self.emptyMessage = emptyMessage
        self.load = load
        self.row = row
        self.more = more
    }

    var body: some View {
        CollapsibleCategory(title) {
            switch state {
            case .loading:
                ProgressView("Chargement…")
                    .task(id: retry) { await fetch() }
            case .failed:
                Text("La source est momentanément indisponible.").foregroundStyle(.secondary)
                Button("Réessayer", action: requestRetry)
            case .loaded(let result):
                if result.partial {
                    Text("Une partie des données est indisponible.").foregroundStyle(.secondary)
                    Button("Réessayer", action: requestRetry)
                }
                if result.records.isEmpty && !result.partial {
                    Text(emptyMessage).foregroundStyle(.secondary)
                }
                ForEach(result.records, content: row)
            }
            more()
        }
    }

    private func fetch() async {
        guard case .loading = state else { return }
        do {
            let result = try await load()
            try Task.checkCancellation()
            state = .loaded(result)
        } catch {
            if !Task.isCancelled { state = .failed }
        }
    }
    private func requestRetry() {
        state = .loading
        retry += 1
    }

}
