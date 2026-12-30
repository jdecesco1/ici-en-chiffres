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

    var parentCommuneCode: String {
        guard let number = Int(code) else { return code }
        if (75101...75120).contains(number) { return "75056" }
        if (69381...69389).contains(number) { return "69123" }
        if (13201...13216).contains(number) { return "13055" }
        return code
    }
}

struct CommuneCentre: Codable, Hashable, Sendable {
    let coordinates: [Double]
}

struct AddressResult: Decodable, Identifiable, Sendable {
    struct Properties: Decodable, Sendable {
        let id: String
        let label: String
        let citycode: String
        let name: String?
        let street: String?
        let city: String?
        let oldcity: String?
        let district: String?
        let housenumber: String?
        let postcode: String?
        let score: Double?
        let type: String?
    }

    let properties: Properties
    let geometry: CommuneCentre?
    var id: String { properties.id }
}

private struct AddressResponse: Decodable {
    let features: [AddressResult]
}

struct PublishedAddress: Hashable, Sendable {
    let number: String?
    let street: String
    let postcode: String?
    let town: String
    private let cityCodes: [String]

    init?(number: String?, street: String?, postcode: String?, town: String?) {
        guard let number = Self.cleaned(number), number.rangeOfCharacter(from: .decimalDigits) != nil,
              let street = Self.cleaned(street), let postcode = Self.validPostcode(postcode),
              let town = Self.cleaned(town) else { return nil }
        self.init(number: number, street: street, postcode: postcode, town: town, cityCodes: [])
    }

    private init(number: String?, street: String, postcode: String?, town: String, cityCodes: [String]) {
        self.number = number
        self.street = street
        self.postcode = postcode
        self.town = town
        self.cityCodes = cityCodes
    }

    static func execution(_ raw: String, postcode: String?, town: String, cityCodes: [String]) -> PublishedAddress? {
        guard let raw = cleaned(raw), !cityCodes.isEmpty else { return nil }
        let rename = raw.range(of: #"(?i)devenu(?:e)?\s+|destinée?\s+à\s+devenir\s+"#, options: .regularExpression)
        var street = rename.map { String(raw[$0.upperBound...]) } ?? raw
        var number: String?
        if let range = street.range(of: #"(?i)^[0-9]+(?:\s*[/–-]\s*[0-9]+|\s*(?:bis|ter|quater)\b|[a-z]\b)?\s+"#,
                                    options: .regularExpression) {
            let leading = street[range].trimmingCharacters(in: .whitespacesAndNewlines)
            if leading.rangeOfCharacter(from: CharacterSet(charactersIn: "/–-")) == nil { number = leading }
            street = String(street[range.upperBound...])
        }

        guard let street = cleaned(street) else { return nil }
        let streetParts = streetWords(street)
        guard streetParts.count >= 2, let kind = streetParts.first,
              streetKinds.contains(kind) else { return nil }
        return PublishedAddress(number: number, street: street, postcode: validPostcode(postcode),
                                town: town, cityCodes: cityCodes)
    }

    var label: String {
        [[number, street].compactMap { $0 }.joined(separator: " "),
         [postcode, town].compactMap { $0 }.joined(separator: " ")].joined(separator: ", ")
    }

    var key: String { [number ?? "", street, postcode ?? "", townKey(town)].map(Self.normalize).joined(separator: "|") }
    var geocoderType: String { number == nil ? "street" : "housenumber" }
    var isStreetLevel: Bool { number == nil }

    func matches(_ candidate: AddressResult.Properties) -> Bool {
        guard candidate.type == geocoderType, (candidate.score ?? 0) >= 0.72,
              postcode == nil || candidate.postcode == postcode else { return false }
        if let number {
            guard let houseNumber = candidate.housenumber, Self.normalize(houseNumber) == Self.normalize(number) else {
                return false
            }
        }
        if !cityCodes.isEmpty {
            guard cityCodes.contains(candidate.citycode), let name = candidate.street ?? candidate.name else { return false }
            return Self.sameStreet(street, name)
        }
        let expected = townKey(town)
        return [candidate.city, candidate.oldcity, candidate.district].compactMap { $0 }
            .contains { townKey($0) == expected }
    }

    private static let streetKinds: Set<String> = [
        "rue", "avenue", "boulevard", "place", "cours", "quai", "route", "chemin", "allee", "impasse",
        "passage", "square", "rond", "ruelle", "sentier", "traverse", "promenade", "parvis", "voie"
    ]

    private static func streetWords(_ value: String) -> [String] {
        let value = value.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "fr_FR"))
        var words = value.components(separatedBy: CharacterSet.alphanumerics.inverted).filter { !$0.isEmpty }
        let variants = ["r": "rue", "av": "avenue", "bd": "boulevard", "bld": "boulevard",
                        "pl": "place", "rte": "route", "ch": "chemin", "all": "allee", "imp": "impasse"]
        if let first = words.first, let expanded = variants[first] { words[0] = expanded }
        return words
    }

    private static func sameStreet(_ published: String, _ indexed: String) -> Bool {
        let provided = streetWords(published)
        let official = streetWords(indexed)
        if provided == official { return true }
        // Accept an omitted given name, while keeping the street type and surname.
        guard provided.first == official.first, provided.last == official.last,
              official.count == provided.count + 1 else { return false }
        for index in official.indices.dropFirst().dropLast() {
            var shortened = official
            shortened.remove(at: index)
            if shortened == provided { return true }
        }
        return false
    }

    private func townKey(_ value: String) -> String {
        Self.normalize(value.replacingOccurrences(of: #"(?i)\bcedex\b.*$"#, with: "", options: .regularExpression)
            .replacingOccurrences(of: #"(?i)^(Paris|Lyon|Marseille)\s+\d{1,2}(?:e|ème|eme|er)?\b.*$"#,
                                  with: "$1", options: .regularExpression))
    }

    private static func validPostcode(_ value: String?) -> String? {
        guard let value = cleaned(value), value.range(of: #"^[0-9]{5}$"#, options: .regularExpression) != nil else {
            return nil
        }
        return value
    }

    private static func cleaned(_ value: String?) -> String? {
        let cleaned = value?.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ") ?? ""
        return cleaned.isEmpty ? nil : cleaned
    }

    private static func normalize(_ input: String) -> String {
        input.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "fr_FR"))
            .filter { $0.isLetter || $0.isNumber }
    }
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
    enum Category: String, Sendable {
        case creation, immatriculation, modification, radiation, vente, collective, conciliation, dpc, other

        var symbol: String {
            switch self {
            case .creation: "plus"
            case .immatriculation: "building.2"
            case .modification: "pencil"
            case .radiation: "minus.circle"
            case .vente: "arrow.left.arrow.right"
            case .collective: "exclamationmark.triangle"
            case .conciliation: "person.2"
            case .dpc: "chart.bar"
            case .other: "doc.text"
            }
        }
    }

    struct Details: Sendable {
        let offices: [String]
        let activities: [String]
        let judgment: String?
        let judgmentDate: String?
        let comments: [String]
    }

    let id: String
    let publicationDate: Date
    let category: Category
    let family: String?
    let kind: String?
    let names: [String]
    let mapAddresses: [PublishedAddress]
    let details: Details?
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
        try await geocode(["q": term, "limit": "10"])
    }

    func coordinate(for address: PublishedAddress) async throws -> CommuneCentre? {
        var parameters = ["q": address.label, "limit": "3", "type": address.geocoderType]
        parameters["postcode"] = address.postcode
        let matches = try await geocode(parameters)
        return matches.first(where: { address.matches($0.properties) })?.geometry
    }

    private func geocode(_ parameters: [String: String]) async throws -> [AddressResult] {
        let url = URL(string: "https://data.geopf.fr/geocodage/search")!
        return try await OpenData.get(AddressResponse.self, from: url, with: parameters).features
    }

    func notices(in commune: Commune?, search: CompanySearch? = nil, offset: Int = 0,
                 asOf date: Date, includeDetails: Bool = false) async throws -> NoticePage {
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
        var columns = "id,dateparution,familleavis,familleavis_lib,typeavis_lib,listepersonnes"
        if includeDetails {
            columns += ",listeetablissements,acte,jugement,modificationsgenerales,divers"
        }
        if let search {
            columns += ",listeprecedentexploitant,listeprecedentproprietaire"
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
            "select": columns,
            "where": filters.joined(separator: " AND "),
            "order_by": "dateparution desc, id desc",
            "offset": String(offset),
            "limit": String(Self.pageSize)
        ])

        let notices = response.results.compactMap { row -> Notice? in
            guard let date = formatter.date(from: row.dateparution),
                  let url = row.officialURL else { return nil }
            let people = row.people(matching: search)
            var seen: Set<String> = []
            let names = people.map(\.name).filter { !$0.isEmpty && seen.insert($0).inserted }
            if search != nil && names.isEmpty { return nil }
            let category = Notice.Category(rawValue: row.familleavis ?? "") ?? .other
            return Notice(id: row.id, publicationDate: date, category: category, family: row.familleavis_lib,
                          kind: row.typeavis_lib, names: names, mapAddresses: people.compactMap { $0.office?.address },
                          details: includeDetails ? row.details(people: people) : nil, url: url)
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
    let familleavis: String?
    let familleavis_lib: String?
    let typeavis_lib: String?
    let listepersonnes: String?
    let listeprecedentexploitant: String?
    let listeprecedentproprietaire: String?
    let listeetablissements: String?
    let acte: String?
    let jugement: String?
    let modificationsgenerales: String?
    let divers: String?

    var officialURL: URL? {
        guard id.range(of: #"^[A-Z][0-9]{9,15}$"#, options: .regularExpression) != nil else { return nil }
        var components = URLComponents(string: "https://www.bodacc.fr/pages/annonces-commerciales-detail/")!
        components.queryItems = [URLQueryItem(name: "q.id", value: "id:\(id)")]
        return components.url
    }

    func details(people: [NoticePeople.Person]) -> Notice.Details {
        func object(_ raw: String?) -> [String: Any] {
            guard let raw else { return [:] }
            return (try? JSONSerialization.jsonObject(with: Data(raw.utf8))) as? [String: Any] ?? [:]
        }

        func unique(_ values: [String?]) -> [String] {
            var seen: Set<String> = []
            return values.compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
                .filter { !$0.isEmpty && seen.insert($0).inserted }
        }

        let offices = unique(people.map { $0.office?.label })
        let establishments = object(listeetablissements)["etablissement"]
        let sites = (establishments as? [[String: Any]]) ?? (establishments as? [String: Any]).map { [$0] } ?? []
        let activities = unique(people.map(\.activity) + sites.map { $0["activite"] as? String })
        let judgment = object(jugement)
        let action = object(acte)
        let sale = action["vente"] as? [String: Any]
        let comments = unique([
            action["descriptif"] as? String, sale?["opposition"] as? String,
            object(modificationsgenerales)["descriptif"] as? String,
            object(divers)["descriptif"] as? String, judgment["complementJugement"] as? String
        ])
        return Notice.Details(offices: offices, activities: activities,
                              judgment: (judgment["nature"] as? String) ?? (judgment["famille"] as? String),
                              judgmentDate: judgment["date"] as? String, comments: comments)
    }

    func people(matching search: CompanySearch?) -> [NoticePeople.Person] {
        var data = [listepersonnes]
        if search != nil {
            data.append(contentsOf: [listeprecedentexploitant, listeprecedentproprietaire])
        }
        let people = data.compactMap { $0 }.flatMap { raw in
            (try? JSONDecoder().decode(NoticePeople.self, from: Data(raw.utf8)))?.personne ?? []
        }
        return people.filter { search?.matches($0) ?? true }
    }
}

struct NoticePeople: Decodable {
    struct Person: Decodable {
        struct Registration: Decodable {
            let numeroIdentification: String?
        }
        struct Office: Decodable {
            let numeroVoie: String?
            let typeVoie: String?
            let nomVoie: String?
            let codePostal: String?
            let ville: String?
            let complGeographique: String?

            var label: String {
                [numeroVoie, typeVoie, nomVoie, complGeographique, codePostal, ville]
                    .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
                    .filter { !$0.isEmpty }.joined(separator: " ")
            }

            var address: PublishedAddress? {
                guard let nomVoie, !nomVoie.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
                let street = [typeVoie, nomVoie].compactMap { $0 }.joined(separator: " ")
                return PublishedAddress(number: numeroVoie, street: street, postcode: codePostal, town: ville)
            }
        }

        let denomination: String?
        let prenom: String?
        let nom: String?
        let numeroImmatriculation: Registration?
        let activity: String?
        let office: Office?

        private enum CodingKeys: String, CodingKey {
            case denomination, prenom, nom, numeroImmatriculation
            case activity = "activite"
            case office = "adresseSiegeSocial"
        }

        init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            denomination = try container.decodeIfPresent(String.self, forKey: .denomination)
            prenom = try container.decodeIfPresent(String.self, forKey: .prenom)
            nom = try container.decodeIfPresent(String.self, forKey: .nom)
            numeroImmatriculation = try container.decodeIfPresent(Registration.self, forKey: .numeroImmatriculation)
            activity = try? container.decodeIfPresent(String.self, forKey: .activity)
            office = try? container.decodeIfPresent(Office.self, forKey: .office)
        }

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
