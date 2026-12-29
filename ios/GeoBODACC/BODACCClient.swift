import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

struct Commune: Decodable, Identifiable, Hashable, Sendable {
    let code: String
    let nom: String
    let codeDepartement: String?
    let codesPostaux: [String]?

    var id: String { code }
}

struct Notice: Identifiable, Sendable {
    let id: String
    let publicationDate: Date
    let family: String?
    let kind: String?
    let names: [String]
    let url: URL

    var title: String { names.isEmpty ? "Avis \(id)" : names.joined(separator: " · ") }
}

struct NoticePage: Sendable {
    let notices: [Notice]
    let nextOffset: Int?
}

struct BODACCClient: Sendable {
    private static let pageSize = 20
    private static let resultLimit = 10_000

    func communes(matching query: String) async throws -> [Commune] {
        let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let isPostcode = term.range(of: #"^[0-9]{5}$"#, options: .regularExpression) != nil
        var parameters = [
            isPostcode ? "codePostal" : "nom": term,
            "fields": "nom,code,codeDepartement,codesPostaux",
            "limit": "15"
        ]
        if !isPostcode {
            parameters["boost"] = "population"
        }
        let url = URL(string: "https://geo.api.gouv.fr/communes")!
        return try await get([Commune].self, from: url, with: parameters)
    }

    func notices(in commune: Commune, offset: Int = 0, asOf date: Date) async throws -> NoticePage {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(secondsFromGMT: 0)!
        formatter.dateFormat = "yyyy-MM-dd"
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = formatter.timeZone
        let start = calendar.date(byAdding: .year, value: -1, to: date) ?? date

        var areas: [String] = []
        if let department = commune.codeDepartement {
            areas.append("numerodepartement = \(literal(department))")
        }

        let postcodes = (commune.codesPostaux ?? []).filter {
            $0.range(of: #"^[0-9]{5}$"#, options: .regularExpression) != nil
        }
        if !postcodes.isEmpty {
            areas.append("cp IN (\(postcodes.map(literal).joined(separator: ",")))")
        }
        guard !areas.isEmpty else { throw URLError(.cannotParseResponse) }

        let filters = [
            "ville = \(literal(commune.nom))",
            "(\(areas.joined(separator: " OR ")))",
            "dateparution >= date'\(formatter.string(from: start))'",
            "dateparution <= date'\(formatter.string(from: date))'",
            #"search(listepersonnes, "pm")"#
        ]
        let url = URL(string: "https://www.bodacc.fr/api/explore/v2.1/catalog/datasets/annonces-commerciales/records")!
        let response = try await get(NoticeResponse.self, from: url, with: [
            "select": "id,dateparution,familleavis_lib,typeavis_lib,listepersonnes",
            "where": filters.joined(separator: " AND "),
            "order_by": "dateparution desc, id desc",
            "offset": String(offset),
            "limit": String(Self.pageSize)
        ])

        let notices = response.results.compactMap { row -> Notice? in
            guard let date = formatter.date(from: row.dateparution),
                  let url = row.officialURL else { return nil }
            return Notice(id: row.id, publicationDate: date, family: row.familleavis_lib,
                          kind: row.typeavis_lib, names: row.names, url: url)
        }

        let next = offset + response.results.count
        let hasMore = !response.results.isEmpty && next < response.total_count &&
            next + Self.pageSize <= Self.resultLimit
        return NoticePage(notices: notices, nextOffset: hasMore ? next : nil)
    }

    private func get<Value: Decodable>(
        _ type: Value.Type, from url: URL, with parameters: [String: String]
    ) async throws -> Value {
        var components = URLComponents(url: url, resolvingAgainstBaseURL: false)!
        components.queryItems = parameters.sorted { $0.key < $1.key }.map {
            URLQueryItem(name: $0.key, value: $0.value)
        }
        // Both endpoints use form-style query decoding, where a raw + means space.
        components.percentEncodedQuery = components.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")

        var request = URLRequest(url: components.url!, timeoutInterval: 15)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            throw URLError(.badServerResponse)
        }
        return try JSONDecoder().decode(type, from: data)
    }

    private func literal(_ value: String) -> String {
        let escaped = value.replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "\"", with: "\\\"")
        return "\"\(escaped)\""
    }
}

private struct NoticeResponse: Decodable {
    let total_count: Int
    let results: [NoticeRecord]
}

private struct NoticeRecord: Decodable {
    let id: String
    let dateparution: String
    let familleavis_lib: String?
    let typeavis_lib: String?
    let listepersonnes: String?

    var officialURL: URL? {
        guard id.range(of: #"^[A-Z][0-9]{9,15}$"#, options: .regularExpression) != nil else { return nil }
        var components = URLComponents(string: "https://www.bodacc.fr/pages/annonces-commerciales-detail/")!
        components.queryItems = [URLQueryItem(name: "q.id", value: "id:\(id)")]
        return components.url
    }

    var names: [String] {
        guard let listepersonnes,
              let people = try? JSONDecoder().decode(NoticePeople.self, from: Data(listepersonnes.utf8)) else {
            return []
        }
        var seen = Set<String>()
        return people.personne.compactMap { person in
            let company = person.denomination?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let personName = [person.prenom, person.nom].compactMap { $0 }
                .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
                .joined(separator: " ")
            let name = company.isEmpty ? personName : company
            return !name.isEmpty && seen.insert(name).inserted ? name : nil
        }
    }
}

private struct NoticePeople: Decodable {
    struct Person: Decodable {
        let denomination: String?
        let prenom: String?
        let nom: String?
    }

    let personne: [Person]

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        if let entries = try? container.decode([Person].self, forKey: .personne) {
            personne = entries
        } else {
            personne = try container.decodeIfPresent(Person.self, forKey: .personne).map { [$0] } ?? []
        }
    }

    private enum CodingKeys: String, CodingKey { case personne }
}
