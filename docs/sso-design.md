# Single sign-on with a client's identity provider: design note

Date: 2026-12-06. Card: CMS-70 (tender requirement TR-01.1). Status: **PROPOSED**. Nothing in this note is built, and it changes no code and no template. It is written now for one reason: production deployment (CMS-37) creates the production user pool, and three of the pool's settings can never be changed afterwards.

Scope rule (Michael, 1 December 2026): build the core now, shaped to the standard the tender clients describe; a client's own system plugs in later. The clients name Microsoft Entra ID (TAFE SA, Queensland Rail) and Okta (Monash). This note is the plug.

How to read the evidence: `file:line` references are to `origin/main` at commit `1f92220`. "AWS:" marks a statement read in the current Amazon Cognito documentation on 6 December 2026 (sources in section 10). **Not verified** marks something the documentation does not say and nobody has tried; section 9 collects these as one trial.

## 1. Decide before the production pool exists

**One change to `infra/aws/identity.yml` is recommended before CMS-37 creates the production pool, and one short trial. Neither is a blocker in the strict sense: federation works with the template as it is. But the choice cannot be made again later.**

The pool fixes three things at creation (`infra/aws/identity.yml:56-57`): e-mail as the sign-in name (`UsernameAttributes`, line 69), case-insensitive names (line 71) and e-mail as a required attribute (line 74). AWS confirms each: "After you create a user pool, you can't switch an attribute between required and not required"; the sign-in attributes carry "After you create a user pool, you can't change this setting"; and a pool cannot move between case-sensitive and case-insensitive. Replacing a pool gives every person a new subject, which is what a membership is tied to (`identity.yml:52-54`), so in practice the production pool is permanent.

| Setting (line) | Effect on federated users | Verdict |
|---|---|---|
| `Schema` e-mail `Required: true` (74) | AWS: "a mapping must be present for each user pool attribute that your user pool requires." Every client identity provider must then release an e-mail address for every user, for ever, and the pool stores it. What a sign-in does when the provider sends none is **not verified** (expected: it fails). Entra ID and Okta can both send one (Entra's user principal name where the mailbox field is empty), so this complicates, it does not block. | **Decide (question A).** Recommended: `Required: false` in production |
| `UsernameAttributes: [email]` (69) | A federated user does not sign in by e-mail: Cognito names the profile `<provider name>_<NameID or sub>`. The open point is a collision: AWS says an e-mail used as a sign-in name "must be unique, and it must not already be in use by another user", and does not say whether a federated profile whose mapped e-mail equals a local user's name is refused. That is exactly the case of an existing local member whose organisation moves to SSO. **Not verified.** | Keep. Settle the collision in the trial before the pool is created |
| `CaseSensitive: false` (71) | AWS: Cognito lower-cases the whole generated name of a federated user, but still recognises a returning user by a "unique and case-sensitive NameId" or `sub`. Two provider ids that differ only by case could meet in one name. Entra object ids are GUIDs; Okta ids mix case. | Keep (AWS's own default). Require an opaque, persistent id from each provider (section 3) |
| `Mutable: true` on e-mail (74), `WriteAttributes: [email]` (162) | AWS: mapped attributes must be writable by the app client, and a mapped immutable attribute makes sign-in fail. Both are already right. | No change |
| Custom attributes (none today) | AWS: up to 50 can be added later; none can be removed or changed once added. Nothing has to exist at creation. | No change. Add none without a decision |
| `MfaConfiguration: 'ON'` (81) | AWS: "In the case of federated users, Amazon Cognito delegates all authentication processes to the IdP and doesn't offer them additional authentication factors." The pool's own second factor simply does not apply to them (section 5). | No change |
| `AllowAdminCreateUserOnly: true` (79) | Whether this stops Cognito creating a federated profile at first sign-in is **not verified**. It can be changed later. | Trial |
| `DomainPrefix` (31-39, 109) | Not fixed by Cognito, but each client's identity provider will be configured with the pool's sign-in address and pool id (the SAML reply address and entity id). Changing the prefix, or moving to a custom host name, later means every SSO client reconfigures. Since 2026-12-26 production's address is to be `auth.tinnox-one.com.au`, in place before the first SSO client (DEC-55 D). | Choose the production prefix as if it were permanent |

Everything else SSO needs can be added to a live pool: identity providers, the app client's `SupportedIdentityProviders` (line 123), read and write attributes, and the tier (Essentials already includes SAML and OIDC federation).

**Why `Required: false`.** People do not register themselves (`identity.yml:77-79`), and with e-mail as the sign-in name a local account cannot exist without one, so the flag adds nothing for local users. For federated users it is a permanent obligation on every future client. Without it, mapping an e-mail from a client's provider becomes a choice per client, and the rule "no name or e-mail in the token" (`identity.yml:158`) can extend to "no federated e-mail in the pool" where a client asks for that. The cost: the test pool was created with `Required: true` and cannot change, so test and production would differ in one fixed setting unless the test pool is recreated (question A).

## 2. One identity provider per client organisation

One user pool serves every organisation, as today; the API trusts exactly one issuer (`apps/api/src/config.ts:145`). Each SSO client gets one Cognito identity provider in that pool, SAML 2.0 or OIDC, with these rules:

- **Opaque provider name**, for example `sso-4f9a1c20b7d3`: at most 32 characters, lower case, never the client's name. The name appears in tokens, in Cognito's sign-in pages if they are ever shown, and in this public repository if it is ever listed in a template.
- **OIDC where the client offers it, SAML otherwise.** AWS: for an OIDC provider Cognito "passes through the ACR and AMR values of the OIDC IdP", which is the only route by which evidence of the client's second factor reaches our token (section 5). Entra ID and Okta offer both.
- **Routing is ours (section 3), not Cognito's.** One residual follows from having one app client (`identity.yml:123`): when a request reaches Cognito's sign-in pages with no `identity_provider`, as every local sign-in does, the pages offer the providers attached to the client (AWS speaks of "the available buttons"; exactly what is shown is **not verified**). Opaque names keep that from naming clients, but a local user would see a row of meaningless buttons. The trial (section 9) looks at the page and at Cognito's alternative, an e-mail prompt matched to identifiers ("Domain search input"); a second app client for local sign-in is the fallback, and a decision of its own because the API has one client id (`apps/api/src/config.ts:146`).
- **SP-initiated only.** The provider is created without IdP-initiated sign-in (section 3).
- **Created by TINNOX staff at onboarding**, from the client's metadata, outside the API. How it is kept (a stack per client, or the CLI) is question F. AWS limits: 300 providers per pool, adjustable to 1,000. Federated users are billed apart from local ones: 50 active users a month free per AWS organisation, then US$0.015 each on Essentials.

### 2.1 The organisation-to-provider table (shape only; no migration now)

```
org_identity_provider                 -- at most one row per organisation
  org_id         uuid  PK, FK organization(id)
  provider_name  text  UNIQUE         -- the Cognito ProviderName, opaque
  provider_type  text                 -- 'saml' | 'oidc'
  enforcement    text                 -- 'optional' | 'required' (section 5, question D)
  optional_until date                 -- when 'optional' ends; null when 'required'
  mfa_evidence   text                 -- 'claims' | 'attested' (section 5)
  attested_ref   text                 -- reference to the client's written statement; null for 'claims'
  attested_at    timestamptz
  created_at     timestamptz

org_sign_in_domain                    -- home-realm discovery only (section 3)
  domain         text  PK             -- lower case, e.g. client.example.edu.au
  org_id         uuid  FK org_identity_provider(org_id)
```

Both are tenant tables under forced row-level security like every other (`AGENTS.md` section 2). They are written only by provisioning, as `tinnox_migrator`; `tinnox_app` gets `SELECT` at most, so an Owner can see that SSO is on. Sign-in reads them before the organisation is known, so it reads them through `sec.*` functions (sections 3 and 4); that means new `SELECT` grants to `tinnox_definer` on both tables, a diff of `packages/db/test/catalogue/grants.json` for a reviewer to judge (`AGENTS.md` section 1). Creating a row, changing `enforcement` and recording an attestation are changes to security state, so each provisioning command that does one writes its audit event in the same transaction (`AGENTS.md` section 3), as the tool's commands do today. A second provider per organisation is not designed (question G).

## 3. Home-realm discovery: how a person reaches their provider

Today `GET /api/auth/login` sends every browser to Cognito's sign-in pages (`apps/api/src/routes/auth.ts:138-165`; the URL is built in `apps/api/src/auth/oidc.ts:143-161`). With SSO:

1. The portal's sign-in page asks for the **domain of the work e-mail address** when the person chooses "Sign in with your organisation". The portal sends only the domain, never the address.
2. `GET /api/auth/login?domain=client.example.edu.au` (an addition to `LoginQuerySchema`, `packages/contracts/src/session.ts:76`) looks the domain up through a new `sec.sign_in_provider_for_domain(domain)`, which returns the provider name and nothing else.
3. `beginLogin` adds `identity_provider=<provider name>` to the authorisation URL. AWS: "Add this parameter to bypass managed login and redirect your user to a provider sign-in page." State, nonce and PKCE are created and stored exactly as today.
4. An unknown domain gets the ordinary redirect to Cognito's sign-in pages, as a local sign-in does today (with the residual named in section 2).

**The lookup is routing, not authorisation.** A person can type any domain, or edit the parameter; all that changes is which provider asks them to sign in. Which organisation they enter is decided only after the token comes back (section 4). The lookup does tell an anonymous caller that a domain belongs to a customer; that is inherent in any discovery by domain and is accepted here as a residual. It is a new cross-organisation read in a `sec.*` function, which `AGENTS.md` section 1 holds as High until justified: the justification is that it returns one opaque name and takes one domain.

**SP-initiated only, and IdP-initiated never required.** Every sign-in starts at the API, because the callback redeems a `state` that the same browser stored ten minutes earlier at most (`routes/auth.ts:1-7`, `:63`); an assertion that arrives unasked has no such state and cannot complete. Cognito's IdP-initiated option stays off: AWS says of it "Amazon Cognito can't verify that it has solicited the SAML response that it receives" and "Request spoofing and CSRF attempts are likely", and an app client that uses it cannot also hold the pool's own users. A client who wants a tile in the Entra or Okta app list gets a link tile (Entra "Linked" sign-on, Okta "Bookmark App") pointing at `https://<portal>/api/auth/login?domain=<their domain>`. That is an SP-initiated sign-in that starts from the tile.

## 4. From a federated sign-in to a membership, without trusting e-mail

Today the callback takes one thing from the verified ID token to find the member: `sub` (`oidc.ts:182-191`). `sec.session_create` finds the membership by that subject, and "the organisation comes from the membership row and from nowhere else" (`db/migrations/0013_roles_and_members.sql:310-362`). `membership.oidc_sub` is unique across all organisations (`db/migrations/0001_schema.sql:58-61`). No e-mail is read, and the token carries none (`identity.yml:157-159`). SSO keeps all of that and adds one check.

**The `identities` claim.** AWS: for a federated user the ID token carries `identities`, an array whose objects hold `userId`, `providerName`, `providerType`, `issuer`, `primary` and `dateCreated`. The API reads it inside the one file that knows the provider (`oidc.ts:8-9`), and `VerifiedIdentity` (`oidc.ts:15-29`) gains one field: the provider name, or null for a local user. Rules:

- Exactly one entry with `primary` "true": a federated sign-in through `providerName`.
- No `identities` claim **and** a positive sign that the profile is local: a local sign-in. In this pool a local profile's internal user name is its subject (`scripts/lib/idp.ts:143-144`), while a federated one is named `<provider name>_<id>`, so the sign is `cognito:username` equal to `sub`.
- Anything else is refused as `provider_rejected`: two entries, a malformed entry, or no claim without the local sign. A missing claim must never make a federated token pass as local. More than one entry means a linked profile, and this design links none (section 6).

Whether `identities` and `cognito:username` appear when the app client reads only `email_verified` (`identity.yml:159`) is **not verified**; if not, the client's read list changes, which is allowed on a live pool. Until it is known, the rule above refuses.

**The check, inside `sec.session_create`.** The function gets the provider name as a new parameter and, after it has found the member by subject, compares it with the member's organisation:

| Member's organisation | Token | Outcome |
|---|---|---|
| has no provider row | local | as today |
| has no provider row | federated | refused: `wrong_provider` |
| has a provider row | federated, same provider name | session created |
| has a provider row | federated, another provider | refused: `wrong_provider` |
| has a provider row, `enforcement = 'required'` | local | refused: `sso_required` |
| has a provider row, `enforcement = 'optional'` | local | as today |

The decision is made in the database, on the row the subject named, in the same transaction that writes the audit event (`routes/auth.ts:14-18`). The API never chooses an organisation from a provider name, a domain or an e-mail address, so no new `OrgId` source appears (`AGENTS.md` section 2, RES-05). Is the check redundant, given that a Cognito subject already belongs to one profile? Mostly, by design: it holds the rule "a client's provider can only ever sign people in to that client's organisation" in our database and not only in Cognito's configuration, so a provider attached to the wrong client, or a profile linked by mistake, fails closed.

**The first sign-in: how a federated person gets a membership.** Cognito creates the federated profile, with a new subject of its own, the first time the person signs in; no subject exists before that. Today TINNOX staff complete an invite with `provision-member fulfil` (`scripts/lib/provision.ts:680`): it looks the account up by its e-mail sign-in name with one `AdminGetUser` call (`scripts/lib/idp.ts:138-148`) and inserts the membership with that account's subject (`provision.ts:785-791`). The recommended fit (question B):

1. An Owner or Admin invites the person as today (`member_invite`, `0013:175-228`).
2. The person signs in through the organisation's provider. Cognito creates the profile; the API finds no membership and answers `no_membership` (`routes/auth.ts:282-292`), exactly as for any unknown subject. At that point it knows no organisation and no invite, so the page stays general: "Your account is not set up yet. If you were invited, tell the person who invited you that you have signed in."
3. Staff run `fulfil`, in a new form that is build work: it must find the profile whose provider is the organisation's own and whose e-mail, as that provider sent it, is the invite's, and insert the membership with that profile's subject. Today's lookup cannot do this: it finds e-mail-named local accounts only, and the provisioning credentials hold `AdminGetUser` and nothing else. Searching by provider and e-mail means `ListUsers` and that wider permission. Staff learn that the profile exists from the inviter, or from the daily `pending` run once it also looks.

E-mail is used once, in step 3, and only inside one organisation's own provider: the worst a client's directory administrator can do by setting a false address is take up an invite that their own organisation's Owner issued. It never selects an organisation, never matches a local account, and is not read at sign-in. This needs the provider to map an e-mail (as an unverified attribute, in the pool only), which `Required: false` leaves as a choice. A client that will not release one is completed by the provider's user id instead: the client tells TINNOX the id, and the profile named `<provider name>_<id>` is found directly, with no search and no linking.

**Provider ids must be persistent and opaque.** AWS: "If NameID changes, Amazon Cognito considers the assertion to be for a new user", who would then have no membership. Onboarding asks for the Entra object id or the Okta user id as the SAML NameID (OIDC `sub` is already stable), never the e-mail address or the user principal name.

**Local development.** The Keycloak realm issues no `identities` claim. Because the reading sits behind `IdentityProvider`, the development reader can take the provider from a claim a Keycloak mapper sets when a second realm is brokered; that is a build-time detail.

## 5. The client's second factor and ours

Today the pool requires an authenticator app for everyone (`identity.yml:80-82`), the API refuses a token without the configured evidence (`mfaSatisfied`, `oidc.ts:76-90`; `routes/auth.ts:235-250`), production will not start without such a list (`config.ts:544-547`), and the test environment runs with `OIDC_MFA_AMR_VALUES=mfa` (`infra/aws/README.md`, section 5 item 3).

For a federated person Cognito offers no second factor (AWS, quoted in section 1). So either the client's provider did it, or nobody did. Our authenticator-app requirement cannot be laid over a federated sign-in without building one-time codes into the CMS itself, which this note does not propose. What can be done is to say, per organisation, what evidence we accept (`mfa_evidence`):

- **`claims`**: the token must still satisfy the configured `amr` or `acr` list. Possible when the client connects by OIDC and their provider reports its methods, because Cognito passes them through. This is the same rule local users meet, and it is the default.
- **`attested`**: no claim is checked for that organisation's federated sign-ins. The client states in writing that their provider enforces a second factor for this application (an Entra Conditional Access policy, an Okta sign-on policy), and the row records who accepted that and when. Needed for SAML, where nothing in the documentation says a method reaches our token (**not verified**).

Three consequences for the build:

- The evidence check moves. It runs today before the member is known (`routes/auth.ts:235`), with one list for everyone. For a federated token the decision needs the organisation's row, so it is taken with the provider check in section 4. Local sign-ins are judged as today.
- As built, a federated token without `mfa` in `amr` is refused. That is the safe direction: SSO cannot weaken the second factor by accident, only by a row that says `attested`.
- `enforcement = 'required'` is what makes the client's policy mean something: with `optional`, a member could still be given a local password and our authenticator, outside the client's directory.

## 6. Account linking: none

Cognito can link a federated identity to an existing local profile (`AdminLinkProviderForUser`), so that both sign-ins produce one subject. **This design does not link, automatically or by hand, with no exception.** A federated profile and a local account are two Cognito users with two subjects, and a membership names exactly one.

The risks that decide this:

- **Takeover by a claimed e-mail.** If anything matched a federated sign-in to an existing account by e-mail, whoever controls a client's directory could assert the address of another organisation's Owner and become them. AWS's own warning on linking is that it must "only be used with external IdPs and provider attributes that have been trusted by the application owner." A client's directory is trusted for that client's people and nothing else. Nothing in sections 3 to 5 resolves a person by e-mail across organisations.
- **E-mail collision.** The same address can exist as a local account and in a client's directory (a member whose organisation moves to SSO; a contractor). Whether Cognito then refuses the federated profile is the open point of section 1. Either way no merge happens, because none is asked for.
- **`email_verified` is never mapped from a provider.** AWS: mapped addresses are unverified by default, and where an address is a verified alias, "Amazon Cognito transfers the alias to their account and marks the attribute as unverified on the original account." Our pool uses e-mail as the sign-in name, not as an alias, so whether a transfer could happen here is **not verified**; leaving federated addresses unverified removes the question.
- **A linked local profile keeps its password.** Linking would leave a way in that the client's directory does not control, which is what `enforcement = 'required'` exists to close.
- **No Lambda trigger.** Automatic linking needs a pre-sign-up trigger; the project runs no Lambda, and this adds none.

**Moving an existing member to SSO** is therefore a staff operation, not a link: on a written request from the organisation's Owner that names the person, and after that person's first federated sign-in, a new `provision-member` command points the membership at the new subject and ends the member's sessions, and the old local account is deleted in Cognito. Role, name and history stay, because they hang off the membership id, not the subject. It writes an audit event like the tool's other commands.

Two cautions. The CMS stores no member e-mail (DEC-35), so staff match the federated profile to the member from the Owner's request, by the provider's user id or the address the provider sent. That match deserves more care than an invite: a directory administrator who sets a colleague's address on their own account would otherwise be handed that colleague's membership, an Owner's included, inside their own organisation. And if the sessions are ended with the usual cut-off, the person's next sign-in takes the `prompt=login` path of section 7 and inherits its open point; the command is built after trial item 6.

## 7. Sign-out: the CMS and Cognito only

Sign-out today ends the CMS session and returns the browser through Cognito's `/logout` (`routes/auth.ts:493`, `:566`; `oidc.ts:105-112`). With SSO it does the same and no more. AWS: "The logout endpoint doesn't sign users out of OIDC or social identity providers", and SAML single logout is a separate option that needs signed requests and the client's cooperation. It is not used: a CMS sign-out should not end a person's session in their employer's other applications.

What follows from that, to be said plainly to clients and in the portal's wording:

- After signing out, a person whose provider session is still alive is signed straight back in when they choose their organisation again. The notice for an SSO member reads "You have signed out of TINNOX CMS", not "You have signed out".
- **Removal** works whatever the provider does: a removed member is answered `no_membership` before anything else is looked at (`0013:341-343`).
- **Sign out everywhere and demotion** end the CMS sessions at once, but what they promise about the next sign-in changes. They set the member's cut-off, and a later sign-in must carry a newer `auth_time`, asked for with `prompt=login` (`routes/auth.ts:8-12`, `:368-391`; `0013:345-351`). AWS: Cognito "forwards all values of prompt except none to your IdPs". What a client's provider then does is **not verified**, and there are two bad outcomes. If `auth_time` does not move, the member ends at `reauth_failed`: locked out, not let in. If Cognito stamps a new `auth_time` each time it takes an assertion, although the provider did not ask the person again, the check passes and the person is back in without signing in: "sign out everywhere" would then end sessions but not force a new sign-in for SSO members. The trial must watch whether the provider really asked, not only whether `auth_time` advanced. Either way `docs/security/threat-model.md` (T10, T11) is revised when SSO is built, because "the next sign-in needs the password and one-time code" stops being ours to promise.
- **Removal at the client's directory does not end a CMS session.** There is no provisioning feed (SCIM is out of scope, `docs/tinnox-mvp-spec.md:250`). A session lasts at most `SESSION_TTL_SECONDS`, 8 hours by default, and 30 minutes idle (`config.ts:141-142`); after that the person cannot sign in again (the portal says so 10 minutes before the 8 hours are up and offers a new sign-in, which the client's directory decides). Until then an Owner or Admin removes them in the portal. The membership itself stays until someone removes it.

## 8. Open questions for Michael

**A. The required e-mail attribute, before CMS-37 creates the production pool.**
- (a) Keep `Required: true`. No template change; every SSO client must release an e-mail address for every user, permanently.
- (b) `Required: false` in production, and recreate the test pool the same way (its users get new subjects and are provisioned again).
- (c) `Required: false` in production only; the test pool keeps `true`, and `infra/aws/verify-identity.sh` is told about the one difference.

Recommended: **(b)**, after the trial in section 9 shows local sign-in and provisioning unchanged on a pool made that way. (a) is an acceptable fallback, not a mistake.

Decided by Michael on 2026-12-09: **(b)** ("Yes proceed with option b and complete this card here"), recorded as DEC-44. `identity.yml` creates every new pool with e-mail not required, and `verify-identity.sh` checks it. The trial's items 1 to 4 were run on 2026-12-09 (section 9.1) and support it: with e-mail required, a client's provider that sends no e-mail is refused. The test pool was recreated from this template on 2026-12-09: `verify-identity.sh test` passed, and the one test member, the organisation's Owner, was moved to the new account with `restore-owner` (the old membership renamed first, since names stay taken by removed members). The old pool is deleted.

**B. How a federated person's membership is first created.**
- (a) Staff complete the invite after the person's first sign-in, matched inside the organisation's own provider (section 4).
- (b) Just-in-time: anyone the client's provider lets through becomes a Viewer, or gets a role from a group claim.
- (c) As (a), but matched on a user id the client supplies for each person, with no e-mail mapped.

Recommended: **(a)**. It keeps DEC-35's model (TINNOX completes invites; Owners decide who joins). (c) is the same flow for a client that releases no e-mail. (b) is what large clients will ask for eventually, with group-to-role mapping (`tinnox-mvp-spec.md:250`); it deserves its own decision.

**C. Evidence of the client's second factor.**
- (a) `claims` only: no SAML client until its tokens are shown to carry a method.
- (b) `claims` by default, `attested` per organisation with a written statement from the client.

Recommended: **(b)**; prefer OIDC connections so that `attested` is the exception.

**D. Local accounts in an SSO organisation.**
- (a) `required`: no local sign-in at all. A lost Owner is restored by the existing break-glass (`provision-member restore-owner`): promoting a member who has signed in works as it is; installing a successor looks the account up by e-mail (`provision.ts:1076`) and needs the federated lookup of section 4 first.
- (b) `optional`: both, for a transition period chosen per client.
- (c) `required`, with one named local break-glass Owner per organisation.

Recommended: **(a)** as the end state, **(b)** only during a client's migration, with an end date on the row.

**E. Discovery by e-mail domain (section 3), or a sign-in address per organisation** (`/login/<code>`)?
Recommended: **domain**. People know it, and the same link serves the client's app tile. It tells anyone who asks whether a domain is a customer's; a per-organisation code would not, but people lose it.

**F. Where a client's provider configuration lives.**
- (a) One small CloudFormation stack per client, with parameters, and the app client's provider list as a parameter of `identity.yml`.
- (b) Created by hand with the CLI and recorded in the runbook.

Recommended: **(a)**: reviewable, and nothing about a client is written into this public repository.

**G. More than one provider per organisation** (a client with two directories)? Recommended: **no** until a client asks; the table's primary key is the place it would change.

**Proposed register entry** (the next free number): *"SSO with a client's identity provider (CMS-70). Proposed 2026-12-06, not built. One Cognito SAML or OIDC provider per client organisation in the one user pool, opaque provider names, SP-initiated only. Sign-in is routed by e-mail domain and decided by the token: the membership is found by subject, and the token's provider must be the one recorded for that member's organisation. No account linking and nothing resolved by e-mail across organisations. The client's second factor is accepted by claim, or by written attestation per organisation. Sign-out ends the CMS and Cognito sessions only. The production pool is created with e-mail not required. Detail: `sso-design.md`."*

## 9. One trial before the production pool is created

A scratch pool made from `identity.yml` with `Required: false`, in Sydney, deleted afterwards; a SAML provider needs no network path from AWS (metadata is uploaded and the browser carries the messages), so the development Keycloak can play the client. Half a day. It settles, in this order:

1. Local sign-in, the authenticator, and `provision-member` work unchanged with e-mail not required. (Decides question A.)
2. A federated first sign-in whose mapped e-mail equals an existing local user's sign-in name: refused, or two profiles? (Fixed by `UsernameAttributes`, so it must be known before creation.)
3. A federated first sign-in with no e-mail mapped at all, on this pool and on one with `Required: true`.
4. Does `AllowAdminCreateUserOnly: true` stop the federated profile being created?
5. Is `identities` in the ID token with the client's present read list? What are `amr`, `acr` and `auth_time` for a SAML and for an OIDC federated sign-in?
6. `prompt=login` for a federated person: does the provider really ask again, and does `auth_time` advance when it does and when it does not?
7. The generated user name for a mixed-case NameID in this case-insensitive pool, and whether `cognito:username` equals `sub` for a local user's token.
8. What Cognito's sign-in pages show a local user once a provider is attached to the app client, with the default display and with "Domain search input".

Items 1 to 3 bear on the fixed settings and come before CMS-37. Items 4 to 8 can wait for the build, but cost little once the pool is up.

### 9.1 Results, 2026-12-09 (CMS-71)

Run on two throwaway pools in Sydney made from `identity.yml`, one with e-mail not required (this change) and one with e-mail required (the template before it), each with the local development Keycloak attached as a SAML provider (signed assertions, persistent NameID, `email` mapped to `email`), and a second app client that allows that provider. Both pools, their stacks and the Keycloak realm were deleted the same day. Nothing in the test or any other environment was touched.

| Item | Result |
|---|---|
| 1. Local sign-in, authenticator and provisioning, e-mail not required | **Works.** A person created with `admin-create-user` (as the runbook does) received Cognito's invitation, signed in through managed login with the temporary password, set a password and an authenticator, and reached the app client's callback with a code (Michael, by hand). `provision-member`'s lookup (`list-users` filtered on `email`) finds the person as before. |
| 2. Federated first sign-in whose e-mail equals a local user's | **Not refused: a second profile.** On both pools Cognito created `kctrial_<NameID>` (`EXTERNAL_PROVIDER`) beside the local user, both with the same e-mail. E-mail is therefore not unique across a local and a federated profile, whatever `UsernameAttributes` says. This confirms section 3's rule: a membership is found by subject and provider, never by e-mail, and a member moving to SSO gets a new subject that staff attach (question B). |
| 3. Federated first sign-in with no e-mail | **Decides question A.** E-mail required: refused, the callback gets `error=server_error` with "Invalid user attributes: emails: The attribute emails is required". E-mail not required: signs in, and the profile has no e-mail. |
| 4. `AllowAdminCreateUserOnly: true` and federated profiles | **Does not stop them.** Every first federated sign-in above created a profile on a pool where only an administrator may create users. Whoever a client's provider lets through gets a Cognito profile; it is the API's membership check that admits or refuses them (section 4). |
| 7. Generated user name | Partly answered: Keycloak's persistent NameID `G-…` became `kctrial_g-…`, lower-cased as AWS says. `cognito:username` against `sub` was not read. |
| 5, 6, 8 | Not run; they wait for the build. |

Two notes for whoever runs these again. The local Keycloak's sign-in address is plain `http://localhost`, and Cognito accepted it in the provider's metadata (the browser makes every hop to it). And Keycloak's own user profile requires an e-mail by default, so a "no e-mail" person only reaches Cognito once that requirement is removed in the trial realm.

## 10. Sources

Amazon Cognito Developer Guide, read 6 December 2026, under `https://docs.aws.amazon.com/cognito/latest/developerguide/`: `user-pool-settings-attributes.html` (required, sign-in and custom attributes; aliases; attribute permissions), `user-pool-case-sensitivity.html`, `cognito-user-pools-specifying-attribute-mapping.html`, `cognito-user-pools-identity-federation.html`, `cognito-user-pools-saml-idp.html`, `cognito-user-pools-saml-idp-things-to-know.html`, `cognito-user-pools-SAML-session-initiation.html`, `cognito-user-pools-saml-idp-sign-out.html`, `cognito-user-pools-oidc-idp.html`, `cognito-user-pools-identity-federation-consolidate-users.html`, `authorization-endpoint.html`, `logout-endpoint.html`, `amazon-cognito-user-pools-using-the-id-token.html`, `user-pool-settings-mfa.html`, `cognito-sign-in-feature-plans.html`, `quotas.html`. Also the `AdminLinkProviderForUser` API reference and `https://aws.amazon.com/cognito/pricing/`.

The SAML reply address and entity id in section 1 (`https://<prefix>.auth.<region>.amazoncognito.com/saml2/idpresponse`; in production the host becomes `auth.tinnox-one.com.au`, DEC-55 D; `urn:amazon:cognito:sp:<pool id>`) are stated from the SAML pages' set-up steps and were not quoted back in this reading; the trial confirms them.
