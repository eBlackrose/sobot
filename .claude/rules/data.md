---
paths:
  - "src/shared/types.ts"
  - "src/shared/db.ts"
  - "src/shared/settings.ts"
---

# Stored data

People have real history in this database and there is no server copy.

- New profile or settings field: add it to the type **and** to `EMPTY_PROFILE` or `DEFAULT_SETTINGS`, so old records get a value.
- New store or index: raise the version in `db.ts` and add an upgrade step. Never edit an old step or drop data.
- Change a job with `patchJob`, which also writes its history.
- A new store must be covered by export, import and `deleteProfileData`.
