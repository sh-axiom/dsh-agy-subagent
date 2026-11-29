# DSH plugin market index — format 1

Authoritative reader: `@deepseek-ai/dsh-plugin-market-index@0.2.2-rc.1` as installed in the DSH
0.2.2-rc.1 installation (`node_modules/@deepseek-ai/dsh-plugin-market-index/`), read from
`lib/types/{index,types}.d.ts` and `lib/index.js`. `LocalizedText` comes from
`@deepseek-ai/dsh-package-manifest@0.2.2-rc.1` (`lib/types/types.d.ts`). This document restates the
executable rules; the installed `parseMarketIndex` remains the source of truth.

The same file is consumed by `@deepseek-ai/dsh-plugin-market` (the Host service behind the Web
**Discover** tab and the `plugin_market` agent tool) and by the optional
`@deepseek-ai/dsh-experimental-plugin-market-bundle` (the bundle that mounts that service). The bundle
README is explicit: **there is no official index; Discover lists only the index sources the user adds**.

## Where an index lives

- One JSON document at an absolute `http:` or `https:` URL, canonical (no credentials, no fragment). The
  URL is what a user enters under **Plugins → Discover → Add index source** (or the market dropdown's
  **Manage index sources**), or what the volatile `indexes` config of the `plugin-market` row holds.
- The Host fetches with the process `fetch`, **refuses redirects**, gives it `fetchTimeoutMs` (default
  15 s), accepts at most `maxBytes` (default 128 MiB), decodes it as strict UTF-8 in a worker thread,
  parses it as JSON, and validates it. Relative icon references resolve against the index URL. A
  successful document is cached for `cacheTtlMs` (default 10 min); `refresh` bypasses the cache.
- Members the format does not define are **ignored and dropped**, not errors. The first violated rule
  raises `MarketIndexError` with a JSON path such as `$.plugins[0].versions[1].version` and a reason.
- A successful parse fills absent `metadata` groups, `keywords`, `labels`, `sortKeys` and `engines`
  with empty values, sorts each plugin's `versions` by **descending SemVer precedence**
  (`semver.rcompare`), and replaces each relative `icon` with its absolute URL.

## Document shape

```ts
interface MarketIndex {
  format: 1
  title: LocalizedText                      // required
  description?: LocalizedText               // optional
  metadata: MarketIndexMetadata             // optional; absent groups default to {}
  plugins: MarketPlugin[]                   // required (array; may be empty)
}
```

| Field | Required | Rules |
|---|---|---|
| `format` | yes | must be the number `1` (any other value fails `$.format`) |
| `title` | yes | `LocalizedText` |
| `description` | no | `LocalizedText` |
| `metadata` | no | object; `categories`, `labels`, `sortKeys` are each optional and default to `{}` |
| `plugins` | yes | array; may be empty; plugin `name` values must be unique |

### `LocalizedText`

```ts
type LocalizedText = string | { readonly en: string; readonly [locale: string]: string }
```

- The string form is accepted as-is; it must contain a non-whitespace character.
- The object form maps **lowercase language ids** to non-empty strings. Language ids must match
  `[a-z]{2,8}(?:-[a-z0-9]{1,8})*` (e.g. `en`, `zh`, `zh-hans`, `pt-br`); no other key set is required
  and no fixed locale list exists.
- The object form **must contain `en`** (`$.title must contain en` otherwise).
- Unknown members are dropped. Plugin locale files (`locale/en.json`, `locale/zh.json`) use these same
  keys, so an index can mirror package metadata exactly.

### Index metadata declarations

`metadata.categories`, `metadata.labels`, and `metadata.sortKeys` declare the ids a plugin may reference.

```ts
categories: Record<string, { title: LocalizedText }>
labels:     Record<string, { title: LocalizedText }>
sortKeys:   Record<string, { title: LocalizedText; order: 'asc' | 'desc' }>
```

- Empty ids are rejected. Ids are ordinary keys (even `__proto__` is handled safely).
- A plugin `metadata.category`, `metadata.labels[]`, and `metadata.sortKeys` keys must each be
  **declared here**; an undeclared id fails with `references undeclared id "..."`.
- `sortKeys.*.order` is required and must be exactly `"asc"` or `"desc"`.
- Declared category and label titles are searchable text: the Host's `query.text` indexes the package
  name, author, keywords, and every language of title, description, and category/label titles.
- `metadata.labels` accepts declared label ids; `query.labels` is AND semantics. `query.sort` accepts
  `index`, `relevance`, `published`, or a **declared** sort key (plugins lacking the value sort last).

### Plugin shape

```ts
interface MarketPlugin {
  name: string                              // required
  title?: LocalizedText
  description?: LocalizedText
  icon?: string                             // data: URL or resolved absolute URL
  author?: string
  homepage?: string                         // absolute http(s) URL
  repository?: { url: string; directory?: string }   // display only, never an install source
  metadata: MarketPluginMetadata            // optional; defaults below
  versions: MarketVersion[]                 // required, non-empty
}
```

| Field | Rules |
|---|---|
| `name` | valid npm package name: `^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$`, at most 214 chars, unique within the index. |
| `title`, `description` | `LocalizedText`. |
| `icon` | see [Icons](#icons). A resolved relative reference is stored as an absolute URL. |
| `author` | non-empty string. |
| `homepage` | absolute `http:`/`https:` URL; **queries and fragments are kept** (npm `#readme` values are normal). |
| `repository.url` | absolute `http:`/`https:` URL **without** credentials, query, or fragment. |
| `repository.directory` | relative POSIX package directory inside the repository; segments must match `[A-Za-z0-9._@+-]+` and must not be `.` or `..`. Absent means repository root. It is display only — the install source is `versions[].source`. |
| `metadata` | see below. Absent → `{ keywords: [], labels: [], sortKeys: {} }` (with no `category`). |
| `versions` | non-empty array; `version` values unique within the plugin; sorted descending after parse. |

Plugin `metadata`:

| Field | Rules |
|---|---|
| `category` | optional declared category id. |
| `keywords` | optional array of strings; absent → `[]`. Conventionally copied from `package.json.keywords`. |
| `labels` | optional array of declared label ids; duplicates rejected ("must not repeat a label"); absent → `[]`. |
| `sortKeys` | optional record of declared sort-key ids to finite numbers; absent → `{}`. Non-finite values rejected. |

### Version shape

```ts
interface MarketVersion {
  version: string
  publishTimestamp: number
  source: { type: 'npm'; registry?: string } | {
    type: 'git'; url: string; commit: string; path?: string
  }
  engines?: { dsh?: string }                 // absent → {} (any DSH version)
}
```

- `version`: **exact SemVer 2.0.0**, not a range. Grammar is the numeric core
  `0|[1-9]\d*` triple plus optional `-prerelease` (dot-separated numeric or alphanumeric parts) and
  optional `+build`. Duplicates within a plugin fail. Versions are ordered by SemVer precedence, not
  by file order or `publishTimestamp`.
- `publishTimestamp`: **integer Unix seconds**, `0 <= t < 10^11`. Anything non-integer, negative, or
  in milliseconds (already > 10^11 for present-day dates) fails. This is display/sort data; it is not
  compared with `publishTimestamp` of other versions.
- `source.type: "npm"`: `registry` is optional; when present it must be an absolute `http:`/`https:`
  URL without credentials/query/fragment. Absent means the installing client's configured registry.
- `source.type: "git"`:
  - `url`: canonical **`https:`** URL (`url.href === input`; no trailing-slash drift), no
    credentials/query/fragment, pathname with at least two segments, and not ending in `.tgz`/`.tar.gz`.
    This is the repository URL, not a tarball; a `.git` suffix is optional (the install spec appends one
    when absent).
  - `commit`: **lowercase 40-hex-digit** SHA. Short SHAs and uppercase hex are rejected;
    `^[0-9a-f]{40}$` only.
  - `path`: optional relative POSIX package directory, same segment rules as `repository.directory` (no
    `.`/`..`). Absent means the repository root.
  - Anything else (`tarball`, `file:` URLs, branches, tags) is unsupported by the format.
- `engines.dsh`: optional **SemVer range**, e.g. `>=0.2.2-rc.1 <0.3.0`; `workspace:` ranges and
  invalid ranges fail `$.…engines.dsh` ("must be a SemVer range"). Absent means any DSH version (the
  format never synthesizes `*`).

### Install target derived from a version

`marketInstallTarget(name, version)` returns exactly what `plugin_manager` install should use:

- npm: `{ spec: "<name>@<version>", registry?: "<source.registry>" }`.
- git: `{ spec: "git+<url>[.git]#<commit>" }`, plus `&path:/<path>` when `path` is present. For an
  index entry at repository root the spec is e.g.
  `git+https://github.com/owner/repo.git#<40-hex-commit>`.

### Icons

`icon` is either an inline data URL or a URL reference:

- Inline form must be exactly `data:image/svg+xml;base64,<payload>`, `data:image/png;base64,…`,
  `data:image/jpeg;base64,…`, or `data:image/webp;base64,…`. No `charset` or other parameters, no
  non-base64 payloads. The decoded payload must be **≤ 32768 bytes** (`MAX_INLINE_ICON_BYTES = 32 KiB`),
  and the payload must be non-empty valid base64. GIF and AVIF are not accepted inline.
- URL reference is resolved with `new URL(value, indexUrl)` (so `icon.svg` next to `index.json` becomes
  `<index dir>/icon.svg`). It must resolve to `https:`, **or** to the index's own origin when the index
  itself is served over `http:`. A cross-origin `http:` icon fails.
- Package icons (`package.json.icon` / exported `<specifier>/icon`) are a separate mechanism with a
  different limit (256 KiB, relative to the package). The index icon is for the Discover card; an
  unreachable index icon does not break installation.

### DSH compatibility as the market shows it

Parsing does **not** enforce compatibility. `@deepseek-ai/dsh-plugin-market` computes it per version
with `evaluatePluginCompatibility` (from `dsh-app-boot`) against the running DSH version and profile
exemptions. That check:

- uses the package manifest's own `engines.dsh` range when declared (and then ignores DSH peers),
- otherwise checks every `@deepseek-ai/dsh` or `@deepseek-ai/dsh-*` peer range,
- evaluates with `semver.satisfies(runtime, range, { includePrerelease: true })`, so a prerelease
  runtime such as **0.2.2-rc.1** does satisfy ordinary ranges like `>=0.2.0 <0.3.0`.

Consequences for an index author targeting this installation:

- Declare `engines.dsh` narrowly and honestly, e.g. `>=0.2.2-rc.1 <0.3.0`; the validator only requires a
  valid range, but the package's real `engines.dsh`/peers decide installability.
- A plugin's default version is its highest **compatible** version without a prerelease tag, or its
  highest compatible prerelease when every version carries one; a plugin with no compatible version has
  no default version and cannot be installed from Discover.
- Declaring `engines` in the index and in `package.json` from the same string keeps Discover's
  compatibility badge and the installer's decision consistent.

### Minimal valid example

Annpm-only index with one plugin and one version — valid as written:

```json
{
  "format": 1,
  "title": "My DSH plugins",
  "plugins": [
    {
      "name": "my-plugin",
      "versions": [
        {
          "version": "1.0.0",
          "publishTimestamp": 1730000000,
          "source": { "type": "npm" }
        }
      ]
    }
  ]
}
```

A git-pinned entry with localization, declarations, and a relative icon:

```json
{
  "format": 1,
  "title": { "en": "My DSH plugins", "zh": "我的 DSH 插件" },
  "metadata": {
    "categories": { "subagents": { "title": { "en": "Subagents", "zh": "子智能体" } } },
    "labels": { "git": { "title": { "en": "Git source", "zh": "Git 源码包" } } },
    "sortKeys": { "releaseOrder": { "title": { "en": "Release", "zh": "发布顺序" }, "order": "desc" } }
  },
  "plugins": [
    {
      "name": "my-plugin",
      "icon": "icon.svg",
      "metadata": {
        "category": "subagents",
        "keywords": ["dsh-plugin"],
        "labels": ["git"],
        "sortKeys": { "releaseOrder": 0 }
      },
      "versions": [
        {
          "version": "0.1.0",
          "publishTimestamp": 1794726041,
          "source": {
            "type": "git",
            "url": "https://github.com/owner/repo",
            "commit": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
          },
          "engines": { "dsh": ">=0.2.2-rc.1 <0.3.0" }
        }
      ]
    }
  ]
}
```

The full working example for this project is [index.example.json](docs/market/index.example.json); it
is validated against the installed validator by [validate-example.mjs](.scratch/market/validate-example.mjs)
(evidence: [validation-output.txt](.scratch/market/validation-output.txt)). That run also confirms the placeholder commit is rejected
when uppercase or shortened, that a duplicate version, undeclared label/category, fractional
`publishTimestamp`, `workspace:` range, and query-carrying git URL are each rejected with the expected
JSON path.

## Generator obligations the validator cannot check

The validator cannot verify that `name`, `version`, `publishTimestamp`, `engines.dsh`, display fields,
or the pinned `commit` really match the published package/repository, nor that the package declares a
bundle. Keep the index reproducible from the release commit: derive `version` from `package.json`,
`publishTimestamp` from the moment of publication, `engines.dsh` from the same `package.json`, and
`commit` from `git rev-parse <release commit>`.
