---
paths:
  - "apps/mobile/**"
---

# Flutter Rules (apps/mobile)

The rulebook for every Dart file you write or edit. `fp.md` does not cover Dart; this file is its Dart
equivalent. Product rules come from `.planning/prds/pending/pvp-arena-mobile-client.md` (C1, M1, M9).

## Target vs legacy

Most of `lib/` predates these rules (dartz, `StateNotifier`, three `Failure` bases, client RNG). Rules
apply in full to **strict zones**: `lib/src/core/{result,config,api,realtime,money,l10n}/` and
`lib/src/features/{arena,p2p,auth}/`, plus every new feature folder. Outside them, edit with the
legacy file's own style, but never add a new legacy pattern. Where they disagree, the rule is the target:

| Legacy (do not copy) | Target |
|---|---|
| `dartz` `Either` (`core/use_cases/use_case.dart:1`, 130 importers) | `Result` from `core/result/result.dart` |
| `StateNotifier`/`StateNotifierProvider` (`features/auth/presentation/providers/auth_state_notifier.dart:45`, 70 files) | `Notifier` / `AsyncNotifier` |
| 3 `Failure` bases (`core/domain/failures.dart:8`, `core/error/failures.dart:4`, `core/errors/failures.dart:5`), 2 `UseCase` bases | one sealed failure per feature; no `UseCase` base class |
| `data/` (auth) beside `infrastructure/` (crash, core) | `infrastructure/` only |
| `.env` + `flutter_dotenv` (`lib/main.dart:70-72`) | `--dart-define-from-file`, read in `core/config/` only |
| client crash-point RNG (`features/crash/infrastructure/services/crash_point_generator_service.dart:7`) | outcomes come from the server only |
| `double` money (`features/animations/domain/entities/game_event.dart:61`) | `Money` with `Decimal` |
| `mockito` (12 test files) | `mocktail` |

## Layers and dependency direction

Feature-first, then layer: `lib/src/features/<feature>/{domain,application,infrastructure,presentation}/`
plus one `providers.dart` at the feature root.

```
presentation  ->  application  ->  domain  <-  infrastructure
           \__________ providers.dart (composition root) __________/
```

| Layer | Holds | May import |
|---|---|---|
| `domain/` | entities, value objects, sealed failures, repository interfaces (`abstract interface class`) | Dart SDK, `core/result`, `core/money`, `decimal`, `meta`, `freezed_annotation`. **No** `package:flutter`, dio, supabase, riverpod. |
| `application/` | `Notifier`/`AsyncNotifier` classes, use cases with real logic | `domain/`, riverpod, `core/`, its feature's `providers.dart` (to `ref.read` the repository) |
| `infrastructure/` | DTOs (`fromJson`/`toDomain`), repository impls (Dio, Supabase Realtime, secure storage) | `domain/`, `core/`, packages |
| `presentation/` | screens and widgets only, no logic | `application/`, `domain/`, `providers.dart`, flutter |
| `providers.dart` | providers wiring an infrastructure impl to a domain interface | everything in its feature |

- Presentation never imports `infrastructure/`. A widget gets data from a provider, never from a repository.
- A feature imports another feature only through that feature's `domain/` or `providers.dart`.
  Shared P2P match primitives live in `features/p2p/`; never copy them into `arena/`.
- Imports are `package:social_casino_app/...`, never relative.
- A use case exists only when it holds logic (combines repositories, enforces a rule). A pass-through
  use case is glue: the notifier calls the repository directly.

## Errors: `Result` (Dart 3 sealed classes)

One type, `lib/src/core/result/result.dart`. No `dartz`, no `fpdart`: the sealed class gives the compiler's
exhaustive `switch` at zero dependency, has no dead-upstream or 2.0-rewrite risk (fpdart 2.0 has been a
prerelease for two years per pub.dev on 2026-12-08), and matches the backend's `Result` name.

```dart
sealed class Result<T, F> { const Result(); }
final class Ok<T, F> extends Result<T, F> { const Ok(this.value); final T value; }
final class Err<T, F> extends Result<T, F> { const Err(this.failure); final F failure; }
```

- Every fallible domain/application operation returns `Result<T, F>` or `Future<Result<T, F>>`.
- No `throw`/`rethrow` in `domain/` or `application/`. `try`/`catch` exists only in `infrastructure/`,
  around the package call, mapping each exception type to one failure variant. A final `catch (e, st)`
  maps to the `unexpected` variant **and logs** it; never swallow.
- Failures: `sealed class ArenaFailure` with `final class` variants. A server rejection keeps the
  platform error `code` (`docs/api/response-envelope-and-error-taxonomy.md`) so the UI can map it to an
  ARB key. Never a free-text message as the only payload. Never `runtimeType` checks.
- Consume with `switch` and **no `default`/`_` arm** on a sealed type, so a new variant breaks the build.
- Absence is `T?`. No `Option`.
- Every `Future` is awaited or returned (`unawaited_futures`, `discarded_futures`). Fire-and-forget only via
  `unawaited(...)` with a comment saying why.

## Immutability

- `final` fields and locals everywhere; `const` constructors where possible. No `var` for a value that never changes.
- Data classes: `@freezed abstract class X with _$X` when you need `copyWith`/equality/JSON; otherwise a
  plain class with `final` fields. Unions: plain `sealed class`.
- Never mutate a collection you hold or receive: `[...xs, x]`, `xs.where(...).toList()`, `{...m, k: v}`.
  Expose collections from entities as `List.unmodifiable`.
- State changes only by assigning a new `state` in a notifier.

## State management: Riverpod 3 (not Bloc, not get_it)

- `Notifier` for sync state, `AsyncNotifier` for state that loads. Hand-written providers, no
  `riverpod_generator`: `final xProvider = AsyncNotifierProvider<XNotifier, S>(XNotifier.new);`
- An `AsyncNotifier` whose load can fail holds `Result` as data: `AsyncNotifier<Result<Ladder, ArenaFailure>>`.
  Typed failures are data, not thrown errors (Riverpod 3 auto-retries thrown errors up to 10 times).
- Money/match mutations (join queue, bet, leave) are notifier **methods**, never work in `build()`; one call =
  one request; no client retry of a mutation unless the server contract gives an idempotency key.
- After any `await` in a notifier, check `ref.mounted` before touching `state`.
- Widgets: `ConsumerWidget`; `ref.watch` in `build`, `ref.read` in callbacks. No `setState` for server data.
- Tests override the repository provider; never the notifier.

## Config, money, secrets (C1, M9)

- **Nothing market-specific in code.** Currency, minor unit, locales, tiers, fees, limits, timers, URLs,
  feature flags, RG text, providers: all from server reads (market bootstrap, ladder, `match_state`).
  A literal like `'EUR'`, `'es'`, `2` decimals, `30` seconds or a fee in `lib/` is a defect.
- Bootstrap values only (API base URL, realtime URL, anon key): `String.fromEnvironment` in
  `core/config/app_config.dart`, supplied by `--dart-define-from-file=config/<env>.json` (gitignored;
  `config/example.json` holds placeholders). No other file calls `String.fromEnvironment`.
- **Money is never `double`.** `Money(Decimal amount, String currency)` in `core/money/`. Parse from the
  wire string with `Decimal.parse`; a read that sends money as a JSON float is a contract gap: report it.
  One formatter (`core/money/money_format.dart`) formats with UI locale + currency + `minor_unit` from
  config; it is the only place a display conversion may happen. No money math in the client: totals,
  payouts, rake and outcomes come from the server (PRD constraint "no client outcome or money math").
- **No game RNG or outcome logic on the client.** The seed hash check for verify (US-M11) is the one
  allowed computation.
- **Secrets:** the session token lives in `flutter_secure_storage` only (never `SharedPreferences`/Hive);
  the realtime JWT in memory only. Never log a token, key, password or full response body. No service-role
  key, PSP key or signing key exists anywhere in `apps/mobile`. Send no `Origin`/`Referer` header.
- UI strings: ARB keys in `lib/l10n/app_{en,es}.arb`, same key set in both. No user-visible literal in a widget.

## Naming and size

- Files `snake_case.dart`, one public type per file (a sealed type and its variants count as one).
- Interfaces have no `I` prefix: `ArenaRepository`; impls are named by technology: `HttpArenaRepository`
  (not `ArenaRepositoryImpl`). DTOs `XDto`, failures `XFailure`, notifiers `XNotifier`, providers `xProvider`,
  screens `XScreen`.
- **File ceiling 300 lines, hard stop 400** (generated `*.g.dart`/`*.freezed.dart` excluded). A widget
  `build` over ~60 lines: extract a widget class (not a helper method returning `Widget`).

## Tests: one per behaviour that can break, mirrored paths

`test/src/features/<feature>/<layer>/<file>_test.dart` mirrors `lib/src/...`. Fixtures (recorded server
JSON) under `test/fixtures/`. Mocks: `mocktail` only; prefer a hand-written fake of the domain interface.

| Layer | What to test | How |
|---|---|---|
| domain | value-object validation, invariants | plain `test`, no mocks |
| infrastructure | DTO parse of a recorded fixture; each exception type maps to its failure | fixture JSON; mocktail `Dio` |
| application | each notifier state transition, Ok and Err | `ProviderContainer(overrides: [arenaRepositoryProvider.overrideWithValue(fake)])`, `addTearDown(container.dispose)` |
| presentation | the exact rendered values (`find.text('1,00 €')`), each failure's message | `testWidgets` + `ProviderScope(overrides: ...)`; never "renders without error" |
| e2e | lobby -> match on the emulator against the local stack | `integration_test/`, takes `.tmp/local-stack.lock`, accounts via API, teardown in `finally` |

Commands (allowlisted shapes; anything else prompts, so stop and report it):
- `npx nx test mobile` (whole `flutter test` suite) and `npx nx run mobile:analyze` (`flutter analyze`).
- Single file and codegen: no allowlisted shape yet (PRD US-M0 adds Nx targets). Until then, run the whole suite.
- Done = `npx nx run mobile:analyze` exits 0 + `npx nx test mobile` green, which includes `test/architecture/` once US-M0 adds it.

## Example slice: arena ladder (copy this shape)

```
features/arena/
  domain/arena_tier.dart              @freezed entity: id, Money entryFee, Money rakePerPlayer, bool active
  domain/arena_failure.dart           sealed ArenaFailure; final variants ArenaNetwork, ArenaRejected(code), ArenaUnexpected
  domain/arena_repository.dart        abstract interface class ArenaRepository {
                                        Future<Result<List<ArenaTier>, ArenaFailure>> ladder(); }
  infrastructure/arena_tier_dto.dart  fromJson(Map) + toDomain(); Decimal.parse on money strings
  infrastructure/http_arena_repository.dart  Dio GET /games/pvp-arena/ladder; catch -> Err
  application/ladder_notifier.dart    AsyncNotifier<Result<List<ArenaTier>, ArenaFailure>>; build() => repo.ladder()
  presentation/lobby_screen.dart      ConsumerWidget, switch below
  providers.dart                      arenaRepositoryProvider, ladderProvider
```

```dart
// presentation/lobby_screen.dart
@override
Widget build(BuildContext context, WidgetRef ref) => switch (ref.watch(ladderProvider)) {
      AsyncData(value: Ok(:final value)) => TierList(tiers: value),
      AsyncData(value: Err(:final failure)) => ArenaFailureView(failure: failure),
      AsyncError() => const ArenaFailureView(failure: ArenaUnexpected()),
      AsyncLoading() => const LoadingView(),
    };
```

## Anti-patterns (each is a review finding)

- `throw` in domain/application; `try/catch` outside infrastructure; `catch (_) {}` that swallows.
- `default:`/`_ =>` on a sealed type; `is`/`runtimeType` chains instead of `switch`.
- Importing `infrastructure/` from presentation; `package:flutter` in domain; a widget calling Dio/Supabase.
- `dartz`, `fpdart`, `flutter_bloc`, `get_it`, `StateNotifier`, `ChangeNotifier`, `StateProvider` in a strict zone.
- `double` for money; `toStringAsFixed` for money display; computing a payout, rake or balance client-side.
- A currency/locale/fee/limit/URL/timer literal; `String.fromEnvironment` outside `core/config/`.
- A token in `SharedPreferences`, a log line or a test fixture; a committed `config/*.json` other than `example.json`.
- `Random`/outcome logic in product code; mutating a list held in state.
- Logic in `build()` beyond picking a widget; `print` (use the logger); `// ignore:` without a reason.
- Copying a pattern from a legacy file outside the strict zones because "the app already does it".
