import SwiftUI

struct InseeSection: View {
    private struct Index: Decodable {
        let year: Int
        let columns: [String]
        let departments: [String]
        let medians: [String: Double]
        let references: [String: Double]
    }

    private struct Edition {
        let index: Index
        let values: [String: Double?]
    }

    private enum LoadState {
        case loading, loaded(Edition), missing, failed
    }

    private struct Metric {
        let key: String
        let name: String
        var unit = ""
        var referenceLabel = "France hors Mayotte"
    }

    let commune: Commune
    @State private var state = LoadState.loading

    private let counts = [
        Metric(key: "population", name: "Population municipale"),
        Metric(key: "households", name: "Ménages"),
        Metric(key: "dwellings", name: "Logements")
    ]

    private let comparisons = [
        Metric(key: "growth", name: "Évolution annuelle de la population · 2017–2023", unit: "%"),
        Metric(key: "unemployment", name: "Chômage des 15–64 ans", unit: "%"),
        Metric(key: "income", name: "Niveau de vie médian", unit: "€", referenceLabel: "France métropolitaine"),
        Metric(key: "poverty", name: "Taux de pauvreté", unit: "%", referenceLabel: "France métropolitaine")
    ]

    var body: some View {
        Section {
            switch state {
            case .loading:
                ProgressView("Chargement des chiffres Insee…")
            case .loaded(let edition):
                ForEach(counts, id: \.key) { metric in
                    VStack(alignment: .leading, spacing: 5) {
                        LabeledContent(metric.name, value: display(edition.values[metric.key] ?? nil))
                        if let median = edition.index.medians[metric.key] {
                            Text("Médiane des communes · \(display(median))")
                                .font(.caption).foregroundStyle(.secondary)
                        }
                        if metric.key == "population", let rank = edition.values["populationRank"] ?? nil {
                            Text("Plus peuplée que \(display(rank, unit: "%")) des autres communes couvertes")
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
                ForEach(comparisons, id: \.key) { metric in
                    VStack(alignment: .leading, spacing: 5) {
                        LabeledContent(metric.name, value: display(edition.values[metric.key] ?? nil, unit: metric.unit))
                        Text("\(metric.referenceLabel) · \(display(edition.index.references[metric.key], unit: metric.unit))")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                }
            case .missing:
                Text("Chiffres indisponibles pour cette commune.").foregroundStyle(.secondary)
            case .failed:
                Text("Les chiffres Insee sont indisponibles.").foregroundStyle(.secondary)
            }
            Link("Comparateur de territoires de l’Insee", destination: source)
        } header: {
            if case let .loaded(edition) = state {
                Text("Chiffres Insee · \(edition.index.year.formatted(.number.grouping(.never)))")
            } else {
                Text("Chiffres Insee")
            }
        }
        .task(id: commune.code) { state = load() }
    }

    private var code: String {
        guard let number = Int(commune.code) else { return commune.code }
        if (75101...75120).contains(number) { return "75056" }
        if (69381...69389).contains(number) { return "69123" }
        if (13201...13216).contains(number) { return "13055" }
        return commune.code
    }

    private var source: URL {
        OpenData.url(URL(string: "https://www.insee.fr/fr/statistiques/1405599")!,
                     with: ["geo": "COM-\(code)+FE-1+METRO-1"])
    }

    private func load() -> LoadState {
        guard let department = commune.codeDepartement else { return .missing }
        do {
            let index = try resource(Index.self, named: "index")
            guard index.departments.contains(department) else { return .missing }
            let rows = try resource([String: [Double?]].self, named: department)
            guard let row = rows[code] else { return .missing }
            return .loaded(Edition(index: index, values: Dictionary(uniqueKeysWithValues: zip(index.columns, row))))
        } catch {
            return .failed
        }
    }

    private func resource<Value: Decodable>(_ type: Value.Type, named filename: String) throws -> Value {
        guard let url = Bundle.main.url(forResource: filename, withExtension: "json", subdirectory: "insee-data") else {
            throw URLError(.fileDoesNotExist)
        }
        return try JSONDecoder().decode(type, from: Data(contentsOf: url))
    }

    private func display(_ value: Double?, unit: String = "") -> String {
        guard let value else { return "Non communiqué" }
        let number = value.formatted(.number.precision(.fractionLength(0...1)).locale(Locale(identifier: "fr_FR")))
        return unit.isEmpty ? number : "\(number) \(unit)"
    }
}
