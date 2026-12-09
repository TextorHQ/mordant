# Sign-in and roles from your identity provider

Mordant can sign people in, and learn who holds which role, from an identity provider you already run. It uses two open standards and nothing else:

1. **OpenID Connect** for sign-in. Mordant is the relying party.
2. **SCIM 2.0** for roles. Mordant is the server. The provider pushes people and groups, and each group becomes a role.

Treadle, Textor's identity service, is the provider on the hosted service. Nothing in Mordant needs it. Keycloak, Okta, Entra or any other provider that speaks both standards works the same way.

Mordant never asks the provider a question when it recalls. SCIM writes Mordant's own table of who holds which role, and recall reads that table. The provider can be down and recall still answers.

A server for one organization is set up below. A server for many, such as the hosted service, also needs each account to [connect its organization](#connect-an-organization).

## Set up sign-in

Register Mordant as a confidential client at your provider.

| Setting at the provider | Value |
| --- | --- |
| Redirect address | `<PUBLIC_URL>/v1/auth/oidc/callback` |
| Flow | Authorization code, with PKCE (`S256`) |
| Client authentication | `client_secret_basic` |
| Scopes | `openid email profile org` |

Then set these on Mordant:

| Variable | Meaning |
| --- | --- |
| `OIDC_ISSUER` | The provider's issuer address. Mordant reads everything else from `<issuer>/.well-known/openid-configuration`. It must be `https`, except for `localhost` while you try it. |
| `OIDC_CLIENT_ID` | The client id from the provider. |
| `OIDC_CLIENT_SECRET` | The client secret. |
| `OIDC_ORG_ID` | Optional. When set, only a token whose `org_id` claim equals it signs in. A token with no `org_id`, or another one, is refused. |
| `OIDC_SCIM_CLAIM` | Optional, default `sub`. The ID token claim that matches a SCIM user's `externalId`. Entra needs `oid`. |

All three of the issuer, id and secret are needed, or none. Set `PUBLIC_URL` to the address people use, because the redirect address is built from it. When OIDC is on, the sign-in screen shows one more button, "Sign in with your organization".

Mordant checks each ID token: issuer, audience, authorized party, expiry, issue time, nonce and signature. The signature must match the provider's published keys. The checks come from the `openid-client` library.

### Who gets in

Mordant keys a person on the pair (issuer, `sub`), never on email. When a token arrives, the first rule that fits decides:

1. A person already keyed on this (issuer, `sub`) signs in, if they are active.
2. A person the directory pushed (a live SCIM user) whose `externalId` equals the token's `OIDC_SCIM_CLAIM` claim, and who has not signed in yet, is keyed to this (issuer, `sub`) and signs in.
3. When the token says `email_verified` is exactly `true`, an active person with that email and no sign-in key yet is keyed to it and signs in. An address the provider has not checked links nobody.
4. If no account exists yet, and `SIGNUP` is `first_user` or `open`, this person starts the account and owns it.
5. If `SIGNUP` is `open`, this person joins as a member.
6. Otherwise Mordant refuses.

A person who is inactive, or was removed by the directory, is refused where they are found. No later rule is tried. A refused person sees one plain message. The reason goes to the server log.

Each person who arrives by rule 2, 3 or 5 gets a private channel, as the owner does, so they have somewhere to keep what they say.

Mordant reads no role from a token, even if your provider sends a `groups` or `roles` claim. Roles come only over SCIM.

## Set up the role feed

1. As an owner or admin, make the token: `POST /v1/admin/scim-token` with your session. The reply holds the token once, and the base address. Mordant keeps only a hash of it. A new call replaces the token, and the old one stops working at once.
2. In your provider, add a SCIM 2.0 app. Give it the base address, `<PUBLIC_URL>/scim/v2/<tenant id>`, and the token as a bearer token.
3. Push users and groups. `GET /v1/admin/scim` says whether a token exists, when it was made, and the base address. `DELETE /v1/admin/scim-token` turns the feed off.

Each token, and each change it makes, is written to the ledger. A change the directory makes has no actor and says it came over SCIM.

### What Mordant serves

`ServiceProviderConfig`, `ResourceTypes`, `Schemas`, `Users` and `Groups`, with `GET`, `POST`, `PUT`, `PATCH` and `DELETE` where they apply. Filters are `eq` on `userName` and `externalId` for users, and on `displayName` and `externalId` for groups. Bulk, sorting and `/Me` are not served.

- A **User** is a person. The SCIM `id` is the person's id in Mordant. The email comes from the primary email, or from `userName` when that is an address. People count against the plan, roles do not.
- A **Group** is a role, keyed on `externalId`. A change of `displayName` renames it and nothing else. Members must be users Mordant knows. If one is not, the whole request fails with `400` and nothing is applied. A group's members are the people who hold the role.
- A role the directory feeds cannot be changed by hand. `PUT /v1/roles/:id/holders` refuses it.

Providers write SCIM in different ways. Mordant accepts the verb in any case, a boolean written as a string (`"False"`), a member removal as `members[value eq "<id>"]` or as `members` with a list, a patch with no path, and a deactivation sent only as `active: false`. It accepts adding someone who is in, and removing someone who is not. It ignores attributes it does not keep.

## What a removal does

Every removal takes effect before Mordant answers, so the next recall already sees it.

| The directory sends | Mordant does |
| --- | --- |
| A patch that removes a member | The person stops holding that role. |
| `active: false` (patch or put) | The person holds no role, their sessions end, and they cannot sign in. Their agents' grants stay in the table and stop working. Setting `active` back to `true` does not bring back any role. |
| `DELETE /Users/<id>` | As `active: false`, and the user is gone from the directory. The person's record and memories stay. |
| `DELETE /Groups/<id>` | The role holds nobody. The role itself stays, so every channel and audience that names it still names it, and reaches no one. |

A group sent again with the same `externalId` is the same role, with no holders. A group with a new `externalId` is a new role, even if the name matches.

## Connect an organization

With `MORDANT_MODE=hosted`, one server holds many accounts, and each is tied to its own organization at the provider. Until an account is tied, nobody signs in to it through the provider.

1. An owner or admin signs in to Mordant with their password and opens Settings.
2. They press **Connect your organization**. Mordant sends them through the provider with one more scope, `org_admin`.
3. The provider answers with the organization (`org_id`) and, only if this person is an admin of it, `org_admin: true`.
4. Mordant ties the account to that organization and writes who did it, and when, to the ledger. Settings shows it.

The tie is made only when all of these hold: the sign-in began from a live admin session in Mordant, the provider says the person is an admin of the organization, the account is not tied yet, and no other account holds that organization. A second tie for either side is refused.

After that, a token for the organization signs in the people the directory has pushed to this account, or a person whose checked email matches. A token for an organization no account is tied to is refused. Nobody makes a new account by signing in through the provider on such a server.

`org_admin` is read once, here. Mordant never asks for that scope at an ordinary sign-in and never uses the claim to decide what a person may reach. If your provider names the claim differently, set `OIDC_ADMIN_CLAIM`.

## Sign-out from the provider

Mordant accepts [OpenID Connect Back-Channel Logout](https://openid.net/specs/openid-connect-backchannel-1_0.html). Give your provider this address as the client's `backchannel_logout_uri`:

```
<PUBLIC_URL>/v1/auth/oidc/backchannel-logout
```

When the provider sends a logout token for a person, every session that person has in Mordant ends before Mordant answers `204`. The token must name the person by `sub`. Mordant keeps no provider session ids, so it refuses a token that carries only `sid`. A sign-out ends sessions and nothing else: roles and agent grants change only over SCIM.


## Not yet

- Undoing a connect, and a person who belongs to two organizations.
- Phone apps signing in this way.
- Screens for roles. Use the admin API.
- `private_key_jwt` client authentication.
