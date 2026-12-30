import Foundation
import SwiftUI

struct CommuneIndicators: View {
    let commune: Commune

    var body: some View {
        pollen
        water
        property
        CrimeStatisticsSection(commune: commune)
    }

    private var pollen: some View {
        IndicatorSection("Pollen", icon: "leaf") {
            try await LocalIndicators.pollen(in: commune)
        } content: { forecast in
            if forecast.isEmpty {
                Text("Les prévisions Atmo France couvrent la métropole et la Corse.")
                    .foregroundStyle(.secondary)
            }
            ForEach(forecast) { day in
                VStack(alignment: .leading, spacing: 5) {
                    LabeledContent(day.label, value: day.level ?? "Non communiqué")
                    Text(recordDate(day.date)).font(.caption).foregroundStyle(.secondary)
                    if !day.dominants.isEmpty {
                        Text("Pollens dominants · \(day.dominants.joined(separator: ", "))")
                            .font(.subheadline)
                    }
                }
            }
        } source: {
            Link("Atmo France et AASQA · Indice pollen (ODbL)",
                 destination: LocalIndicators.pollenSource)
        }
    }

    private var water: some View {
        IndicatorSection("Qualité de l’eau potable", icon: "drop") {
            try await LocalIndicators.waterNetworks(in: commune)
        } content: { networks in
            if networks.isEmpty {
                Text("Aucun réseau de distribution publié pour cette commune.")
                    .foregroundStyle(.secondary)
            } else {
                WaterNetworkControls(networks: networks)
            }
        } source: {
            Link("Hub’Eau · Contrôle sanitaire de l’eau", destination: LocalIndicators.waterSource)
        }
    }

    private var property: some View {
        IndicatorSection("Prix de l’immobilier", icon: "house") {
            try await LocalIndicators.property(in: commune)
        } content: { property in
            if property.local == nil && property.reference == nil {
                Text("Aucun indicateur DVF publié pour ce territoire.").foregroundStyle(.secondary)
            } else {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Prix médians à la vente par m²").font(.subheadline)
                    Text("Dix semestres de ventes")
                        .font(.caption).foregroundStyle(.secondary)
                    if let edition = property.edition {
                        Text("Édition du \(recordDate(edition))").font(.caption).foregroundStyle(.secondary)
                    }
                }
                propertyRow("Maisons", local: property.local?.houses, reference: property.reference?.houses,
                            referenceName: property.reference?.libelle_geo)
                propertyRow("Appartements", local: property.local?.apartments, reference: property.reference?.apartments,
                            referenceName: property.reference?.libelle_geo)
                if property.partial {
                    Text("Une partie des statistiques DVF est momentanément indisponible.")
                        .font(.footnote).foregroundStyle(.secondary)
                }
            }
        } source: {
            Link("data.gouv.fr · Statistiques DVF (DGFiP)", destination: LocalIndicators.propertySource)
        }
    }

    private func propertyRow(_ title: String, local: LocalIndicators.Sales?, reference: LocalIndicators.Sales?,
                             referenceName: String?) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(.headline)
            price(local, label: commune.nom)
            if let referenceName {
                price(reference, label: referenceName)
            }
        }
        .padding(.vertical, 3)
    }

    private func price(_ sales: LocalIndicators.Sales?, label: String) -> some View {
        let amount = sales?.median.map {
            $0.formatted(.currency(code: "EUR").precision(.fractionLength(0)).locale(Locale(identifier: "fr_FR"))) + " / m²"
        } ?? "Non communiqué"
        return VStack(alignment: .leading, spacing: 2) {
            LabeledContent(label, value: amount).font(.subheadline)
            if let count = sales?.count, count > 0 {
                Text(count == 1 ? "1 vente" : "\(count.formatted(.number.locale(Locale(identifier: "fr_FR")))) ventes")
                    .font(.caption).foregroundStyle(.secondary)
            }
        }
    }
}

private struct WaterNetworkControls: View {
    let networks: [LocalIndicators.WaterNetwork]
    @State private var selectedID: String

    init(networks: [LocalIndicators.WaterNetwork]) {
        self.networks = networks
        _selectedID = State(initialValue: networks.first?.id ?? "")
    }

    var body: some View {
        if networks.count > 1 {
            Picker("Réseau", selection: $selectedID) {
                ForEach(networks) { network in
                    Text(network.label).tag(network.id)
                }
            }
            .pickerStyle(.menu)
        }
        if let network = networks.first(where: { $0.id == selectedID }) {
            WaterNetworkReading(network: network)
                .id(network.id)
        }
    }
}

private struct WaterNetworkReading: View {
    let network: LocalIndicators.WaterNetwork
    @State private var sample: LocalIndicators.WaterSample?
    @State private var loading = true
    @State private var failed = false
    @State private var retry = 0

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(network.name).font(.headline)
            if !network.quarters.isEmpty {
                Text(network.quarters.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary)
            }
            if loading {
                ProgressView("Chargement du dernier contrôle…")
            } else if failed {
                Text("Le dernier contrôle est momentanément indisponible.").foregroundStyle(.secondary)
                Button("Réessayer") {
                    loading = true
                    retry += 1
                }
                .buttonStyle(.borderless)
            } else if let sample {
                if let date = sample.date_prelevement {
                    Text("Prélèvement du \(recordDate(date))").font(.subheadline)
                }
                Text(sample.conclusion_conformite_prelevement ?? "Conclusion officielle non communiquée.")
                    .font(.subheadline)
                if let town = sample.nom_commune {
                    Text("Commune du prélèvement · \(town)").font(.caption).foregroundStyle(.secondary)
                }
                if let distributor = sample.nom_distributeur {
                    Text("Distributeur · \(distributor)").font(.caption).foregroundStyle(.secondary)
                }
            } else {
                Text("Aucun contrôle publié pour ce réseau.").foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 3)
        .task(id: retry) {
            guard loading else { return }
            do {
                let latest = try await LocalIndicators.waterSample(network: network)
                try Task.checkCancellation()
                sample = latest
                failed = false
                loading = false
            } catch {
                if !Task.isCancelled {
                    failed = true
                    loading = false
                }
            }
        }
    }
}

struct IndicatorSection<Value, Content: View, Source: View>: View {
    private enum LoadState {
        case loading, available(Value), failed
    }

    let title: String
    let icon: String
    let load: () async throws -> Value
    let content: (Value) -> Content
    let source: () -> Source
    @State private var state = LoadState.loading
    @State private var retry = 0

    init(_ title: String, icon: String, load: @escaping () async throws -> Value,
         @ViewBuilder content: @escaping (Value) -> Content, @ViewBuilder source: @escaping () -> Source) {
        self.title = title
        self.icon = icon
        self.load = load
        self.content = content
        self.source = source
    }

    var body: some View {
        Section {
            switch state {
            case .loading:
                ProgressView("Chargement…")
                    .task(id: retry) { await fetch() }
            case .failed:
                Text("La source est momentanément indisponible.").foregroundStyle(.secondary)
                Button("Réessayer") {
                    state = .loading
                    retry += 1
                }
            case .available(let value):
                content(value)
            }
            source().font(.footnote)
        } header: {
            Label(title, systemImage: icon)
        }
    }

    private func fetch() async {
        do {
            let value = try await load()
            try Task.checkCancellation()
            state = .available(value)
        } catch {
            if !Task.isCancelled { state = .failed }
        }
    }
}

enum LocalIndicators {
    static let pollenSource = URL(string: "https://www.data.gouv.fr/datasets/indice-pollen")!
    static let waterSource = URL(string: "https://www.data.gouv.fr/dataservices/hubeau-qualite-de-leau-potable")!
    static let propertySource = URL(string: "https://www.data.gouv.fr/datasets/statistiques-dvf")!

    private static let pollenEndpoint = URL(string: "https://data.atmo-france.org/geoserver/ind_pol/ows")!
    private static let waterEndpoint = URL(string: "https://hubeau.eaufrance.fr/api/v1/qualite_eau_potable/")!
    private static let propertyID = "851d342f-9c96-41c1-924a-11a7a7aae8a6"
    private static let propertyEndpoint = URL(string: "https://tabular-api.data.gouv.fr/api/resources/\(propertyID)/data/")!
    private static let propertyCatalogue = URL(string: "https://www.data.gouv.fr/api/1/datasets/statistiques-dvf/")!

    struct PollenDay: Identifiable {
        let date: String
        let label: String
        let level: String?
        let dominants: [String]
        var id: String { date }
    }

    struct WaterNetwork: Identifiable {
        let id: String
        let name: String
        var quarters: [String]
        var label: String { ([name] + quarters).joined(separator: " · ") }
    }

    struct WaterSample: Decodable {
        let date_prelevement: String?
        let nom_commune: String?
        let nom_distributeur: String?
        let conclusion_conformite_prelevement: String?
    }

    struct Sales {
        let median: Double?
        let count: Int?
    }

    struct PropertyRow: Decodable {
        let libelle_geo: String?
        let nb_ventes_whole_appartement: Int?
        let med_prix_m2_whole_appartement: Double?
        let nb_ventes_whole_maison: Int?
        let med_prix_m2_whole_maison: Double?

        var houses: Sales { Sales(median: med_prix_m2_whole_maison, count: nb_ventes_whole_maison) }
        var apartments: Sales { Sales(median: med_prix_m2_whole_appartement, count: nb_ventes_whole_appartement) }
    }

    struct Property {
        let local: PropertyRow?
        let reference: PropertyRow?
        let edition: String?
        let partial: Bool
    }

    private struct Rows<Value: Decodable>: Decodable {
        let data: [Value]
    }

    private struct PollenFeatures: Decodable {
        struct Feature: Decodable { let properties: [String: PollenValue?] }
        let features: [Feature]
    }

    private struct PollenValue: Decodable {
        let text: String?
        let number: Double?

        init(from decoder: Decoder) throws {
            let container = try decoder.singleValueContainer()
            text = try? container.decode(String.self)
            number = try? container.decode(Double.self)
        }
    }

    private struct NetworkRow: Decodable {
        let annee: String
        let code_reseau: String?
        let nom_reseau: String?
        let nom_quartier: String?
    }

    private struct Catalogue: Decodable {
        struct Resource: Decodable {
            let id: String
            let last_modified: String?
        }
        let resources: [Resource]
    }

    static func pollen(in commune: Commune, now: Date = Date()) async throws -> [PollenDay] {
        let code = commune.parentCommuneCode
        if code.hasPrefix("97") || code.hasPrefix("98") { return [] }
        guard code.range(of: #"^(?:[0-9]{5}|2[AB][0-9]{3})$"#, options: .regularExpression) != nil else {
            throw URLError(.badURL)
        }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Europe/Paris")!
        let formatter = OpenData.dateFormatter()
        formatter.timeZone = calendar.timeZone
        let labels = ["Aujourd’hui", "Demain", "Après-demain"]
        let first = calendar.startOfDay(for: now)
        let dates = labels.indices.compactMap { calendar.date(byAdding: .day, value: $0, to: first) }
            .map { formatter.string(from: $0) }
        guard let today = dates.first, let last = dates.last else { return [] }

        let data = try await OpenData.get(PollenFeatures.self, from: pollenEndpoint, with: [
            "service": "WFS", "version": "2.0.0", "request": "GetFeature", "typeNames": "ind_pol:ind_pol",
            "outputFormat": "application/json", "count": "12", "sortBy": "date_ech A,date_dif D",
            "CQL_FILTER": "code_zone='\(code)' AND type_zone='commune' AND date_ech >= '\(today)' AND date_ech <= '\(last)'"
        ])
        let species = [
            ("ambr", "ambroisie"), ("arm", "armoise"), ("aul", "aulne"),
            ("boul", "bouleau"), ("gram", "graminées"), ("oliv", "olivier")
        ]
        return zip(dates, labels).map { date, label in
            let fields = data.features.first { ($0.properties["date_ech"] ?? nil)?.text == date }?.properties ?? [:]
            let level = (fields["code_qual"] ?? nil)?.number
            let valid = level.map { $0 >= 1 && $0 <= 6 } ?? false
            let dominant = valid ? species.compactMap { key, name -> String? in
                let score = (fields["code_\(key)"] ?? nil)?.number
                let concentration = (fields["conc_\(key)"] ?? nil)?.number ?? 0
                return score == level && ((level ?? 0) > 1 || concentration > 0) ? name : nil
            } : []
            return PollenDay(date: date, label: label, level: valid ? (fields["lib_qual"] ?? nil)?.text : nil,
                             dominants: dominant)
        }
    }

    static func waterNetworks(in commune: Commune) async throws -> [WaterNetwork] {
        let response = try await OpenData.get(Rows<NetworkRow>.self, from: waterEndpoint.appendingPathComponent("communes_udi"),
                                              with: ["code_commune": commune.parentCommuneCode, "sort": "desc", "size": "500",
                                                     "fields": "annee,code_reseau,nom_reseau,nom_quartier"])
        guard let year = response.data.map(\.annee).max() else { return [] }
        var networks: [String: WaterNetwork] = [:]
        for row in response.data where row.annee == year {
            guard let code = row.code_reseau, !code.isEmpty else { continue }
            let name = row.nom_reseau ?? code
            var network = networks[code] ?? WaterNetwork(id: code, name: name, quarters: [])
            if let quarter = row.nom_quartier?.trimmingCharacters(in: .whitespacesAndNewlines),
               !quarter.isEmpty, quarter != "-", quarter != name, !network.quarters.contains(quarter) {
                network.quarters.append(quarter)
            }
            networks[code] = network
        }

        let town = words(commune.nom)
        return networks.values.sorted { left, right in
            let first = words(left.name).contains(town)
            let second = words(right.name).contains(town)
            if first != second { return first }
            if left.name == right.name { return left.id < right.id }
            return left.name.localizedStandardCompare(right.name) == .orderedAscending
        }
    }

    static func waterSample(network: WaterNetwork) async throws -> WaterSample? {
        let response = try await OpenData.get(Rows<WaterSample>.self, from: waterEndpoint.appendingPathComponent("resultats_dis"),
                                              with: ["code_reseau": network.id, "sort": "desc", "size": "1",
                                                     "fields": "date_prelevement,nom_commune,nom_distributeur,conclusion_conformite_prelevement"])
        return response.data.first
    }

    static func property(in commune: Commune) async throws -> Property {
        async let localResult = propertyLookup(code: commune.code, geography: "commune")
        async let referenceResult = propertyLookup(code: commune.codeDepartement, geography: "departement")
        async let catalogue = try? OpenData.get(Catalogue.self, from: propertyCatalogue)
        let (local, reference, metadata) = await (localResult, referenceResult, catalogue)
        try Task.checkCancellation()
        if local.failed && reference.failed { throw URLError(.badServerResponse) }
        let edition = metadata?.resources.first { $0.id == propertyID }?.last_modified
        return Property(local: local.row, reference: reference.row, edition: edition,
                        partial: local.failed || reference.failed)
    }

    private static func propertyLookup(code: String?, geography: String) async -> (row: PropertyRow?, failed: Bool) {
        guard let code else { return (nil, false) }
        do {
            let response = try await OpenData.get(Rows<PropertyRow>.self, from: propertyEndpoint,
                                                  with: ["code_geo__exact": code, "echelle_geo__exact": geography,
                                                         "page_size": "1"])
            return (response.data.first, false)
        } catch {
            return (nil, true)
        }
    }

    private static func words(_ value: String) -> String {
        let folded = value.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "fr_FR"))
        let tokens = folded.components(separatedBy: CharacterSet.alphanumerics.inverted).filter { !$0.isEmpty }
        return " \(tokens.joined(separator: " ")) "
    }
}
