---
paths:
  - "**/*.dart"
  - "pubspec.yaml"
  - "analysis_options.yaml"
---

# Flutter rules

These rules apply to the Dart code, the pubspec and the analysis options of the app.

## Secrets and data

- Anything shipped inside the app is public. A key the server holds stays on the server.
- Store only the data the feature needs. Personal data stays out of local storage unless the feature requires it, and then it is encrypted at rest.
- Read the environment through one configuration module, validated at start-up. A missing value stops the app with a clear message.

## State and errors

- A function that can fail returns a result value, and the widget branches on it. An exception does not cross a widget boundary unhandled.
- Keep state in one place per screen. A widget builds from state; it does not change state in place.
- Show the user a short message for each failure. Never show a stack trace or a server error text.
- Every network call has a timeout, and a timeout shows a retry action.

## Platform permissions

- Declare each permission in the platform manifest with a reason string the user can read.
- Ask for a permission at the moment the feature needs it, never at start-up.
- A denied permission leaves the rest of the app working.

## Store requirements

- An app that lets a user create an account offers account deletion inside the app (an Apple store requirement).
- The Play data safety form matches what the app collects and shares, and is updated with each release that changes it.
- Each release states its version and build number in the pubspec.

## Tests and lint

- Unit tests and widget tests live in `test/`. Tests on a device or an emulator live in `integration_test/`.
- A test does not depend on the device clock or on a live network; it passes a fixed value or a fake.
- `analysis_options.yaml` lints clean. A lint-ignore comment names the rule and says why it is needed.
