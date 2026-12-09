// The shell: sign-in, and the places (Ramble, Mind, Settings, and Ask where iOS puts search).
import SwiftUI

@main
struct MordantApp: App {
    @State private var store = Store()

    var body: some Scene {
        WindowGroup {
            Group {
                if store.signedIn { Places() } else { SignInView() }
            }
            .environment(store)
        }
    }
}

struct Places: View {
    @Environment(Store.self) private var store

    var body: some View {
        Group {
            if let who = store.who {
                TabView {
                    Tab("Ramble", systemImage: "pencil.line") { RambleView(who: who) }
                    Tab("Mind", systemImage: "list.bullet") { MindView(who: who) }
                    Tab("Settings", systemImage: "gearshape") { SettingsView(who: who) }
                    Tab(role: .search) { AskView(who: who) }
                }
            } else if let error = store.loadError {
                VStack(alignment: .leading, spacing: 12) {
                    ErrorText(error)
                    Button("Try again") { Task { await store.loadWho() } }
                    Button("Sign out") { store.signOut() }
                }
                .padding()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Color.paper)
            } else {
                Color.paper.ignoresSafeArea()
            }
        }
        .task { await store.loadWho() }
    }
}

struct SignInView: View {
    @Environment(Store.self) private var store
    @State private var creating = false
    @State private var server = ""
    @State private var name = ""
    @State private var email = ""
    @State private var password = ""
    @State private var error: String?
    @State private var busy = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Server address", text: $server, prompt: Text("mordant.example.com"))
                        .textContentType(.URL)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    if creating { TextField("Your name", text: $name).textContentType(.name) }
                    TextField("Email", text: $email)
                        .textContentType(.username)
                        .keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    SecureField(creating ? "Password (12 or more characters)" : "Password", text: $password)
                        .textContentType(creating ? .newPassword : .password)
                } footer: {
                    ErrorText(error)
                }
                Section {
                    Button(creating ? "Create account" : "Sign in", action: submit)
                        .mainButton()
                        .disabled(busy || email.isEmpty || password.isEmpty || (creating && name.isEmpty))
                    Button(creating ? "Have an account? Sign in" : "New here? Create an account") {
                        creating.toggle()
                        error = nil
                    }
                }
                .listRowBackground(Color.paper)
            }
            .scrollContentBackground(.hidden)
            .background(Color.paper)
            .navigationTitle(creating ? "Create your account" : "Sign in")
            .onAppear { server = store.server?.absoluteString ?? "" }
        }
    }

    private func submit() {
        guard let address = serverAddress(server) else {
            error = "Give the server's https address. Plain http works only for a server on this device."
            return
        }
        busy = true
        error = nil
        Task {
            defer { busy = false }
            do {
                let api = API(base: address)
                let trimmed = email.trimmingCharacters(in: .whitespaces)
                let token = creating
                    ? try await api.signup(name: name.trimmingCharacters(in: .whitespaces), email: trimmed, password: password)
                    : try await api.login(email: trimmed, password: password)
                store.signedIn(server: address, token: token)
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}
