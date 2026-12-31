import Foundation
import SwiftUI

struct PermitListView: View {
    let commune: Commune
    @Environment(\.showMapHighlight) private var showMapHighlight
    @State private var records: [Permit] = []
    @State private var kind: Permit.Kind?
    @State private var status: Permit.Status?
    @State private var limit = 30
    @State private var retry = 0
    @State private var loading = true
    @State private var failed = false
    @State private var partial = false
    @State private var editions: [String] = []

    private var filtered: [Permit] {
        records.filter { (kind == nil || $0.kind == kind) && (status == nil || $0.status == status) }
    }

    var body: some View {
        List {
            Section(commune.nom) {
                Picker("Type de dossier", selection: $kind) {
                    Text("Tous les types").tag(nil as Permit.Kind?)
                    ForEach(Permit.Kind.allCases, id: \.self) { Text($0.label).tag(Optional($0)) }
                }
                Picker("État du dossier", selection: $status) {
                    Text("Tous les états").tag(nil as Permit.Status?)
                    ForEach(Permit.Status.allCases, id: \.self) { Text($0.label).tag(Optional($0)) }
                }
            }

            Section("Autorisations · 2 dernières années") {
                if loading {
                    ProgressView("Chargement des dossiers…")
                } else {
                    if failed || partial {
                        Text(failed ? "Les données Sitadel sont indisponibles." : "Une partie des données Sitadel est indisponible.")
                            .foregroundStyle(.secondary)
                        Button("Réessayer") { retry += 1 }
                    }
                    ForEach(filtered.prefix(limit)) { permit in
                        NavigationLink {
                            detail(permit)
                        } label: {
                            VStack(alignment: .leading, spacing: 5) {
                                Text(permit.kind.label).font(.headline)
                                Text(permit.address).font(.subheadline)
                                Text("\(recordDate(permit.authorized)) · \(permit.status?.label ?? "État non renseigné")")
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                    if filtered.count > limit {
                        Button("Afficher plus de dossiers") { limit += 30 }
                    } else if filtered.isEmpty && !failed && !partial {
                        Text("Aucun dossier trouvé.").foregroundStyle(.secondary)
                    }
                }
            }
            if !editions.isEmpty {
                Section("Source") {
                    Text("Sitadel · \(editions.joined(separator: ", "))").foregroundStyle(.secondary)
                }
            }
        }
        .navigationTitle("Urbanisme")
        .navigationBarTitleDisplayMode(.inline)
        .onChange(of: kind) { _, _ in limit = 30 }
        .onChange(of: status) { _, _ in limit = 30 }
        .task(id: retry) {
            loading = true
            do {
                let report = try await Permit.load(for: commune)
                try Task.checkCancellation()
                records = report.records
                editions = report.editions
                partial = report.partial
                failed = false
            } catch {
                if !Task.isCancelled {
                    failed = records.isEmpty
                    partial = !records.isEmpty
                }
            }
            loading = false
        }
    }

    private func detail(_ permit: Permit) -> some View {
        Form {
            Section(permit.kind.label) {
                PermitFacts(permit: permit)
                if let showMapHighlight {
                    MapHighlightButton(addresses: permit.mapAddress.map { [$0] } ?? [],
                                       title: permit.kind.label, layer: .urbanisme, onShow: showMapHighlight)
                }
            }
            Section("Source") {
                ForEach(permit.sources, id: \.self) { source in
                    Link("Dossier Sitadel · \(source.label)", destination: source.url)
                }
            }
        }
        .navigationTitle("Dossier d’urbanisme")
        .navigationBarTitleDisplayMode(.inline)
    }
}

struct PermitFacts: View {
    let permit: Permit

    var body: some View {
        LabeledContent("Numéro", value: permit.number)
        LabeledContent("Adresse", value: permit.address)
        LabeledContent("Autorisation", value: recordDate(permit.authorized))
        if let status = permit.status { LabeledContent("État", value: status.label) }
        if let opened = permit.opened { LabeledContent("Ouverture", value: recordDate(opened)) }
        if let completed = permit.completed { LabeledContent("Achèvement", value: recordDate(completed)) }
        if let homes = permit.homes { LabeledContent("Logements créés", value: homes.formatted()) }
        if let area = permit.area, area > 0 {
            LabeledContent("Superficie du terrain", value: "\(area.formatted()) m²")
        }
        if !permit.parcels.isEmpty {
            LabeledContent("Parcelles cadastrales", value: permit.parcels.joined(separator: " · "))
        }
    }
}

struct Permit: Identifiable {
    enum Kind: String, CaseIterable, Sendable {
        case PC, DP, PA, PD

        var symbol: String {
            switch self {
            case .PC: "house"
            case .DP: "doc.text"
            case .PA: "square.grid.2x2"
            case .PD: "hammer"
            }
        }

        var label: String {
            switch self {
            case .PC: "Permis de construire"
            case .DP: "Déclaration préalable"
            case .PA: "Permis d’aménager"
            case .PD: "Permis de démolir"
            }
        }
    }

    enum Status: Int, CaseIterable {
        case granted = 2, started = 5, finished = 6, cancelled = 4

        var label: String {
            switch self {
            case .granted: "Autorisation accordée"
            case .started: "Chantier déclaré commencé"
            case .finished: "Chantier déclaré terminé"
            case .cancelled: "Autorisation annulée"
            }
        }
    }

    struct SourceLink: Hashable {
        let label: String
        let url: URL
    }

    let number: String
    let kind: Kind
    let status: Status?
    let authorized: String
    let opened: String?
    let completed: String?
    let address: String
    var mapAddress: PublishedAddress?
    let homes: Int?
    let area: Double?
    let parcels: [String]
    var sources: [SourceLink]
    var id: String { "\(kind.rawValue)/\(number.replacingOccurrences(of: " ", with: ""))" }

    private struct Resource {
        let id: String
        let key: String
        let label: String
    }

    private struct Catalogue: Decodable {
        struct File: Decodable {
            struct Edition: Decodable {
                let millesime: String
                let date_diffusion: String?
            }
            let rid: String
            let millesimes: [Edition]
        }
        let datafiles: [File]
    }

    private static let endpoint = URL(string: "https://data.statistiques.developpement-durable.gouv.fr/dido/api/v1/")!
    private static let resources = [
        Resource(id: "8b35affb-55fc-4c1f-915b-7750f974446a", key: "DAU", label: "logements"),
        Resource(id: "f8f0700f-806c-40a7-83b1-f21cf507e7c4", key: "DAU", label: "locaux non résidentiels"),
        Resource(id: "96883f50-538b-41f9-a059-c6eb97e6a23a", key: "PA", label: "aménagement"),
        Resource(id: "1a9a2f0c-56fe-4e69-84a7-fbbda2121f02", key: "PD", label: "démolition")
    ]

    static func load(for commune: Commune) async throws -> (records: [Permit], editions: [String], partial: Bool) {
        let catalogue = try await OpenData.get(Catalogue.self, from: endpoint.appendingPathComponent("datasets/6513f0189d7d312c80ec5b5b"))
        let since = OpenData.since(years: 2)
        var permits: [String: Permit] = [:]
        var editions: Set<String> = []
        var succeeded = 0
        let now = Date()
        let timestamp = ISO8601DateFormatter()
        timestamp.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let timestampWithoutFraction = ISO8601DateFormatter()
        for resource in resources {
            let published = catalogue.datafiles.first(where: { $0.rid == resource.id })?.millesimes.filter { edition in
                guard let date = edition.date_diffusion else { return true }
                let publication = timestamp.date(from: date) ?? timestampWithoutFraction.date(from: date)
                return publication.map { $0 <= now } ?? false
            }
            guard let edition = published?.map(\.millesime).max() else { continue }
            do {
                let rows = try await read(resource, edition: edition, commune: commune, since: since)
                for row in rows {
                    if var existing = permits[row.id] {
                        existing.sources.append(contentsOf: row.sources)
                        existing.mapAddress = existing.mapAddress ?? row.mapAddress
                        permits[row.id] = existing
                    } else {
                        permits[row.id] = row
                    }
                }
                editions.insert(edition)
                succeeded += 1
            } catch {
                try Task.checkCancellation()
                continue
            }
        }
        guard succeeded > 0 else { throw URLError(.badServerResponse) }
        let sorted = permits.values.sorted { ($0.authorized, $0.id) > ($1.authorized, $1.id) }
        return (sorted, editions.sorted(), succeeded < resources.count)
    }

    private static func read(_ resource: Resource, edition: String, commune: Commune, since: String) async throws -> [Permit] {
        let key = resource.key
        let dateKey = "DATE_REELLE_AUTORISATION"
        let numberKey = "NUM_\(key)"
        let statusKey = "ETAT_\(key)"
        let parcelKeys = (1...25).flatMap { ["SEC_CADASTRE\($0)", "NUM_CADASTRE\($0)"] }
        var columns = [numberKey, statusKey, dateKey, "ADR_NUM_TER", "ADR_LIBVOIE_TER",
                       "ADR_LIEUDIT_TER", "ADR_CODPOST_TER", "ADR_LOCALITE_TER", "SUPERFICIE_TERRAIN"] + parcelKeys
        if key == "DAU" { columns.append("TYPE_DAU") }
        if resource.id == resources[0].id { columns.append("NB_LGT_TOT_CREES") }
        if key != "PD" { columns.append(contentsOf: ["DATE_REELLE_DOC", "DATE_REELLE_DAACT"]) }
        let base = endpoint.appendingPathComponent("datafiles/\(resource.id)")
        let criteria = ["millesime": edition, "COMM": "eq:\(commune.code)"]
        var filters = criteria
        filters[dateKey] = "gte:\(since)"
        filters["columns"] = columns.joined(separator: ",")
        let rows = try await OpenData.get([[String: Scalar?]].self, from: base.appendingPathComponent("json"), with: filters)

        return rows.compactMap { row -> Permit? in
            func value(_ key: String) -> String? { row[key].flatMap { $0 }?.text }
            guard let number = value(numberKey),
                  let kind = Kind(rawValue: key == "DAU" ? (value("TYPE_DAU") ?? "") : key),
                  let date = value(dateKey), date.count == 10 else { return nil }
            let street = [value("ADR_NUM_TER"), value("ADR_LIBVOIE_TER") ?? value("ADR_LIEUDIT_TER")]
                .compactMap { $0 }.joined(separator: " ")
            let address = [street, value("ADR_CODPOST_TER") ?? "", commune.nom]
                .filter { !$0.isEmpty }.joined(separator: " ")
            let mapAddress = PublishedAddress(number: value("ADR_NUM_TER"), street: value("ADR_LIBVOIE_TER"),
                                              postcode: value("ADR_CODPOST_TER"),
                                              town: value("ADR_LOCALITE_TER") ?? commune.nom)
            var sourceParams = criteria
            sourceParams[numberKey] = "eq:\(number)"
            if key == "DAU" { sourceParams["TYPE_DAU"] = "eq:\(kind.rawValue)" }
            let source = SourceLink(label: resource.label, url: OpenData.url(base.appendingPathComponent("rows"), with: sourceParams))
            var seen: Set<String> = []
            let parcels = (1...25).compactMap { index -> String? in
                guard let section = value("SEC_CADASTRE\(index)"),
                      let parcel = value("NUM_CADASTRE\(index)") else { return nil }
                let label = "\(section) \(parcel)"
                return seen.insert(label).inserted ? label : nil
            }
            return Permit(number: number, kind: kind, status: value(statusKey).flatMap(Int.init).flatMap(Status.init),
                          authorized: date, opened: value("DATE_REELLE_DOC"), completed: value("DATE_REELLE_DAACT"),
                          address: address, mapAddress: mapAddress, homes: value("NB_LGT_TOT_CREES").flatMap(Int.init),
                          area: value("SUPERFICIE_TERRAIN").flatMap(Double.init), parcels: parcels, sources: [source])
        }
    }

    private struct Scalar: Decodable {
        let text: String?

        init(from decoder: Decoder) throws {
            let value = try decoder.singleValueContainer()
            if let string = try? value.decode(String.self) {
                let trimmed = string.trimmingCharacters(in: .whitespacesAndNewlines)
                text = trimmed.isEmpty ? nil : trimmed
            } else if let integer = try? value.decode(Int.self) {
                text = String(integer)
            } else if let number = try? value.decode(Double.self) {
                text = String(number)
            } else {
                text = nil
            }
        }
    }
}

func recordDate(_ value: String) -> String {
    let day = String(value.prefix(10))
    guard let date = OpenData.dateFormatter().date(from: day) else { return day }
    let formatter = OpenData.dateFormatter()
    formatter.locale = Locale(identifier: "fr_FR")
    formatter.setLocalizedDateFormatFromTemplate("d MMM y")
    return formatter.string(from: date)
}

struct ContractListView: View {
    let commune: Commune
    @State private var kind: Contract.Kind

    init(commune: Commune, kind: Contract.Kind = .tender) {
        self.commune = commune
        _kind = State(initialValue: kind)
    }

    var body: some View {
        List {
            Section(commune.nom) {
                Picker("Type de marché", selection: $kind) {
                    ForEach(Contract.Kind.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                }
                .pickerStyle(.segmented)
            }
            ContractRows(commune: commune, kind: kind).id(kind)
        }
        .navigationTitle("Marchés publics")
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct ContractRows: View {
    let commune: Commune
    let kind: Contract.Kind
    @Environment(\.showMapHighlight) private var showMapHighlight
    @State private var area: Contract.Area?
    @State private var records: [Contract] = []
    @State private var offset: Int? = 0
    @State private var pageRequest = 0
    @State private var loading = true
    @State private var failed = false
    @State private var since = OpenData.since(years: 1)

    var body: some View {
        Section("Travaux publics · 12 derniers mois") {
            ForEach(records) { record in
                NavigationLink {
                    Form {
                        Section {
                            Text(record.title).font(.headline)
                            ContractFacts(record: record, kind: kind)
                            if kind == .tender, let showMapHighlight {
                                MapHighlightButton(addresses: record.executionAddresses, title: record.title,
                                                   layer: .works, onShow: showMapHighlight)
                            }
                        }
                        Section("Source") {
                            Link(kind == .tender ? "Avis officiel BOAMP" : "Données officielles DECP", destination: record.source)
                        }
                    }
                    .navigationTitle("Marché de travaux")
                    .navigationBarTitleDisplayMode(.inline)
                } label: {
                    VStack(alignment: .leading, spacing: 5) {
                        Text(record.title).font(.headline).lineLimit(4)
                        Text(recordDate(record.date)).font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
            if loading {
                ProgressView("Chargement des marchés…")
            } else if failed {
                Text("La source est momentanément indisponible.").foregroundStyle(.secondary)
                Button("Réessayer", action: requestPage)
            } else if let offset, offset > 0 {
                Button(records.isEmpty ? "Poursuivre la recherche" : "Afficher la suite", action: requestPage)
            } else if records.isEmpty {
                Text("Aucun marché trouvé.").foregroundStyle(.secondary)
            }
        }
        .task(id: pageRequest) { await load() }
    }

    private func requestPage() {
        loading = true
        failed = false
        pageRequest += 1
    }

    private func load() async {
        guard var position = offset else { return }
        loading = true
        defer { loading = false }
        do {
            let selected: Contract.Area
            if let area {
                selected = area
            } else {
                selected = try await Contract.area(for: commune, kind: kind)
                area = selected
            }
            for _ in 0..<3 {
                let page = try await Contract.load(kind: kind, area: selected, since: since, offset: position)
                try Task.checkCancellation()
                var seen = Set(records.map(\.id))
                let additions = page.records.filter { seen.insert($0.id).inserted }
                records.append(contentsOf: additions)
                offset = page.next
                guard additions.isEmpty, let next = page.next else { break }
                position = next
            }
        } catch {
            if !Task.isCancelled { failed = true }
        }
    }
}

struct ContractFacts: View {
    let record: Contract
    let kind: Contract.Kind

    var body: some View {
        LabeledContent(kind == .tender ? "Publication" : "Notification", value: recordDate(record.date))
        ForEach(record.facts, id: \.label) { fact in
            LabeledContent(fact.label, value: fact.value)
        }
    }
}

struct Contract: Identifiable {
    enum Kind: String, CaseIterable {
        case tender = "Avis de marché"
        case award = "Attribués"
    }

    struct Area {
        let name: String
        let codes: [String]
        let postcodes: [String]
        let uniquePostcodes: [String]
    }

    struct Fact: Sendable {
        let label: String
        let value: String
    }

    let id: String
    let title: String
    let date: String
    let facts: [Fact]
    let source: URL
    var executionAddresses: [PublishedAddress] = []

    private struct Response<Row: Decodable>: Decodable {
        let total_count: Int
        let results: [Row]
    }

    private struct TenderRow: Decodable {
        let idweb: String
        let objet: String?
        let dateparution: String
        let datelimitereponse: String?
        let nomacheteur: String?
        let donnees: String?
    }

    private struct AwardRow: Decodable {
        let id: String
        let objet: String?
        let acheteur_id: String
        let lieuexecution_code: String?
        let montant: Double?
        let dureemois: Int?
        let datenotification: String
    }

    private static let boamp = URL(string: "https://www.boamp.fr/api/explore/v2.1/catalog/datasets/boamp/records")!
    private static let decp = URL(string: "https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/decp-2022-marches-valides/records")!

    static func area(for commune: Commune, kind: Kind) async throws -> Area {
        let postcodes = commune.codesPostaux ?? []
        let arrondissements = ["75056": 75101..<75121, "69123": 69381..<69390, "13055": 13201..<13217]
        if let range = arrondissements[commune.code] {
            return Area(name: commune.nom, codes: [commune.code] + range.map(String.init),
                        postcodes: postcodes, uniquePostcodes: postcodes)
        }
        var unique: [String] = []
        if kind == .award {
            for postcode in postcodes {
                let matches = try? await BODACCClient().communes(matching: postcode)
                try Task.checkCancellation()
                if let matches, !matches.isEmpty, matches.allSatisfy({ $0.code == commune.code }) {
                    unique.append(postcode)
                }
            }
        }
        return Area(name: commune.nom, codes: [commune.code], postcodes: postcodes, uniquePostcodes: unique)
    }

    static func load(kind: Kind, area: Area, since: String, offset: Int) async throws -> (records: [Contract], next: Int?) {
        let size = kind == .award ? 20 : 40
        var filters = ["limit": String(size), "offset": String(offset)]
        let records: [Contract]
        let count: Int
        let total: Int
        switch kind {
        case .award:
            var clauses = ["(lieuexecution_typecode = \"Code commune\" AND lieuexecution_code IN (\(literals(area.codes))))"]
            if !area.uniquePostcodes.isEmpty {
                clauses.append("(lieuexecution_typecode = \"Code postal\" AND lieuexecution_code IN (\(literals(area.uniquePostcodes))))")
            }
            filters["select"] = "id,objet,acheteur_id,lieuexecution_code,montant,dureemois,datenotification"
            filters["where"] = "(\(clauses.joined(separator: " OR "))) AND startswith(codecpv, \"45\") AND datenotification >= date'\(since)'"
            filters["order_by"] = "datenotification desc, datepublicationdonnees desc, id desc, acheteur_id desc"
            let data = try await OpenData.get(Response<AwardRow>.self, from: decp, with: filters)
            records = data.results.compactMap { award($0, area: area) }
            count = data.results.count
            total = data.total_count
        case .tender:
            filters["select"] = "idweb,objet,dateparution,datelimitereponse,nomacheteur,donnees"
            filters["where"] = "type_marche = \"TRAVAUX\" AND nature = \"APPEL_OFFRE\" AND dateparution >= date'\(since)' AND search(donnees, \(OpenData.literal(normalize(area.name))))"
            filters["order_by"] = "dateparution desc, idweb desc"
            let data = try await OpenData.get(Response<TenderRow>.self, from: boamp, with: filters)
            records = data.results.compactMap { tender($0, area: area) }
            count = data.results.count
            total = data.total_count
        }
        let next = offset + count
        return (records, count > 0 && next < total && next + size <= 10_000 ? next : nil)
    }

    private static func literals(_ values: [String]) -> String {
        values.map(OpenData.literal).joined(separator: ",")
    }

    private static func normalize(_ value: String) -> String {
        value.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "fr_FR"))
            .lowercased()
            .components(separatedBy: CharacterSet.alphanumerics.inverted)
            .filter { !$0.isEmpty }.joined(separator: " ")
    }

    private static func tender(_ row: TenderRow, area: Area) -> Contract? {
        guard let title = row.objet, !title.isEmpty, let raw = row.donnees,
              let data = try? JSONSerialization.jsonObject(with: Data(raw.utf8)) else { return nil }
        let places = executionPlaces(data, area: area)
        guard !places.labels.isEmpty else { return nil }
        let source = OpenData.url(URL(string: "https://www.boamp.fr/pages/avis/")!, with: ["q": "idweb:\(row.idweb)"])
        return Contract(id: row.idweb, title: title, date: row.dateparution,
                        facts: facts([("Acheteur", row.nomacheteur), ("Lieu d’exécution", places.labels.joined(separator: " · ")),
                                      ("Date limite de réponse", row.datelimitereponse.map(recordDate))]),
                        source: source, executionAddresses: places.addresses)
    }

    private static func executionPlaces(_ data: Any, area: Area) -> (labels: [String], addresses: [PublishedAddress]) {
        let town = normalize(area.name)
        var matches: Set<String> = []
        var addresses: Set<PublishedAddress> = []
        var cpvs: Set<String> = []

        func text(_ value: Any?) -> String {
            ((value as? [String: Any])?["#text"] as? String) ?? (value as? String) ?? ""
        }

        func addAddress(street: String, postcode: String, description: String = "") {
            let description = normalize(description)
            let scattered = ["ensemble du territoire", "lieux precis d intervention", "lieux seront precises",
                             "lieux d intervention seront", "plusieurs sites"].contains { description.contains($0) }
            guard !scattered else { return }
            if let address = PublishedAddress.execution(street, postcode: postcode, town: area.name, cityCodes: area.codes) {
                addresses.insert(address)
            }
        }

        func isLocal(name: String, postcode: String) -> Bool {
            let locality = normalize(name).replacingOccurrences(
                of: #" (?:cedex(?: [0-9]+)?|[0-9]{1,2}(?:e|er|eme)?(?: arrondissement)?)$"#,
                with: "", options: .regularExpression
            )
            return locality == town && (postcode.isEmpty || area.postcodes.isEmpty || area.postcodes.contains(postcode))
        }

        func parseLegacyAddress(_ value: Any) {
            if let object = value as? [String: Any] {
                let name = text(object["ville"])
                let postcode = text(object["cp"])
                let road = object["voie"] as? [String: Any] ?? [:]
                guard isLocal(name: name, postcode: postcode) else { return }
                let street = ["num", "typevoie", "nomvoie"].map { text(road[$0]) }
                    .filter { !$0.isEmpty }.joined(separator: " ")
                matches.insert([street, postcode, name].filter { !$0.isEmpty }.joined(separator: " "))
                addAddress(street: street, postcode: postcode)
                return
            }

            let label = text(value).trimmingCharacters(in: .whitespacesAndNewlines)
            let normalized = " \(normalize(label)) "
            let postalTokens = normalized.components(separatedBy: " ").filter {
                $0.count == 5 && $0.allSatisfy(\.isNumber)
            }
            let validPostalCode = postalTokens.isEmpty || area.postcodes.isEmpty ||
                postalTokens.contains(where: area.postcodes.contains)
            let isStreet = ["rue", "avenue", "route", "boulevard", "place", "chemin"].contains { road in
                ["de", "du", "des", "d"].contains { normalized.contains(" \(road) \($0) \(town) ") }
            }
            guard normalized.contains(" \(town) "), !isStreet, validPostalCode else { return }
            matches.insert(label)

            let city = NSRegularExpression.escapedPattern(for: area.name)
            let suffix = #"(?i)[\s,]+(?:à\s+)?\#(city)(?:\s*\([0-9]{2,3}\))?[.\s]*$"#
            guard let cityRange = label.range(of: suffix, options: .regularExpression) else { return }
            var street = String(label[..<cityRange.lowerBound])
            var postcode = ""
            if let suffix = street.range(of: #"[ ,]+[0-9]{5}$"#, options: .regularExpression) {
                postcode = street[suffix].filter(\.isNumber)
                street = String(street[..<suffix.lowerBound])
            }
            addAddress(street: street, postcode: postcode)
        }

        func walk(_ node: Any) {
            if let array = node as? [Any] {
                array.forEach(walk)
            } else if let dictionary = node as? [String: Any] {
                for (key, value) in dictionary {
                    let field = key.lowercased().filter { $0.isASCII && $0.isLetter }
                    let label = text(value)
                    if (field == "classprincipale" || field.hasSuffix("itemclassificationcode")),
                       label.range(of: #"^[0-9]{8}(?:-[0-9])?$"#, options: .regularExpression) != nil {
                        cpvs.insert(label)
                    }
                    if field == "cacrealizedlocation" {
                        for item in (value as? [[String: Any]] ?? [value as? [String: Any] ?? [:]]) {
                            guard let address = item["cac:Address"] as? [String: Any] else { continue }
                            let name = text(address["cbc:CityName"])
                            let postcode = text(address["cbc:PostalZone"])
                            guard isLocal(name: name, postcode: postcode) else { continue }
                            let street = text(address["cbc:StreetName"])
                            let number = text(address["cbc:BuildingNumber"])
                            let fullStreet = [number, street].filter { !$0.isEmpty }.joined(separator: " ")
                            matches.insert([fullStreet, postcode, name].filter { !$0.isEmpty }.joined(separator: " "))
                            addAddress(street: fullStreet, postcode: postcode, description: text(address["cbc:Description"]))
                        }
                    } else if ["lieuexecution", "lieuexecutionprincipal", "lieuprestation"].contains(field) {
                        parseLegacyAddress(value)
                    }
                    walk(value)
                }
            }
        }

        walk(data)
        guard cpvs.isEmpty || cpvs.contains(where: { $0.hasPrefix("45") }) else { return ([], []) }
        return (matches.sorted(), addresses.sorted { $0.key < $1.key })
    }

    private static func award(_ row: AwardRow, area: Area) -> Contract? {
        guard let title = row.objet, !title.isEmpty else { return nil }
        let source = OpenData.url(decp, with: [
            "where": "id = \(OpenData.literal(row.id)) AND acheteur_id = \(OpenData.literal(row.acheteur_id))", "limit": "1"
        ])
        return Contract(id: "\(row.acheteur_id)/\(row.id)", title: title, date: row.datenotification,
                        facts: facts([("Acheteur (SIRET)", row.acheteur_id),
                                      ("Lieu principal d’exécution", [area.name, row.lieuexecution_code].compactMap { $0 }.joined(separator: " · ")),
                                      ("Montant publié", row.montant.map { $0.formatted(.currency(code: "EUR").locale(Locale(identifier: "fr_FR"))) }),
                                      ("Durée déclarée", row.dureemois.map { "\($0) mois" })]), source: source)
    }

    private static func facts(_ values: [(String, String?)]) -> [Fact] {
        values.compactMap { label, value in
            guard let value, !value.isEmpty else { return nil }
            return Fact(label: label, value: value)
        }
    }
}
