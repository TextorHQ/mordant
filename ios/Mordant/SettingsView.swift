// Settings: who is signed in, and everything the account holds: people and agents, channels, grants and the recall log.
// This screen shows; it does not change. Adding people, channels and grants is done in the web app.
import SwiftUI

struct SettingsView: View {
    @Environment(Store.self) private var store
    let who: Who

    @State private var grants: [Grant] = []
    @State private var recalls: [Decision] = []
    @State private var error: String?

    private var admin: Bool { who.me.role != "member" }

    var body: some View {
        NavigationStack {
            List {
                Section("Account") {
                    row(who.me.displayName, "Signed in as \(who.me.role)")
                    row(store.server?.absoluteString ?? "", "Server")
                    Button("Sign out") {
                        Task {
                            await store.attempt { try await $0.logout() }
                            store.signOut()
                        }
                    }
                }
                .threadRow()

                Section {
                    ForEach(who.people) { p in row(p.displayName + (p.id == who.me.id ? " (you)" : ""), p.kind) }
                } header: {
                    Text("People and agents")
                } footer: {
                    Text("People are who your agents talk with. Each agent has its own identity and its own grant.")
                }
                .threadRow()

                Section {
                    ForEach(who.channels) { c in
                        row(c.name, "\(c.kind.replacingOccurrences(of: "_", with: " ")) · \(c.memberIds.map(who.name).joined(separator: ", "))")
                    }
                } header: {
                    Text("Channels")
                } footer: {
                    Text("A channel is where an agent talks. A memory recorded there is only recalled where everyone present was also there.")
                }
                .threadRow()

                if admin {
                    Section {
                        ErrorText(error)
                        if grants.isEmpty { Muted("No agent has a grant yet.") }
                        ForEach(grants) { g in
                            let used = g.revokedAt != nil ? "revoked" : g.lastUsedAt.map { "last used \($0.whenWords)" } ?? "never used"
                            row(who.name(g.agentId), "\(g.details.actions.joined(separator: ", ")) · \(g.details.kinds.joined(separator: ", ")) · up to \(g.details.maxClassification) · \(used)")
                        }
                    } header: {
                        Text("Agent grants")
                    } footer: {
                        Text("A grant lets one agent act for you.")
                    }
                    .threadRow()

                    Section {
                        if recalls.isEmpty { Muted("Nothing has been recalled yet.") }
                        ForEach(recalls) { d in
                            row((d.query ?? "").isEmpty ? "No question" : d.query ?? "",
                                "\(d.at.whenWords) · \(d.actorId.map(who.name) ?? "unknown") · seen by \(d.viewerIds.map(who.nameOrYou).joined(separator: ", ")) · \(d.admittedIds.count) admitted")
                        }
                    } header: {
                        Text("Recent recalls")
                    } footer: {
                        Text("Every recall is logged with who would see the answer and how much was admitted.")
                    }
                    .threadRow()
                } else {
                    Muted("Only the account's owner and admins can see grants and the recall log.").threadRow()
                }

                Muted("To add people, channels and grants, use the web app at \(store.server?.absoluteString ?? "your server").").threadRow()
            }
            .onPaper()
            .navigationTitle("Settings")
            .task { await load() }
        }
    }

    private func row(_ title: String, _ under: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title).font(.body)
            Text(under).font(.caption).foregroundStyle(Color.muted)
        }
        .padding(.vertical, 4)
    }

    private func load() async {
        guard admin else { return }
        error = await store.attempt { api in
            async let g = api.grants(), r = api.decisions()
            (grants, recalls) = try await (g, r)
        }
    }
}
