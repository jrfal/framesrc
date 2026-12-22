# Changelog

Changes to the framesrc format. [SPEC.md §11](SPEC.md#11-versioning) describes the versioning rules.

## 0.2 (unreleased)

### Added

- **Slots** ([SPEC.md §8.4](SPEC.md#84-slots), [proposal](proposals/0001-slots.md)). A component declares a prop of type `slot` and places it with a box's `"children": "{props.name}"`. An instance sets the prop to an array of nodes, which belong to the instance's file.

### Updating files

Every 0.1 file is a valid 0.2 file with the same meaning. A file that uses slots must declare `"formatVersion": "0.2"`. The 0.2 schemas are at `https://framesrc.dev/schema/0.2/`; the 0.1 schemas stay at `https://framesrc.dev/schema/0.1/`.

## 0.1

The first draft.
