import SwiftUI

struct CrimeStatisticsSection: View {
    let commune: Commune

    var body: some View {
        IndicatorSection("Crimes et délits", icon: "shield") {
            try RecordedViolence.report(for: commune)
        } content: { report in
            VStack(alignment: .leading, spacing: 5) {
                Text("Violences physiques hors cadre familial").font(.headline)
                Text("Année \(String(report.year)) · Édition \(report.edition)")
                    .font(.subheadline)
                Text("Victimes enregistrées par la police et la gendarmerie, selon le lieu des faits.")
                    .font(.caption).foregroundStyle(.secondary)
            }
            latest(commune.nom, observation: report.commune[String(report.year)])
            if let department = report.departmentName {
                latest(department, observation: report.department[String(report.year)])
            }
            if report.years.contains(where: {
                report.commune[String($0)]?.rate != nil || report.department[String($0)]?.rate != nil
            }) {
                history(report)
            }
        } source: {
            Link("SSMSI · Ministère de l’Intérieur", destination: RecordedViolence.source)
        }
    }

    private func latest(_ place: String, observation: RecordedViolence.Observation?) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(place).font(.headline)
            if let count = observation?.count {
                let formatted = count.formatted(.number.locale(Locale(identifier: "fr_FR")))
                Text(count <= 1 ? "\(formatted) victime enregistrée" : "\(formatted) victimes enregistrées")
                    .font(.subheadline)
            } else {
                Text("Nombre de victimes non communiqué").font(.subheadline).foregroundStyle(.secondary)
            }
            if let rate = observation?.rate {
                Text("\(formattedRate(rate)) pour 1 000 habitants").font(.subheadline)
            } else {
                Text("Taux non communiqué").font(.footnote).foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 3)
    }

    private func history(_ report: RecordedViolence.Report) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Taux annuels pour 1 000 habitants").font(.subheadline.weight(.semibold))
            Grid(alignment: .leading, horizontalSpacing: 12, verticalSpacing: 8) {
                GridRow {
                    Text("Année")
                    Text("Commune")
                    if report.departmentName != nil { Text("Département") }
                }
                .fontWeight(.semibold)
                ForEach(report.years, id: \.self) { year in
                    GridRow {
                        Text(String(year)).monospacedDigit()
                        historyRate(report.commune[String(year)]?.rate)
                        if report.departmentName != nil {
                            historyRate(report.department[String(year)]?.rate)
                        }
                    }
                }
            }
            .font(.footnote)
        }
        .padding(.vertical, 3)
    }

    private func historyRate(_ value: Double?) -> some View {
        Text(value.map(formattedRate) ?? "Non communiqué")
            .monospacedDigit()
            .foregroundStyle(value == nil ? .secondary : .primary)
    }

    private func formattedRate(_ value: Double) -> String {
        value.formatted(.number.precision(.fractionLength(0...1)).locale(Locale(identifier: "fr_FR")))
    }
}

private enum RecordedViolence {
    static let source = URL(string: "https://www.data.gouv.fr/datasets/bases-statistiques-communale-departementale-et-regionale-de-la-delinquance-enregistree-par-la-police-et-la-gendarmerie-nationales")!

    struct Observation: Decodable {
        let count: Int?
        let rate: Double?

        init(from decoder: Decoder) throws {
            var values = try decoder.unkeyedContainer()
            count = try values.decodeIfPresent(Int.self)
            rate = try values.decodeIfPresent(Double.self)
        }
    }

    struct Report {
        let year: Int
        let edition: String
        let departmentName: String?
        let commune: [String: Observation]
        let department: [String: Observation]

        var years: [Int] { Array(stride(from: year, through: year - 4, by: -1)) }
    }

    private struct DepartmentSnapshot: Decodable {
        struct Feature: Decodable {
            struct Properties: Decodable {
                let code: String
                let nom: String
            }
            let properties: Properties
        }

        let year: Int
        let edition: String
        let features: [Feature]
        let values: [String: [String: Observation]]
    }

    static func report(for commune: Commune) throws -> Report {
        let snapshot = try read(DepartmentSnapshot.self, name: "departements")
        let prefixLength = commune.code.hasPrefix("97") || commune.code.hasPrefix("98") ? 3 : 2
        let fallback = String(commune.code.prefix(prefixLength))
        let code = [commune.codeDepartement, fallback].compactMap { $0 }
            .first { snapshot.values[$0] != nil }
        guard let code else {
            return Report(year: snapshot.year, edition: snapshot.edition, departmentName: nil,
                          commune: [:], department: [:])
        }

        let local = try read([String: [String: Observation]].self, name: "communes-\(code)")
        let name = snapshot.features.first { $0.properties.code == code }?.properties.nom ?? "Département \(code)"
        return Report(year: snapshot.year, edition: snapshot.edition, departmentName: name,
                      commune: local[commune.code] ?? [:], department: snapshot.values[code] ?? [:])
    }

    private static func read<Value: Decodable>(_ type: Value.Type, name: String) throws -> Value {
        guard let url = Bundle.main.url(forResource: name, withExtension: "json", subdirectory: "violences-data") else {
            throw URLError(.fileDoesNotExist)
        }
        return try JSONDecoder().decode(type, from: Data(contentsOf: url))
    }
}
