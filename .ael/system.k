import ael
import ael.impl
import ael.ref

# Sources: AGENTS.md, CONTRIBUTING.md (Rules for changes), docs/architecture.md, docs/local.md, ROADMAP.md.

# ---------------------------------------------------------------- components

ael.Component("domain") {
    title = "Domain"
    statement = "Shared memory kinds, grant shapes and the error types every layer throws, NotFound among them."
}

ael.Component("config") {
    title = "Config"
    statement = "Reads the environment into one typed configuration, and names the version."
}

ael.Component("db") {
    title = "Database"
    statement = "Embedded Postgres (PGlite), the transaction queue, and the schema migrations run in file-name order."
    preserves = [ref.invariant("migrations_append_only")]
}

ael.Component("core") {
    title = "Core services"
    statement = "Decides who sees what and records every change: memories, accounts and the ledger."
    forbids = [
        ael.Forbid(ref.component("http")) {
            reason = "Viewers, grants and channels come from the database on the server, never from a request (AGENTS.md). Core code must not reach into the transport."
        }
        ael.Forbid(ref.component("local")) {
            reason = "The local command is a client of the server (docs/architecture.md). Core services never call up into it."
        }
        ael.Forbid(ref.component("server")) {
            reason = "The process entrypoint composes the services; services never depend on it."
        }
    ]
}

ael.Component("memories") {
    parent = ref.component("core")
    title = "Memories"
    statement = "Stores, recalls, primes and consolidates memories. Every read by an agent passes the recall check in Memories.admitted()."
    uses = [
        ael.Use(ref.component("db")) { purpose = "Runs the recall check and every write as SQL inside one transaction." }
        ael.Use(ref.component("ledger")) { purpose = "Appends one ledger event per memory change, in the change's transaction." }
        ael.Use(ref.component("accounts")) { purpose = "Reads channel members and role holders to find who will see an answer." }
        ael.Use(ref.component("domain")) { purpose = "Memory kinds, callers and the NotFound, Forbidden and BadRequest errors." }
    ]
    preserves = [
        ref.invariant("recall_filters_inside_the_query")
        ref.invariant("viewers_from_channel_member")
        ref.invariant("not_found_for_missing_and_forbidden")
        ref.invariant("ledger_in_the_same_transaction")
    ]
}

ael.Component("accounts") {
    parent = ref.component("core")
    title = "Accounts"
    statement = "People, agents, roles, channels and their members, and agent grants."
    uses = [
        ael.Use(ref.component("db")) { purpose = "Writes principals, channel members, role holders and grants." }
        ael.Use(ref.component("ledger")) { purpose = "Appends a ledger event for each grant, membership, role-holder and resource-access change, in the change's transaction." }
        ael.Use(ref.component("domain")) { purpose = "Callers, grants and the NotFound error." }
    ]
    preserves = [ref.invariant("not_found_for_missing_and_forbidden"), ref.invariant("ledger_in_the_same_transaction")]
}

ael.Component("ledger") {
    parent = ref.component("core")
    title = "Ledger"
    statement = "Append-only, hash-chained event log of every change, and the hashing it rests on."
    uses = [ael.Use(ref.component("db")) { purpose = "Reads the chain head and inserts the next event in the caller's transaction." }]
    preserves = [ref.invariant("ledger_in_the_same_transaction")]
}

ael.Component("context") {
    title = "Service context"
    statement = "Opens the database for one data folder and builds the services on it."
    uses = [
        ael.Use(ref.component("db")) { purpose = "Opens PGlite and runs migrations." }
        ael.Use(ref.component("memories")) { purpose = "Builds the Memories service and its helpers." }
        ael.Use(ref.component("accounts")) { purpose = "Builds the Accounts service." }
        ael.Use(ref.component("config")) { purpose = "Reads the data folder and settings." }
    ]
}

ael.Component("http") {
    title = "HTTP and MCP"
    statement = "The Hono app on the local server: REST under /v1 and the MCP endpoint at /mcp."
    uses = [
        ael.Use(ref.component("context")) { purpose = "Reaches the services for the request's data folder." }
        ael.Use(ref.component("memories")) { purpose = "Serves recall, remember, priming and the mind view." }
        ael.Use(ref.component("accounts")) { purpose = "Resolves bearer tokens and serves grants and channels." }
        ael.Use(ref.component("ledger")) { purpose = "Serves ledger verification and decision logs." }
        ael.Use(ref.component("domain")) { purpose = "Maps domain errors to HTTP status codes." }
        ael.Use(ref.component("config")) { purpose = "Reads the version and whether this is a local copy." }
    ]
    forbids = [
        ael.Forbid(ref.component("db")) {
            per = [ref.invariant("recall_filters_inside_the_query")]
            reason = "A handler that queries the database itself has a path around Memories.admitted()."
        }
    ]
    preserves = [ref.invariant("loopback_only")]
}

ael.Component("local") {
    title = "Local clients"
    statement = "What the mordant command runs on a person's machine: the data folders, connect, ingest, project files, the demo and the stdio MCP pass-through. Each talks to the server over HTTP with a token."
    uses = [
        ael.Use(ref.component("config")) { purpose = "Reads ports and folders." }
        ael.Use(ref.component("memories")) {
            purpose = "Checks memory files with the same parser the server uses, and reads the SharedMind type. Never constructs a service."
        }
    ]
    forbids = [
        ael.Forbid(ref.component("db")) {
            per = [ref.decision("local_first_clients_use_the_api")]
            reason = "Ingest and the pass-through are clients like any other, with no path around the recall check."
        }
        ael.Forbid(ref.component("context")) {
            per = [ref.decision("local_first_clients_use_the_api")]
            reason = "Building services in the client would open the data folder that the server alone holds."
        }
        ael.Forbid(ref.component("ledger")) {
            per = [ref.decision("local_first_clients_use_the_api")]
            reason = "Only a change made through the server is written to the ledger."
        }
        ael.Forbid(ref.component("accounts")) {
            per = [ref.decision("local_first_clients_use_the_api")]
            reason = "The pass-through never issues a grant; only `mordant connect`, through the API as the owner, does."
        }
    ]
}

ael.Component("server") {
    title = "Process entrypoint"
    statement = "The mordant command's entry and the local server: it claims the data folder, makes the owner, and listens on 127.0.0.1 only."
    uses = [
        ael.Use(ref.component("local")) { purpose = "Dispatches commands and finds the data folder and run record." }
        ael.Use(ref.component("http")) { purpose = "Serves the Hono app." }
        ael.Use(ref.component("context")) { purpose = "Builds the services before it listens." }
        ael.Use(ref.component("config")) { purpose = "Reads the port and the local flag." }
    ]
    preserves = [ref.invariant("loopback_only")]
}

# ---------------------------------------------------------------- state

ael.State(ref.component("ledger"), "event_log") {
    form = "log"
    persistence = "disk"
    access = "owner_only"
    concurrency = "append_only"
    title = "Event log"
    statement = "The event_log table: one hash-chained row per change, per tenant."
    preserves = [ref.invariant("ledger_in_the_same_transaction")]
}

ael.State(ref.component("accounts"), "channel_members") {
    form = "store"
    persistence = "disk"
    access = "shared_read"
    title = "Channel members"
    statement = "The channel_member and role_holder tables: who is in each channel now, directly or through a role."
    description = "Memories reads them inside its SQL to find the viewers of an answer. Only Accounts writes them."
}

ael.State(ref.component("memories"), "memory_record") {
    form = "store"
    persistence = "disk"
    access = "owner_only"
    title = "Memory records"
    statement = "memory_record and its traces, cues and audiences. Read only through Memories.admitted() or the owner's mind view."
    preserves = [ref.invariant("recall_filters_inside_the_query")]
}

# ---------------------------------------------------------------- operations

ael.Operation(ref.component("ledger"), "append_event") {
    title = "Append event"
    statement = "Appends one event to the tenant's hash chain on the caller's transaction handle."
    reads = [ref.component("ledger").state("event_log")]
    writes = [ref.component("ledger").state("event_log")]
    effects = ["io"]
    pre = ["The caller passes the Queryable of the transaction that makes the change."]
    post = ["The event is durable exactly when the caller's transaction commits."]
    preserves = [ref.invariant("ledger_in_the_same_transaction")]
}

ael.Operation(ref.component("accounts"), "set_channel_members") {
    title = "Set channel members"
    statement = "Replaces a channel's members and appends channel_members_set to the ledger in one transaction."
    calls = [ref.component("ledger").operation("append_event")]
    writes = [ref.component("accounts").state("channel_members")]
    effects = ["io"]
    errors = {NotFound = "The channel does not exist or is in another tenant; the two are not told apart."}
    preserves = [ref.invariant("ledger_in_the_same_transaction"), ref.invariant("not_found_for_missing_and_forbidden")]
}

ael.Operation(ref.component("memories"), "recall") {
    title = "Recall and prime"
    statement = "Answers recall, self and priming from memories that pass Memories.admitted() for the channel's viewers, and writes one access_decision row."
    reads = [ref.component("memories").state("memory_record"), ref.component("accounts").state("channel_members")]
    effects = ["io"]
    pre = ["The caller is an agent grant resolved from a bearer token on the server."]
    post = [
        "Every returned memory is one every viewer in the channel may already see."
        "Viewers were read from channel_member in the same call, not from the request."
    ]
    errors = {NotFound = "The channel does not exist, or the caller is not in it, directly or through a role; the two are not told apart."}
    preserves = [
        ref.invariant("recall_filters_inside_the_query")
        ref.invariant("viewers_from_channel_member")
        ref.invariant("not_found_for_missing_and_forbidden")
    ]
}

ael.Operation(ref.component("memories"), "write") {
    title = "Remember, promote and forget"
    statement = "Every change to a memory: remember, supersede, promote and forget (which erases every form and cascades to derived memories)."
    calls = [ref.component("ledger").operation("append_event")]
    reads = [ref.component("memories").state("memory_record"), ref.component("accounts").state("channel_members")]
    writes = [ref.component("memories").state("memory_record")]
    effects = ["io"]
    pre = ["A memory named by id (supersedes, derived_from, associations) passes Memories.admitted() for the caller first."]
    post = ["The memory change and its ledger event commit together or not at all."]
    errors = {
        NotFound = "A named memory is missing or not admitted for the caller; the two are not told apart."
        Forbidden = "The grant does not allow the action."
    }
    preserves = [
        ref.invariant("ledger_in_the_same_transaction")
        ref.invariant("not_found_for_missing_and_forbidden")
        ref.invariant("recall_filters_inside_the_query")
    ]
}

# ---------------------------------------------------------------- invariants

ael.Invariant("recall_filters_inside_the_query") {
    category = "security"
    title = "Recall filters inside the query"
    statement = "The recall policy is the SQL in Memories.admitted(): mind, audience, live sources, grant and state are checked inside one query. Code never fetches memories and then drops the forbidden ones."
    description = "Any edit to admitted() changes the locked recall-policy label and needs `ael lock`. CONTRIBUTING.md also asks that a change to recall, self, remember, promote or forget update evals/leak/model.ts in the same pull request; AEL locks that file but cannot require the two to change together."
    scope = [ref.component("memories")]
}

ael.Invariant("viewers_from_channel_member") {
    category = "security"
    title = "Viewers come from channel_member"
    statement = "Who will see an answer is read from channel_member and role_holder on the server, never from a request body or from memory content."
    scope = [ref.component("memories")]
}

ael.Invariant("not_found_for_missing_and_forbidden") {
    category = "security"
    title = "Same answer for missing and forbidden"
    statement = "A memory, channel or mind that does not exist and one the caller may not see both throw NotFound, so no response reveals that a hidden one exists."
    scope = [ref.component("memories"), ref.component("accounts")]
}

ael.Invariant("ledger_in_the_same_transaction") {
    category = "consistency"
    title = "Every change is ledgered in its own transaction"
    statement = "Every change to a memory, and every change to grants, channel members, role holders and resource access, calls appendEvent on the same transaction handle that makes the change. Creating a principal or a channel is not logged."
    description = "The verifiers check that the hash chain stays intact after writes. No test forces a failure between the change and its event, so the one-transaction part rests on review."
    scope = [ref.component("memories"), ref.component("accounts"), ref.component("ledger")]
}

ael.Invariant("migrations_append_only") {
    category = "safety"
    title = "Released migrations are never edited"
    statement = "A schema change is a new file in src/db/migrations. A released migration never changes: the runner records names only, so an edit never reaches a database that already ran it."
    description = "Each released migration is bound as a verifier, so editing one fails drift/verifier-modified until an architect runs `ael lock`. Add each new migration here once it is released."
    scope = [ref.component("db")]
}

ael.Invariant("loopback_only") {
    category = "security"
    title = "Loopback only"
    statement = "The server listens on 127.0.0.1 and turns away any request whose Host is not this machine."
    scope = [ref.component("server"), ref.component("http")]
}

# ---------------------------------------------------------------- decisions

ael.Decision("local_first_clients_use_the_api") {
    title = "Local first; clients use the API"
    statement = "Mordant is an MCP server and the mordant command on one machine. Every client, ingest and the MCP pass-through included, reaches memory through the local server's API with a grant."
    rationale = "One process holds the data folder (PGlite allows one), and one code path, Memories.admitted(), decides what is recalled."
    governs = [ref.component("local"), ref.component("server"), ref.component("http")]
    motivated_by = [ref.invariant("recall_filters_inside_the_query"), ref.invariant("loopback_only")]
    rejected_alternatives = {
        hosted_server = "Removed to keep the local core (ROADMAP.md, v0.3): an OAuth 2.1 server, OpenID Connect, SCIM, billing and Docker. Not to be added back (AGENTS.md)."
        web_app = "Removed with the hosted server; a terminal UI over the same local server is planned instead (ROADMAP.md)."
        client_opens_database = "A client that opened PGlite itself would bypass the grant and the recall check, and race the server for the data folder."
    }
}

# ---------------------------------------------------------------- bindings

impl.Bind(ref.component("domain")) {
    owns = [impl.glob("src/domain.ts")]
    code = [impl.symbol("NotFound")]
}

impl.Bind(ref.component("config")) {
    owns = [impl.glob("src/config.ts"), impl.glob("src/version.ts")]
}

impl.Bind(ref.component("db")) {
    owns = [impl.glob("src/db/**")]
}

impl.Bind(ref.component("memories")) {
    owns = [
        impl.glob("src/services/memory.ts")
        impl.glob("src/encode/**")
        impl.glob("src/recall/**")
        impl.glob("src/prime/**")
        impl.glob("src/minds/**")
        impl.glob("src/consolidate/**")
        impl.glob("src/services/minds.ts")
        impl.glob("src/services/dreaming.ts")
        impl.glob("src/services/media.ts")
        impl.glob("src/services/memory-files.ts")
        impl.glob("src/services/reflect.ts")
        impl.glob("src/services/secrets.ts")
        impl.glob("src/services/skill.ts")
        impl.glob("src/services/thinker.ts")
    ]
    code = [impl.symbol("Memories")]
}

impl.Bind(ref.component("accounts")) {
    owns = [impl.glob("src/services/accounts.ts"), impl.glob("src/services/roles.ts")]
}

impl.Bind(ref.component("ledger")) {
    owns = [impl.glob("src/services/ledger.ts"), impl.glob("src/services/crypto.ts")]
}

impl.Bind(ref.component("context")) {
    owns = [impl.glob("src/context.ts")]
}

impl.Bind(ref.component("http")) {
    owns = [impl.glob("src/http/**")]
    code = [impl.label("loopback-host-check")]
}

impl.Bind(ref.component("local")) {
    owns = [impl.glob("src/local/**")]
}

impl.Bind(ref.component("server")) {
    owns = [impl.glob("src/serve.ts"), impl.glob("src/cli.ts")]
    code = [impl.symbol("startServer"), impl.label("loopback-listen")]
}

impl.Bind(ref.component("ledger").operation("append_event")) {
    code = [impl.symbol("appendEvent")]
}

impl.Bind(ref.component("accounts").operation("set_channel_members")) {
    code = [impl.symbol("Accounts::setChannelMembers", file="src/services/accounts.ts")]
}

impl.Bind(ref.component("memories").operation("recall")) {
    code = [
        impl.label("recall-policy")
        impl.symbol("Memories::admitted", file="src/services/memory.ts")
        impl.symbol("Memories::channelFor", file="src/services/memory.ts")
        impl.symbol("Memories::recall", file="src/services/memory.ts")
        impl.symbol("Memories::self", file="src/services/memory.ts")
        impl.symbol("Memories::prime", file="src/services/memory.ts")
    ]
}

impl.Bind(ref.component("memories").operation("write")) {
    code = [
        impl.symbol("Memories::remember", file="src/services/memory.ts")
        impl.symbol("supersede", file="src/services/memory.ts")
        impl.symbol("Memories::promote", file="src/services/memory.ts")
        impl.symbol("Memories::forget", file="src/services/memory.ts")
    ]
}

impl.Bind(ref.invariant("recall_filters_inside_the_query")) {
    verified_by = [
        impl.symbol("leak_sweep_zero_forbidden_items_across_random_histories::admits_only_what_an_independent_oracle_allows", file="test/leak.test.ts")
        impl.file("evals/leak/model.ts", purpose="Independent reference model that `npm run eval:leak` compares Mordant against.")
    ]
}

impl.Bind(ref.invariant("viewers_from_channel_member")) {
    verified_by = [
        impl.symbol("audience_rule_only_what_every_viewer_could_already_see::never_shows_a_new_member_what_was_said_before_they_joined", file="test/leak.test.ts")
        impl.symbol("audience_rule_only_what_every_viewer_could_already_see::ignores_audience_claims_inside_the_content", file="test/leak.test.ts")
    ]
}

impl.Bind(ref.invariant("not_found_for_missing_and_forbidden")) {
    verified_by = [
        impl.symbol("grant_rule_the_agent_s_grant_limits_kinds_classification_and_actions::answers_not_found_alike_for_missing_and_forbidden", file="test/leak.test.ts")
    ]
}

impl.Bind(ref.invariant("ledger_in_the_same_transaction")) {
    verified_by = [
        impl.symbol("forget_and_ledger::cascades_through_derived_memories_and_keeps_an_intact_hash_chain", file="test/leak.test.ts")
        impl.symbol("role_rule_an_audience_covers_a_person_who_holds_a_role_it_names_now::making_roles::writes_role_holders_set_to_the_ledger_and_the_chain_still_verifies", file="test/leak.test.ts")
    ]
}

impl.Bind(ref.invariant("loopback_only")) {
    verified_by = [impl.symbol("a_local_copy::answers_only_when_addressed_as_this_machine", file="test/local.test.ts")]
}

impl.Bind(ref.invariant("migrations_append_only")) {
    verified_by = [
        impl.file("src/db/migrations/0001_init.sql")
        impl.file("src/db/migrations/0002_plan_check.sql")
        impl.file("src/db/migrations/0003_pending_supersede.sql")
        impl.file("src/db/migrations/0005_consolidation.sql")
        impl.file("src/db/migrations/0006_memory_trace.sql")
        impl.file("src/db/migrations/0007_memory_cue.sql")
        impl.file("src/db/migrations/0008_oauth.sql")
        impl.file("src/db/migrations/0009_memory_association.sql")
        impl.file("src/db/migrations/0010_media_trace.sql")
        impl.file("src/db/migrations/0011_recall_days.sql")
        impl.file("src/db/migrations/0012_skill.sql")
        impl.file("src/db/migrations/0013_role.sql")
        impl.file("src/db/migrations/0014_kept_in_mind.sql")
        impl.file("src/db/migrations/0015_directory.sql")
        impl.file("src/db/migrations/0016_organization.sql")
        impl.file("src/db/migrations/0017_media_fading.sql")
        impl.file("src/db/migrations/0018_mind_share.sql")
        impl.file("src/db/migrations/0019_priming_indexes.sql")
        impl.file("src/db/migrations/0020_shared_mind.sql")
        impl.file("src/db/migrations/0021_memory_files.sql")
        impl.file("src/db/migrations/0022_drop_hosted.sql")
        impl.file("src/db/migrations/0023_drop_unread_memory_columns.sql")
        impl.file("src/db/migrations/0024_local_owner.sql")
    ]
}
