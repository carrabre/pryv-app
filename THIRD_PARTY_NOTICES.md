# Third-party notices

This file is an inventory aid, not legal advice. Resolved versions are recorded
in `package-lock.json`, `backend/package-lock.json`, and `ios/Podfile.lock`.
Distributors must preserve license and notice files required by those versions.

## Space Mono

`assets/fonts/SpaceMono-Regular.ttf` is Copyright 2016 The Space Mono Project
Authors and is distributed under the SIL Open Font License, Version 1.1. The
license text is included at `assets/fonts/OFL.txt`.

## JavaScript dependencies

The direct dependencies present during the release audit declared permissive
licenses: MIT, Apache-2.0, BSD-2-Clause, BSD-3-Clause, or MIT/X11. This includes
Expo and React Native packages, the Clerk client, React Navigation, the
cryptography and storage packages, Express, Zod, and their checked-in direct
development dependencies.

The complete locked dependency tree was also inventoried. Notable transitive
terms were:

- `caniuse-lite`: CC BY 4.0 data. Preserve its attribution and license when
  redistributing that data.
- `lightningcss`: MPL 2.0.
- `node-forge`: used under its BSD 3-Clause option.
- `Base64`: WTFPL, and `react-native-fit-image`: Beerware.

The optional Expo tunnel helper was removed because its downloaded binary did
not expose a machine-readable license in the dependency inventory.

This summary does not replace the license texts distributed with each package.
Re-run a dependency-license inventory after any lockfile change and review
transitive packages before distribution.

## Application artwork

The checked-in shield-and-lock icon is an original, deterministic vector created
for the public source tree. Historical brand artwork, screenshots, and framework
demo artwork are not part of the public tree. The sign-in buttons draw the Google
and Apple logos (`components/icons.tsx`). They belong to those companies, whose
brand rules apply.

## Name and trademarks

A software license does not automatically grant trademark rights. The project
owner must decide whether the project name may be used by forks and redistributed
builds. Fork maintainers should rename the application if they do not have
permission to use the name.
