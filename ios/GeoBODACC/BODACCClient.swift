import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

struct Commune: Codable, Identifiable, Hashable, Sendable {
    let code: String
    let nom: String
    let codeDepartement: String?
    let codesPostaux: [String]?
    let centre: CommuneCentre?

    var id: String { code }
}

struct CommuneCentre: Codable, Hashable, Sendable {
    let coordinates: [Double]
}

struct AddressResult: Decodable, Identifiable, Sendable {
    struct Properties: Decodable, Sendable {
        let id: String
        let label: String
        let citycode: String
    }

    let properties: Properties
    var id: String { properties.id }
}

private struct AddressResponse: Decodable {
    let features: [AddressResult]
}

struct CompanySearch: Hashable, Sendable {
    let value: String
    let siren: String?

    init?(_ term: String) {
        let digits = term.filter { !" .-".contains($0) }
        if digits.range(of: #"^[0-9]{9}$"#, options: .regularExpression) != nil, digits != "000000000" {
            value = digits
            siren = digits
        } else {
            let words = Self.words(term)
            guard words.count >= 2, !digits.allSatisfy(\.isNumber) else { return nil }
            value = words
            siren = nil
        }
    }

    func matches(_ person: NoticePeople.Person) -> Bool {
        if let siren {
            return person.numeroImmatriculation?.numeroIdentification?.filter { !$0.isWhitespace } == siren
        }
        return Self.words(person.name).range(of: value, options: [.caseInsensitive, .diacriticInsensitive]) != nil
    }

    private static func words(_ input: String) -> String {
        input.components(separatedBy: CharacterSet.alphanumerics.inverted)
            .filter { !$0.isEmpty }.joined(separator: " ")
    }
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
    private let communeURL = URL(string: "https://geo.api.gouv.fr/communes")!
    private let communeFields = "nom,code,codeDepartement,codesPostaux,centre"

    func communes(matching query: String) async throws -> [Commune] {
        let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let isPostcode = term.range(of: #"^[0-9]{5}$"#, options: .regularExpression) != nil
        var parameters = [
            isPostcode ? "codePostal" : "nom": term,
            "fields": communeFields,
            "limit": "15"
        ]
        if !isPostcode {
            parameters["boost"] = "population"
        }
        return try await OpenData.get([Commune].self, from: communeURL, with: parameters)
    }

    func commune(latitude: Double, longitude: Double) async throws -> Commune? {
        let communes = try await OpenData.get([Commune].self, from: communeURL, with: [
            "lat": String(latitude), "lon": String(longitude), "fields": communeFields
        ])
        return communes.first
    }

    func commune(code: String) async throws -> Commune {
        try await OpenData.get(Commune.self, from: communeURL.appendingPathComponent(code),
                               with: ["fields": communeFields])
    }

    func addresses(matching term: String) async throws -> [AddressResult] {
        let url = URL(string: "https://data.geopf.fr/geocodage/search")!
        let result = try await OpenData.get(AddressResponse.self, from: url, with: ["q": term, "limit": "10"])
        return result.features
    }

    func notices(in commune: Commune?, search: CompanySearch? = nil, offset: Int = 0,
                 asOf date: Date) async throws -> NoticePage {
        let formatter = OpenData.dateFormatter()
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = formatter.timeZone
        let start = calendar.date(byAdding: .year, value: search == nil ? -1 : -2, to: date) ?? date

        var filters = [
            "dateparution >= date'\(formatter.string(from: start))'",
            "dateparution <= date'\(formatter.string(from: date))'"
        ]
        if let commune {
            var areas: [String] = []
            if let department = commune.codeDepartement {
                areas.append("numerodepartement = \(OpenData.literal(department))")
            }
            let postcodes = (commune.codesPostaux ?? []).filter {
                $0.range(of: #"^[0-9]{5}$"#, options: .regularExpression) != nil
            }
            if !postcodes.isEmpty {
                areas.append("cp IN (\(postcodes.map(OpenData.literal).joined(separator: ",")))")
            }
            guard !areas.isEmpty else { throw URLError(.cannotParseResponse) }
            filters.append("ville = \(OpenData.literal(commune.nom)) AND (\(areas.joined(separator: " OR ")))")
        }
        let baseColumns = "id,dateparution,familleavis_lib,typeavis_lib,listepersonnes"
        if let search {
            if let siren = search.siren {
                filters.append("registre = \(OpenData.literal(siren))")
            } else {
                filters.append("search(commercant, \(OpenData.literal(search.value)))")
            }
        } else {
            filters.append(#"search(listepersonnes, "pm")"#)
        }
        let url = URL(string: "https://www.bodacc.fr/api/explore/v2.1/catalog/datasets/annonces-commerciales/records")!
        let response = try await OpenData.get(NoticeResponse.self, from: url, with: [
            "select": search == nil ? baseColumns : baseColumns + ",listeprecedentexploitant,listeprecedentproprietaire",
            "where": filters.joined(separator: " AND "),
            "order_by": "dateparution desc, id desc",
            "offset": String(offset),
            "limit": String(Self.pageSize)
        ])

        let notices = response.results.compactMap { row -> Notice? in
            guard let date = formatter.date(from: row.dateparution),
                  let url = row.officialURL else { return nil }
            let names = row.names(matching: search)
            if search != nil && names.isEmpty { return nil }
            return Notice(id: row.id, publicationDate: date, family: row.familleavis_lib,
                          kind: row.typeavis_lib, names: names, url: url)
        }

        let next = offset + response.results.count
        let hasMore = !response.results.isEmpty && next < response.total_count &&
            next + Self.pageSize <= Self.resultLimit
        return NoticePage(notices: notices, nextOffset: hasMore ? next : nil)
    }

}

enum OpenData {
    static func dateFormatter() -> DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(secondsFromGMT: 0)!
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter
    }

    static func since(years: Int) -> String {
        let formatter = dateFormatter()
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = formatter.timeZone
        let date = Date()
        return formatter.string(from: calendar.date(byAdding: .year, value: -years, to: date) ?? date)
    }

    static func url(_ base: URL, with parameters: [String: String]) -> URL {
        var components = URLComponents(url: base, resolvingAgainstBaseURL: false)!
        components.queryItems = parameters.sorted { $0.key < $1.key }.map {
            URLQueryItem(name: $0.key, value: $0.value)
        }
        // These endpoints use form-style query decoding, where a raw + means space.
        components.percentEncodedQuery = components.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        return components.url!
    }

    static func get<Value: Decodable>(
        _ type: Value.Type, from base: URL, with parameters: [String: String] = [:]
    ) async throws -> Value {
        var request = URLRequest(url: parameters.isEmpty ? base : url(base, with: parameters), timeoutInterval: 20)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            throw URLError(.badServerResponse)
        }
        return try JSONDecoder().decode(type, from: data)
    }

    static func literal(_ value: String) -> String {
        let data = try! JSONEncoder().encode(value)
        return String(decoding: data, as: UTF8.self)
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
    let listeprecedentexploitant: String?
    let listeprecedentproprietaire: String?

    var officialURL: URL? {
        guard id.range(of: #"^[A-Z][0-9]{9,15}$"#, options: .regularExpression) != nil else { return nil }
        var components = URLComponents(string: "https://www.bodacc.fr/pages/annonces-commerciales-detail/")!
        components.queryItems = [URLQueryItem(name: "q.id", value: "id:\(id)")]
        return components.url
    }

    func names(matching search: CompanySearch?) -> [String] {
        var data = [listepersonnes]
        if search != nil {
            data.append(contentsOf: [listeprecedentexploitant, listeprecedentproprietaire])
        }
        let people = data.compactMap { $0 }.flatMap { raw in
            (try? JSONDecoder().decode(NoticePeople.self, from: Data(raw.utf8)))?.personne ?? []
        }
        var seen = Set<String>()
        return people.filter { search?.matches($0) ?? true }.map(\.name)
            .filter { !$0.isEmpty && seen.insert($0).inserted }
    }
}

struct NoticePeople: Decodable {
    struct Person: Decodable {
        struct Registration: Decodable {
            let numeroIdentification: String?
        }
        let denomination: String?
        let prenom: String?
        let nom: String?
        let numeroImmatriculation: Registration?

        var name: String {
            let company = denomination?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            return company.isEmpty ? [prenom, nom].compactMap { $0 }
                .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                .filter { !$0.isEmpty }.joined(separator: " ") : company
        }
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
